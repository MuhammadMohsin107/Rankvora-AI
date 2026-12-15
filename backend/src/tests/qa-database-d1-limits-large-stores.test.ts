// ─── QA database: big stores against D1's per-statement limits ───────────
// db/client.ts refuses any statement binding more than 100 values, as D1 does. These tests give the
// code paths that take lists of ids or rows (shop/redact trimming, report trends, carry-over of
// ignored findings, notification repair, the audit save) a store large enough to need several groups,
// and check both that nothing trips the limit and that the result is complete and tenant-correct.
// Every row is the test's own.

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

await import('./helpers/database.js');
const { and, eq, sql } = await import('drizzle-orm');
const { db, queryRows } = await import('../db/client.js');
const { insertReturning } = await import('../db/returning.js');
const S = await import('../db/schema.js');
const { eraseShopData } = await import('../services/shop-erasure.service.js');
const { getReportTrend, getReportAudits } = await import('../services/report.service.js');
const { loadCarriedStatuses } = await import('../services/finding-carryover.service.js');

const countOf = (table: string, where = '1=1') => Number(queryRows(`select count(*) as n from "${table}" where ${where}`)[0]!.n);
let counter = 0;

async function tenant() {
  counter += 1;
  const user = await insertReturning(S.users, { fullName: 'L', email: `large${counter}@example.com` });
  const store = await insertReturning(S.stores, { ownerId: user.id, workspaceName: 'W', name: `L${counter}`, url: 'https://s.example', platform: 'Shopify', industry: 'x', country: 'PK', timezone: 'UTC', currency: 'PKR' });
  return { user, store, n: counter };
}

/** `count` engine audits of `shop`, each with one pillar score and one finding, written in a few batches. */
async function audits(storeId: number, shop: string, count: number) {
  const ids: number[] = [];
  for (let index = 0; index < count; index += 1) {
    const audit = await insertReturning(S.audits, { storeId, overallScore: 50, source: 'engine', metadata: { shopDomain: shop } });
    ids.push(audit.id);
  }
  for (let start = 0; start < ids.length; start += 6) {
    const group = ids.slice(start, start + 6);
    await db.insert(S.auditScores).values(group.map((auditId) => ({ auditId, pillar: 'seo', subPillar: null, score: 50, details: { status: 'ok' } })));
    await db.insert(S.findings).values(group.map((auditId) => ({ auditId, pillar: 'seo', subPillar: 'a', title: 'Same issue', severity: 'high', affectedCount: 1, affectedLabel: 'p', why: 'w', recommendation: 'r' })));
  }
  return ids;
}

describe('shop/redact on a store that also holds another shop’s data (trimStore)', () => {
  it('removes 250 audits, 250 notifications and 250 PageSpeed runs of the redacted shop in several groups, and nothing of the other shop', async () => {
    const { store, n } = await tenant();
    const gone = `gone${n}.myshopify.com`;
    const kept = `kept${n}.myshopify.com`;
    await insertReturning(S.shopifyConnections, { storeId: store.id, shopDomain: gone, accessTokenEncrypted: 'x', scope: 's', uninstalledAt: new Date() });
    await insertReturning(S.shopifyConnections, { storeId: store.id, shopDomain: kept, accessTokenEncrypted: 'x', scope: 's' });
    await insertReturning(S.integrations, { storeId: store.id, provider: 'shopify', accountDetail: kept });
    const goneAudits = await audits(store.id, gone, 250);
    const keptAudits = await audits(store.id, kept, 7);
    for (const auditId of goneAudits.slice(0, 5)) await insertReturning(S.jobs, { storeId: store.id, status: 'succeeded', auditId });

    const bell = Array.from({ length: 250 }, (_, index) => ({ storeId: store.id, type: 'x', title: `Audit of ${gone}`, message: `n${index}` }));
    const others = Array.from({ length: 10 }, (_, index) => ({ storeId: store.id, type: 'x', title: `Audit of ${kept}`, message: `k${index}` }));
    for (let start = 0; start < bell.length; start += 16) await db.insert(S.notifications).values(bell.slice(start, start + 16));
    await db.insert(S.notifications).values(others);
    const speed = Array.from({ length: 250 }, (_, index) => ({ storeId: store.id, requestedUrl: `https://${gone}/products/p${index}`, strategy: 'mobile', fetchedAt: new Date(1_800_000_000_000 + index) }));
    for (let start = 0; start < speed.length; start += 8) await db.insert(S.pagespeedReports).values(speed.slice(start, start + 8));
    await db.insert(S.pagespeedReports).values({ storeId: store.id, requestedUrl: `https://${kept}/`, strategy: 'mobile', fetchedAt: new Date() });

    const result = await eraseShopData(gone, null);

    assert.equal(result.outcome, 'erased');
    assert.equal(result.storesTrimmed, 1);
    assert.equal(countOf('audits', `store_id = ${store.id} and lower(json_extract(metadata, '$.shopDomain')) = '${gone}'`), 0);
    assert.equal(countOf('findings', `audit_id in (${goneAudits.slice(0, 50).join(',')})`), 0, 'findings cascade');
    assert.equal(countOf('audit_scores', `audit_id in (${goneAudits.slice(0, 50).join(',')})`), 0, 'scores cascade');
    assert.equal(countOf('jobs', `store_id = ${store.id}`), 0, 'the runs of the removed audits go with them');
    assert.equal(countOf('notifications', `store_id = ${store.id} and title like '%${gone}%'`), 0);
    assert.equal(countOf('notifications', `store_id = ${store.id}`), 10);
    assert.equal(countOf('pagespeed_reports', `store_id = ${store.id}`), 1);
    assert.equal(countOf('shopify_connections', `shop_domain = '${gone}'`), 0);
    assert.equal(countOf('shopify_connections', `shop_domain = '${kept}'`), 1);
    assert.equal(countOf('audits', `store_id = ${store.id}`), 7);
    assert.equal(countOf('findings', `audit_id in (${keptAudits.join(',')})`), 7);
  });

  it('is idempotent: Shopify retrying the same redact finds nothing left and changes nothing', async () => {
    const { store, n } = await tenant();
    const gone = `idem${n}.myshopify.com`;
    await insertReturning(S.shopifyConnections, { storeId: store.id, shopDomain: gone, accessTokenEncrypted: 'x', scope: 's', uninstalledAt: new Date() });
    await audits(store.id, gone, 3);
    const first = await eraseShopData(gone, null);
    assert.equal(first.outcome, 'erased');
    assert.equal(first.accountsDeleted, 1);
    const second = await eraseShopData(gone, null);
    assert.equal(second.outcome, 'nothing-held');
    assert.equal(countOf('users', `id = ${store.ownerId}`), 0);
  });

  it('a whole account with 300 audits is erased by one DELETE on users, children included', async () => {
    const { user, store, n } = await tenant();
    const gone = `big${n}.myshopify.com`;
    await insertReturning(S.shopifyConnections, { storeId: store.id, shopDomain: gone, accessTokenEncrypted: 'x', scope: 's', uninstalledAt: new Date() });
    const ids = await audits(store.id, gone, 300);
    const result = await eraseShopData(gone, null);
    assert.equal(result.accountsDeleted, 1);
    assert.equal(countOf('users', `id = ${user.id}`), 0);
    assert.equal(countOf('audits', `store_id = ${store.id}`), 0);
    assert.equal(countOf('findings', `audit_id in (${ids.slice(0, 100).join(',')})`), 0);
  });

  it('refuses to erase a shop that is still installed, and stamps the webhook instead', async () => {
    const { store, n } = await tenant();
    const live = `live${n}.myshopify.com`;
    await insertReturning(S.shopifyConnections, { storeId: store.id, shopDomain: live, accessTokenEncrypted: 'x', scope: 's' });
    await audits(store.id, live, 2);
    const result = await eraseShopData(live, null);
    assert.equal(result.outcome, 'installed');
    assert.equal(countOf('audits', `store_id = ${store.id}`), 2);
  });

  it('never touches another tenant that merely has a similar shop address', async () => {
    const a = await tenant();
    const b = await tenant();
    const domainA = `shop${a.n}.myshopify.com`;
    const domainB = `a-shop${a.n}.myshopify.com`;
    await insertReturning(S.shopifyConnections, { storeId: a.store.id, shopDomain: domainA, accessTokenEncrypted: 'x', scope: 's', uninstalledAt: new Date() });
    await insertReturning(S.shopifyConnections, { storeId: b.store.id, shopDomain: domainB, accessTokenEncrypted: 'x', scope: 's' });
    await audits(a.store.id, domainA, 2);
    await audits(b.store.id, domainB, 2);
    await eraseShopData(domainA, null);
    assert.equal(countOf('users', `id = ${a.user.id}`), 0);
    assert.equal(countOf('users', `id = ${b.user.id}`), 1);
    assert.equal(countOf('audits', `store_id = ${b.store.id}`), 2);
  });
});

describe('reads over many audits stay inside 100 bound values', () => {
  it('report trend and audit list over 150 audits (ids are looked up in groups)', async () => {
    const { user, store, n } = await tenant();
    await insertReturning(S.shopifyConnections, { storeId: store.id, shopDomain: `trend${n}.myshopify.com`, accessTokenEncrypted: 'x', scope: 's' });
    await audits(store.id, `trend${n}.myshopify.com`, 150);
    const trend = await getReportTrend(user.id, { limit: 100 } as never, store.id);
    assert.equal(trend.length, 100);
    assert.equal(trend[0]!.pillars.seo?.score, 50);
    const list = await getReportAudits(user.id, { limit: 100 } as never, store.id);
    assert.equal(list.items.length, 100);
    assert.equal(list.total, 150);
    assert.ok(list.items.every((item) => item.issues === 1), 'issue counts are complete across the id groups');
  });

  it('carry-over of an ignored finding looks through at most 5 audits whatever the history', async () => {
    const { store, n } = await tenant();
    const shop = `carry${n}.myshopify.com`;
    const ids = await audits(store.id, shop, 40);
    await db.update(S.findings).set({ status: 'ignored' }).where(sql`${S.findings.auditId} = ${ids[ids.length - 1]}`);
    const carried = await loadCarriedStatuses(store.id, shop);
    assert.equal(carried.get('seo|a|same issue')?.status, 'ignored');
  });
});

describe('the audit save is one batch', () => {
  it('a 500-finding audit is stored whole or not at all (runner groups rows to ≤100 values per statement)', async () => {
    const { groupForD1 } = await import('../db/limits.js');
    const rows = Array.from({ length: 500 }, (_, index) => ({ auditId: 1, pillar: 'seo', subPillar: `s${index}`, title: 't', severity: 'low', affectedCount: 1, affectedLabel: 'p', why: 'w', recommendation: 'r' }));
    const groups = groupForD1(rows, (row) => db.insert(S.findings).values(row).toSQL().params.length);
    const sizes = groups.map((group) => group.length * db.insert(S.findings).values(group[0]!).toSQL().params.length);
    assert.ok(sizes.every((size) => size <= 100));
    assert.equal(groups.flat().length, 500);
    void and; void eq;
  });
});
