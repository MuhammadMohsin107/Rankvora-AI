// ─── How many pages link to one page (npm test) ──────────────────────
// A real (in-memory SQLite) database. The scan rows are written the way the engine writes them: one row per
// page, its links saved as JSON [[address, anchor], …]. The count must come from those rows and from nothing else.

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

await import('./helpers/database.js');
const { db } = await import('../db/client.js');
const { insertReturning } = await import('../db/returning.js');
const { linkScans, linkScanUrls, stores, users } = await import('../db/schema.js');
const { countInboundLinks } = await import('../services/link-scan.service.js');

const ORIGIN = 'https://shop.example';

async function fixture() {
  const stamp = `${process.pid}-${Math.random().toString(36).slice(2)}`;
  const user = await insertReturning(users, { fullName: 'Test', email: `inbound-${stamp}@example.com` });
  const store = await insertReturning(stores, {
    ownerId: user.id, workspaceName: 'W', name: 'Inbound', url: ORIGIN, platform: 'Shopify', industry: 'x', country: 'PK', timezone: 'UTC', currency: 'PKR',
  });
  return { userId: user.id, storeId: store.id };
}

async function scan(storeId: number, over: Record<string, unknown> = {}) {
  return insertReturning(linkScans, { storeId, status: 'completed', finishedAt: new Date('2026-05-01T00:00:00Z'), origin: ORIGIN, ...over });
}

async function page(scanId: number, path: string, links: string[]) {
  await db.insert(linkScanUrls).values({
    scanId, url: `${ORIGIN}${path}`, role: 'page', internal: true, state: 'done',
    outlinks: JSON.stringify(links.map((link) => [`${ORIGIN}${link}`, 'anchor'])),
  });
}

describe('countInboundLinks', () => {
  it('counts the pages that link to a page, however the link is written, and not the page itself', async () => {
    const { userId, storeId } = await fixture();
    const finished = await scan(storeId);
    await page(finished.id, '/', ['/products/blue-mug', '/collections/all']);
    await page(finished.id, '/collections/mugs', ['/collections/mugs/products/blue-mug', '/products/red-mug']);
    await page(finished.id, '/blogs/news/care', ['/products/blue-mug?variant=12']);
    await page(finished.id, '/products/blue-mug', ['/products/blue-mug', '/products/red-mug']);
    await page(finished.id, '/products/blue-mug-xl', ['/products/blue-mug-xl']);

    const result = await countInboundLinks(userId, '/products/blue-mug', storeId);
    assert.deepEqual({ measured: result.measured, pages: result.pages, reason: result.reason }, { measured: true, pages: 3, reason: null });
    assert.equal(result.scannedAt, '2026-05-01T00:00:00.000Z');
    // A page nothing links to is a real zero, not a missing number.
    assert.equal((await countInboundLinks(userId, '/products/never-linked', storeId)).pages, 0);
    // A longer handle is a different page.
    assert.equal((await countInboundLinks(userId, '/products/blue-mug-xl', storeId)).pages, 0);
  });

  it('says "not measured" with no finished scan, and never a number', async () => {
    const { userId, storeId } = await fixture();
    assert.deepEqual(await countInboundLinks(userId, '/products/blue-mug', storeId), { measured: false, reason: 'no_scan', pages: null, scannedAt: null });
    await scan(storeId, { status: 'running', finishedAt: null });
    assert.equal((await countInboundLinks(userId, '/products/blue-mug', storeId)).reason, 'no_scan');
  });

  it('says "not measured" when a safety ceiling cut the scan short', async () => {
    const { userId, storeId } = await fixture();
    const partial = await scan(storeId, { limitReached: 'urls' });
    await page(partial.id, '/', ['/products/blue-mug']);
    const result = await countInboundLinks(userId, '/products/blue-mug', storeId);
    assert.deepEqual({ measured: result.measured, pages: result.pages, reason: result.reason }, { measured: false, pages: null, reason: 'partial_scan' });
  });
});
