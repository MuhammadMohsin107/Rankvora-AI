// ─── shop/redact erases one shop's data and nobody else's (npm test) ──
// Runs the webhook's own handler on the in-memory database the helper builds from the real D1
// migration (foreign keys on, as on D1). Every row is the test's own.

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

await import('./helpers/database.js');
const { eq, getTableName } = await import('drizzle-orm');
const { db } = await import('../db/client.js');
const { insertReturning } = await import('../db/returning.js');
const schema = await import('../db/schema.js');
const {
  aiDiscoverySettings, aiFixProposals, auditScores, audits, findings, googleConnections, integrations, jobs, linkScans, linkScanUrls,
  notifications, onboardingState, pageSettings, pagespeedReports, promptChecks, promptQueries, schemaTemplates, shopifyConnections, stores, users,
} = schema;
const { eraseShopData } = await import('../services/shop-erasure.service.js');
const { handleShopRedact } = await import('../services/shopify-webhook.service.js');

let counter = 0;
const unique = () => { counter += 1; return counter; };

async function account() {
  return insertReturning(users, { fullName: 'T', email: `redact${unique()}@example.com` });
}

async function storeFor(ownerId: number, profileShop: string | null) {
  return insertReturning(stores, {
    ownerId, workspaceName: 'W', name: profileShop ?? 'S', url: profileShop ? `https://${profileShop}` : '', platform: 'Shopify',
    industry: 'x', country: 'PK', timezone: 'UTC', currency: 'PKR',
    shopifyProfile: profileShop
      ? { shopDomain: profileShop, name: profileShop, url: `https://${profileShop}`, country: 'PK', currency: 'PKR', timezone: 'UTC', readAt: new Date().toISOString() }
      : null,
  });
}

const connect = (storeId: number, shop: string, uninstalled: boolean, shopGid: string | null = null) =>
  insertReturning(shopifyConnections, { storeId, shopDomain: shop, shopGid, accessTokenEncrypted: 'x', scope: 'x', uninstalledAt: uninstalled ? new Date() : null });

/** What one analysis of `shop` leaves behind under a store: a row in every table that records a shop. */
async function history(storeId: number, shop: string) {
  const audit = await insertReturning(audits, { storeId, overallScore: 50, metadata: { shopDomain: shop } });
  await db.insert(auditScores).values({ auditId: audit.id, pillar: 'seo', score: 50 });
  const finding = await insertReturning(findings, {
    auditId: audit.id, pillar: 'seo', subPillar: 'title-tags', title: 'T', severity: 'high', affectedCount: 1, affectedLabel: 'products', why: 'w', recommendation: 'r',
  });
  await db.insert(aiFixProposals).values({ findingId: finding.id, storeId, resourceType: 'product', resourceId: '1', field: 'seo.title', currentValue: 'a', proposedValue: 'b', reason: 'r' });
  await db.insert(jobs).values({ storeId, status: 'succeeded', auditId: audit.id });
  const scan = await insertReturning(linkScans, { storeId, shopDomain: shop, status: 'completed', phase: 'finishing', origin: `https://${shop}`, hosts: { list: [shop] } });
  await db.insert(linkScanUrls).values({ scanId: scan.id, url: `https://${shop}/a` });
  await db.insert(pagespeedReports).values({ storeId, requestedUrl: `https://${shop}/`, strategy: 'mobile', fetchedAt: new Date() });
  await db.insert(notifications).values({ storeId, type: 'integration_alert', title: 'Shopify store connected', message: `Rankvora AI is now connected to ${shop}.` });
  return audit;
}

/** The merchant's own workspace data, which records no shop. */
async function workspace(storeId: number) {
  await db.insert(pageSettings).values({ storeId, slug: 'content.blog-freshness', values: { x: 'y' } });
  await db.insert(schemaTemplates).values({ storeId, schemaType: 'Product', context: 'product' });
  await db.insert(onboardingState).values({ storeId });
  await db.insert(aiDiscoverySettings).values({ storeId });
  const query = await insertReturning(promptQueries, { storeId, query: `q${unique()}`, brandTerm: 'b' });
  await db.insert(promptChecks).values({ storeId, queryId: query.id, model: 'm', mentioned: false });
  await db.insert(googleConnections).values({ storeId, accessTokenEncrypted: 'x', scope: 'x' });
}

const STORE_TABLES = [
  audits, jobs, linkScans, pagespeedReports, notifications, shopifyConnections, integrations, aiFixProposals,
  pageSettings, schemaTemplates, onboardingState, aiDiscoverySettings, promptQueries, promptChecks, googleConnections,
] as const;

/** How many rows each table holds for a store, including the ones that hang off its audits and scans. */
async function counts(storeId: number): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  for (const table of STORE_TABLES) {
    out[getTableName(table)] = (await db.select().from(table).where(eq(table.storeId, storeId))).length;
  }
  out.stores = (await db.select().from(stores).where(eq(stores.id, storeId))).length;
  out.audit_scores = (await db.select().from(auditScores).innerJoin(audits, eq(audits.id, auditScores.auditId)).where(eq(audits.storeId, storeId))).length;
  out.findings = (await db.select().from(findings).innerJoin(audits, eq(audits.id, findings.auditId)).where(eq(audits.storeId, storeId))).length;
  out.link_scan_urls = (await db.select().from(linkScanUrls).innerJoin(linkScans, eq(linkScans.id, linkScanUrls.scanId)).where(eq(linkScans.storeId, storeId))).length;
  return out;
}

const total = async () => ({
  scores: (await db.select().from(auditScores)).length,
  findings: (await db.select().from(findings)).length,
  proposals: (await db.select().from(aiFixProposals)).length,
  urls: (await db.select().from(linkScanUrls)).length,
});

const userExists = async (id: number) => (await db.select().from(users).where(eq(users.id, id))).length === 1;

/** A complete account of one shop. */
async function merchant(shop: string, connection: 'live' | 'uninstalled' | 'none', shopGid: string | null = null) {
  const user = await account();
  const store = await storeFor(user.id, shop);
  if (connection !== 'none') await connect(store.id, shop, connection === 'uninstalled', shopGid);
  await db.insert(integrations).values({ storeId: store.id, provider: 'shopify', accountDetail: connection === 'none' ? null : shop });
  await history(store.id, shop);
  await workspace(store.id);
  return { user, store };
}

describe('shop/redact on an account that only ever held that shop', () => {
  it('erases the account and every row under it, and leaves another shop’s data whole', async () => {
    const gone = await merchant('gone-shop.myshopify.com', 'uninstalled');
    // An address that ENDS with the redacted one: a different shop.
    const kept = await merchant('not-gone-shop.myshopify.com', 'live');
    const before = await counts(kept.store.id);
    const totals = await total();

    const result = await eraseShopData('gone-shop.myshopify.com');

    assert.deepEqual(result, { outcome: 'erased', accountsDeleted: 1, storesDeleted: 1, storesTrimmed: 0 });
    assert.equal(await userExists(gone.user.id), false);
    for (const [table, rows] of Object.entries(await counts(gone.store.id))) assert.equal(rows, 0, `${table} still holds rows`);
    assert.deepEqual(await total(), { scores: totals.scores - 1, findings: totals.findings - 1, proposals: totals.proposals - 1, urls: totals.urls - 1 });
    assert.equal(await userExists(kept.user.id), true);
    assert.deepEqual(await counts(kept.store.id), before);

    // Shopify retries a webhook; a second delivery has nothing left to do.
    assert.equal((await eraseShopData('gone-shop.myshopify.com')).outcome, 'nothing-held');
  });

  it('finds a shop that was disconnected first, so no connection row is left', async () => {
    const left = await merchant('disconnected.myshopify.com', 'none');
    await handleShopRedact('disconnected.myshopify.com', { shop_id: 5, shop_domain: 'disconnected.myshopify.com' });
    assert.equal(await userExists(left.user.id), false);
    assert.equal((await counts(left.store.id)).audits, 0);
  });

  it('finds the shop by its Shopify id when the address on file is an older one', async () => {
    const renamed = await merchant('old-address.myshopify.com', 'uninstalled', 'gid://shopify/Shop/777');
    await handleShopRedact('new-address.myshopify.com', { shop_id: 777 });
    assert.equal(await userExists(renamed.user.id), false);
  });
});

describe('shop/redact on a workspace that another shop also used', () => {
  it('removes only the redacted shop’s records when a different shop is connected now', async () => {
    const user = await account();
    const store = await storeFor(user.id, 'second.myshopify.com');
    await history(store.id, 'first.myshopify.com');
    await connect(store.id, 'second.myshopify.com', false);
    await db.insert(integrations).values({ storeId: store.id, provider: 'shopify', status: 'connected', accountDetail: 'second.myshopify.com' });
    const second = await history(store.id, 'second.myshopify.com');
    await workspace(store.id);
    const before = await counts(store.id);

    const result = await eraseShopData('first.myshopify.com');

    assert.deepEqual(result, { outcome: 'erased', accountsDeleted: 0, storesDeleted: 0, storesTrimmed: 1 });
    assert.equal(await userExists(user.id), true);
    assert.deepEqual((await db.select().from(audits).where(eq(audits.storeId, store.id))).map((row) => row.id), [second.id]);
    assert.deepEqual(await counts(store.id), {
      ...before,
      audits: 1, audit_scores: 1, findings: 1, ai_fix_proposals: 1, jobs: 1, link_scans: 1, link_scan_urls: 1, pagespeed_reports: 1, notifications: 1,
    });
    const [pagespeed] = await db.select().from(pagespeedReports).where(eq(pagespeedReports.storeId, store.id));
    assert.equal(pagespeed?.requestedUrl, 'https://second.myshopify.com/');
    const [row] = await db.select().from(stores).where(eq(stores.id, store.id));
    assert.equal((row?.shopifyProfile as { shopDomain: string }).shopDomain, 'second.myshopify.com');
    const [integration] = await db.select().from(integrations).where(eq(integrations.storeId, store.id));
    assert.equal(integration?.status, 'connected');
  });

  it('clears the Shopify facts copied from the redacted shop, keeping the other shop’s older audits', async () => {
    const user = await account();
    const store = await storeFor(user.id, 'latest.myshopify.com');
    const earlier = await history(store.id, 'earlier.myshopify.com');
    await history(store.id, 'latest.myshopify.com');

    await eraseShopData('latest.myshopify.com');

    assert.deepEqual((await db.select().from(audits).where(eq(audits.storeId, store.id))).map((row) => row.id), [earlier.id]);
    const [row] = await db.select().from(stores).where(eq(stores.id, store.id));
    assert.equal(row?.shopifyProfile, null);
    assert.equal(row?.name, '');
    assert.equal(row?.url, '');
    assert.equal(row?.country, 'Unspecified');
  });

  it('deletes only the redacted shop’s store when the account has another shop elsewhere', async () => {
    const user = await account();
    const closing = await storeFor(user.id, 'closing.myshopify.com');
    await connect(closing.id, 'closing.myshopify.com', true);
    await history(closing.id, 'closing.myshopify.com');
    const trading = await storeFor(user.id, 'trading.myshopify.com');
    await connect(trading.id, 'trading.myshopify.com', false);
    await history(trading.id, 'trading.myshopify.com');
    const before = await counts(trading.id);

    const result = await eraseShopData('closing.myshopify.com');

    assert.deepEqual(result, { outcome: 'erased', accountsDeleted: 0, storesDeleted: 1, storesTrimmed: 0 });
    assert.equal(await userExists(user.id), true);
    assert.equal((await counts(closing.id)).stores, 0);
    assert.deepEqual(await counts(trading.id), before);
  });
});

describe('shop/redact that must not erase', () => {
  it('keeps everything while the shop has the app installed again', async () => {
    const back = await merchant('came-back.myshopify.com', 'live');
    const before = await counts(back.store.id);
    assert.equal((await eraseShopData('came-back.myshopify.com')).outcome, 'installed');
    assert.deepEqual(await counts(back.store.id), before);
  });

  it('keeps everything when the address is on file for a different Shopify shop', async () => {
    const other = await merchant('reused.myshopify.com', 'uninstalled', 'gid://shopify/Shop/1');
    const before = await counts(other.store.id);
    assert.equal((await eraseShopData('reused.myshopify.com', 2)).outcome, 'address-reused');
    assert.deepEqual(await counts(other.store.id), before);
  });

  it('does nothing for a shop it never saw, or a value that is not a shop address', async () => {
    const usersBefore = (await db.select().from(users)).length;
    assert.equal((await eraseShopData('never-seen.myshopify.com')).outcome, 'nothing-held');
    assert.equal((await eraseShopData('')).outcome, 'nothing-held');
    assert.equal((await eraseShopData('%')).outcome, 'nothing-held');
    assert.equal((await db.select().from(users)).length, usersBefore);
  });
});
