// ─── REPRO DB-001: queries bind a LIKE pattern longer than D1's 50 bytes ──
// Cloudflare D1 refuses a LIKE/GLOB pattern over 50 bytes (the app's own comments in
// services/finding.service.ts and tests/d1-limits.test.ts cite the limit). The local test database does
// not, so two queries that build their pattern from data of unbounded length pass every local test and
// would fail on D1:
//
//   1. pagespeed.service.ts latestPageReports(): LIKE `${storefrontUrl}/products/%` — a storefront of
//      "https://some-store-with-a-long-handle.myshopify.com" is already over 50 bytes. This function runs in
//      pageSpeedInputs() for EVERY audit (store-data/index.ts) and in the PageSpeed status endpoint.
//   2. link-scan.service.ts listLinkScanUrls(): LIKE `%${q}%` with q up to 200 characters (link-scan.schema.ts).
//
// THIS FILE IS EXPECTED TO FAIL until the patterns are built without LIKE (instr(), or a range compare),
// or db/client.ts learns to refuse such a statement locally so it cannot slip through again.

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

await import('./helpers/database.js');
const { recordStatements, statementsD1WouldRefuseForLike } = await import('./helpers/qa-database-d1.js');
const { insertReturning } = await import('../db/returning.js');
const { db } = await import('../db/client.js');
const { linkScans, linkScanUrls, stores, users } = await import('../db/schema.js');
const { latestPageReports } = await import('../services/pagespeed.service.js');
const { listLinkScanUrls } = await import('../services/link-scan.service.js');
const { linkScanLinksQuerySchema } = await import('../schemas/link-scan.schema.js');

let counter = 0;
async function owner() {
  counter += 1;
  const user = await insertReturning(users, { fullName: 'Test', email: `db001-${counter}@example.com` });
  const store = await insertReturning(stores, {
    ownerId: user.id, workspaceName: 'W', name: `Store ${counter}`, url: 'https://s.example', platform: 'Shopify',
    industry: 'x', country: 'PK', timezone: 'UTC', currency: 'PKR',
  });
  return { user, store };
}

describe('DB-001: LIKE patterns stay within D1’s 50 bytes', () => {
  it('latestPageReports() with an ordinary long myshopify storefront address', async () => {
    const { store } = await owner();
    const storefront = 'https://a-long-store-handle-example.myshopify.com'; // 48 bytes, a normal handle
    const statements = await recordStatements(() => latestPageReports(store.id, storefront));
    const refused = statementsD1WouldRefuseForLike(statements);
    assert.deepEqual(refused.map((entry) => entry.bytes), [], `D1 would refuse: ${JSON.stringify(refused)}`);
  });

  it('listLinkScanUrls() with a search phrase longer than 48 bytes (a pasted address)', async () => {
    const { user, store } = await owner();
    const scan = await insertReturning(linkScans, { storeId: store.id, status: 'completed' });
    await db.insert(linkScanUrls).values({ scanId: scan.id, url: 'https://example.com/pages/about', role: 'page', state: 'done', outcome: 'ok' });
    const q = 'https://example.com/collections/summer-sale/products/linen-shirt';
    assert.ok(Buffer.byteLength(q) > 48);
    const query = linkScanLinksQuerySchema.parse({ q });

    const statements = await recordStatements(() => listLinkScanUrls(user.id, scan.id, query, store.id));
    const refused = statementsD1WouldRefuseForLike(statements);
    assert.deepEqual(refused.map((entry) => entry.bytes), [], `D1 would refuse: ${JSON.stringify(refused)}`);
  });
});
