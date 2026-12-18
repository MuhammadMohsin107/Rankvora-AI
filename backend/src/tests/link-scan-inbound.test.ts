// ─── How many pages link to one page (npm test) ──────────────────────
// A real (in-memory SQLite) database. The scan rows are written the way the engine writes them: one row per
// page, its links saved as JSON [[address, anchor], …]. The count must come from those rows and from nothing else.
//
// A link counts only when it goes to THIS store — one of the hosts the scan itself treated as the store — and to the
// page: its path, or the same path reached through a collection. The same words in another website's address, or at the
// end of a longer path, are not links to the page.

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { DatabaseSync } from 'node:sqlite';

await import('./helpers/database.js');
const { db, queryRows } = await import('../db/client.js');
const { insertReturning } = await import('../db/returning.js');
const { linkScans, linkScanUrls, stores, users } = await import('../db/schema.js');
const service = await import('../services/link-scan.service.js');
const { countInboundLinks } = service;

const ORIGIN = 'https://shop.example';
/** The most pages one count examines, written out here so that changing it is a decision somebody makes in this file. */
const MAX_CANDIDATES = 2_000;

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

/** A page whose links are written out in full, so a link can go to another website or to another spelling of the store's host. */
async function pageLinking(scanId: number, path: string, addresses: string[]) {
  await db.insert(linkScanUrls).values({
    scanId, url: `${ORIGIN}${path}`, role: 'page', internal: true, state: 'done',
    outlinks: JSON.stringify(addresses.map((address) => [address, 'anchor'])),
  });
}

/** `count` pages that each link to `address`, written in one statement (the way a store with thousands of pages that share a link has them). */
function manyPagesLinking(scanId: number, count: number, address: string) {
  queryRows(
    `WITH RECURSIVE n(i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM n WHERE i + 1 < ${count})
     INSERT INTO link_scan_urls (scan_id, url, role, internal, state, outlinks)
     SELECT ${scanId}, '${ORIGIN}/blog/' || i, 'page', 1, 'done', '[["${address}","anchor"]]' FROM n`,
  );
}

let statements = 0;
const originalPrepare = DatabaseSync.prototype.prepare;
DatabaseSync.prototype.prepare = function patched(this: DatabaseSync, ...args: Parameters<DatabaseSync['prepare']>) {
  statements += 1;
  return originalPrepare.apply(this, args);
};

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

  it('does not count a link to the same path on another website', async () => {
    const { userId, storeId } = await fixture();
    const finished = await scan(storeId);
    await pageLinking(finished.id, '/blog/partners', ['https://partner.example/pages/about', 'https://partner.example/collections/all/pages/about?ref=us']);
    await pageLinking(finished.id, '/blog/own', [`${ORIGIN}/pages/about`]);

    const result = await countInboundLinks(userId, '/pages/about', storeId);
    assert.equal(result.pages, 1, 'only the page that links to this store’s own /pages/about');
  });

  it('does not count a link to a longer path that merely ends the same way', async () => {
    const { userId, storeId } = await fixture();
    const finished = await scan(storeId);
    await pageLinking(finished.id, '/blog/a', [`${ORIGIN}/x/pages/about`]);
    await pageLinking(finished.id, '/blog/b', [`${ORIGIN}/pages/about-us`, `${ORIGIN}/pages/about/team`, `${ORIGIN}/pages/about.json`]);
    await pageLinking(finished.id, '/blog/c', [`${ORIGIN}/collections/a/b/pages/about`]);

    assert.equal((await countInboundLinks(userId, '/pages/about', storeId)).pages, 0);
  });

  it('counts a link through one collection, any query, and the store’s own www or bare host', async () => {
    const { userId, storeId } = await fixture();
    const finished = await scan(storeId);
    const path = '/products/blue-mug';
    await pageLinking(finished.id, '/blog/a', [`${ORIGIN}/collections/mugs${path}`]);
    await pageLinking(finished.id, '/blog/b', [`https://www.shop.example${path}`]);
    await pageLinking(finished.id, '/blog/c', [`https://www.shop.example/collections/summer${path}?variant=7&color=blue`]);
    await pageLinking(finished.id, '/blog/d', [`${ORIGIN}${path}?color=blue`]);
    // Not links to this page: another website's collection address, and a path through two collections' worth of segments.
    await pageLinking(finished.id, '/blog/e', [`https://partner.example/collections/mugs${path}`]);
    await pageLinking(finished.id, '/blog/f', [`${ORIGIN}/collections/mugs/extra${path}`]);

    assert.equal((await countInboundLinks(userId, path, storeId)).pages, 4);
  });

  it('takes the store’s hosts from the scan: the address the shop moved to, and its myshopify.com address', async () => {
    const { userId, storeId } = await fixture();
    const finished = await scan(storeId, { origin: 'https://brand.example', hosts: { list: ['brand.example', 'www.brand.example', 'brand-shop.myshopify.com'], gated: false } });
    await pageLinking(finished.id, '/blog/a', ['https://brand.example/products/blue-mug']);
    await pageLinking(finished.id, '/blog/b', ['https://brand-shop.myshopify.com/products/blue-mug']);
    // The host a link used before the shop moved is not one of the scan's hosts, so it is another website to this scan.
    await pageLinking(finished.id, '/blog/c', [`${ORIGIN}/products/blue-mug`]);

    assert.equal((await countInboundLinks(userId, '/products/blue-mug', storeId)).pages, 2);
  });

  it('does not count the page itself, whichever way its address is written', async () => {
    const { userId, storeId } = await fixture();
    const finished = await scan(storeId);
    await pageLinking(finished.id, '/pages/about', [`${ORIGIN}/pages/about`, `${ORIGIN}/collections/all/pages/about`]);
    await pageLinking(finished.id, '/collections/all/pages/about', [`${ORIGIN}/pages/about`]);
    await pageLinking(finished.id, '/pages/contact', [`${ORIGIN}/pages/about`]);

    assert.equal((await countInboundLinks(userId, '/pages/about', storeId)).pages, 1);
  });

  it('counts a store with no list of hosts saved by the host its scan started on', async () => {
    const { userId, storeId } = await fixture();
    const finished = await scan(storeId, { hosts: null });
    await pageLinking(finished.id, '/blog/a', [`${ORIGIN}/pages/about`]);
    await pageLinking(finished.id, '/blog/b', ['https://www.shop.example/pages/about']);
    await pageLinking(finished.id, '/blog/c', ['https://partner.example/pages/about']);
    assert.equal((await countInboundLinks(userId, '/pages/about', storeId)).pages, 2);
  });

  it('gives an exact count, with nothing said about a limit, up to the most pages it examines', async () => {
    assert.equal((service as Record<string, unknown>).INBOUND_MAX_CANDIDATES, MAX_CANDIDATES);
    const { userId, storeId } = await fixture();
    const finished = await scan(storeId);
    manyPagesLinking(finished.id, MAX_CANDIDATES, `${ORIGIN}/pages/about`);

    const result = await countInboundLinks(userId, '/pages/about', storeId);
    assert.equal(result.pages, MAX_CANDIDATES);
    assert.equal('lowerBound' in result, false);
  });

  it('stops at a fixed number of pages, says the count is at least that, and does not make a query for every page', async () => {
    const { userId, storeId } = await fixture();
    const finished = await scan(storeId);
    manyPagesLinking(finished.id, MAX_CANDIDATES + 150, `${ORIGIN}/pages/about`);

    statements = 0;
    const result = await countInboundLinks(userId, '/pages/about', storeId);
    const queries = statements;

    assert.equal(result.measured, true);
    assert.equal(result.pages, MAX_CANDIDATES, 'what was counted before the limit');
    assert.equal((result as { lowerBound?: boolean }).lowerBound, true, 'and the answer says it is a floor');
    assert.ok(queries <= 30, `${queries} queries`);
  });
});
