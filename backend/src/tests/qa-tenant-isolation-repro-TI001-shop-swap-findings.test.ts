// ─── REPRO TI-001: a store that is re-connected to another shop keeps serving the FIRST shop's findings (npm test: FAILS today) ─
// A store row keeps its audit history across Disconnect, and a different shop can then be connected to it
// (services/shopify-oauth.service.ts: "Disconnect is the explicit way to replace a store"). The audit endpoints guard this:
// assertAuditOfConnectedShop (services/audit.service.ts) answers 404 AUDIT_STALE_STORE when the latest audit was of another
// shop than the one connected now ("showing it would present another store's data as this one's").
// The findings, fix proposals, fix history, link-scan and notification endpoints do not apply the same rule, so a person who
// opens the app through the NEW shop's ID token reads the OLD shop's issues, product names, URLs and proposed copy.
//
// Shop X and shop Y are two synthetic shops. The same account connects X, runs an audit, disconnects X, connects Y (the real
// disconnect route is used; the new connection row is what the OAuth callback inserts). Then Y's token reads.
// Expected (and asserted): nothing of X's reaches a request authenticated as Y. Today the guarded routes comply and the
// unguarded ones leak, which is what the failing assertions list.

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { call, db, idTokenFor, insertReturning, makeTenant, schema, startApp, stopApp } from './helpers/qa-tenant-isolation.js';
import { encryptToken } from '../lib/crypto.js';

const t = schema;
const X_SECRET = 'ZZX-old-shop-secret-finding';

let x: Awaited<ReturnType<typeof makeTenant>>;
let shopY = '';
let tokenY = '';

before(async () => {
  await startApp();
  x = await makeTenant('oldshop');
  // What an engine audit of shop X leaves behind: the audit records which shop it read.
  const audit = await insertReturning(t.audits, { storeId: x.storeId, overallScore: 64, source: 'engine', metadata: { overallAvailable: true, shopDomain: x.shop } });
  await db.insert(t.auditScores).values({ auditId: audit.id, pillar: 'seo', score: 64 });
  const finding = await insertReturning(t.findings, {
    auditId: audit.id, pillar: 'seo', subPillar: 'title-tags', title: X_SECRET, severity: 'critical', affectedCount: 4, affectedLabel: 'products',
    why: 'w', recommendation: 'r', details: { evidenceRows: [{ id: '1', cells: { name: 'ZZX Secret Product', url: `https://${x.shop}/products/zzx` } }] } as never,
  });
  await insertReturning(t.aiFixProposals, {
    findingId: finding.id, storeId: x.storeId, resourceType: 'product', resourceId: '9', field: 'seo.title',
    currentValue: 'ZZX old title', proposedValue: 'ZZX new title', reason: 'r', status: 'applied',
  });
  await insertReturning(t.notifications, { storeId: x.storeId, type: 'critical_issue', title: 'Critical issues', message: `ZZX critical issues on ${x.shop}`,
    // Written while X was connected, a while before Y was (a real reconnect takes longer than the one-second clock the notices are stamped with).
    createdAt: new Date(Date.now() - 60_000) });

  // Merchant presses Disconnect (the real route), then connects shop Y to the same workspace.
  assert.equal((await call('/api/shopify/disconnect', { method: 'POST', token: x.token() })).status, 200);
  shopY = `newshop-${process.pid}.myshopify.com`;
  await insertReturning(t.shopifyConnections, {
    storeId: x.storeId, shopDomain: shopY, accessTokenEncrypted: encryptToken('qa-not-a-real-token'),
    scope: 'read_products,read_content,read_themes,read_legal_policies,read_online_store_navigation,write_products,write_content',
  });
  tokenY = idTokenFor(shopY);
});
after(stopApp);

describe('TI-001: after shop X is replaced by shop Y on the same store, a request authenticated as Y', () => {
  it('control: Y really is signed in to that store, and the audit endpoints refuse X\'s audit as stale', async () => {
    const me = await call('/api/stores/current', { token: tokenY });
    assert.equal(me.status, 200);
    assert.equal(me.json.data.id, x.storeId);
    const latest = await call('/api/audits/latest', { token: tokenY });
    assert.equal(latest.status, 404);
    assert.equal(latest.json.code, 'AUDIT_STALE_STORE');
  });

  it('the stale-audit refusal itself does not name shop X\'s address to Y\'s staff', async () => {
    for (const path of ['/api/audits/latest', '/api/dashboard/summary', '/api/reports/audits']) {
      const reply = await call(path, { token: tokenY });
      assert.ok(!reply.text.includes(x.shop), `${path} -> ${reply.status}: ${reply.text.slice(0, 200)}`);
    }
  });

  const reads: Array<[string, string]> = [
    ['findings list', '/api/findings'],
    ['priority-ordered findings', '/api/findings?status=open'],
    ['AI fix history (names X\'s products and copy)', '/api/ai-fixes/history'],
    ['notifications (names X)', '/api/notifications'],
    ['dashboard signals (fix activity)', '/api/dashboard/signals'],
  ];
  for (const [name, path] of reads) {
    it(`does not read X's data from ${name}`, async () => {
      const reply = await call(path, { token: tokenY });
      assert.ok(!reply.text.includes('ZZX') && !reply.text.includes(X_SECRET) && !reply.text.includes(x.shop), `${path} -> ${reply.status}: ${reply.text.slice(0, 300)}`);
    });
  }

  it('does not read X\'s single finding or its fix proposals by id', async () => {
    const [finding] = await db.select().from(t.findings);
    const byId = await call(`/api/findings/${finding!.id}`, { token: tokenY });
    const proposals = await call(`/api/findings/${finding!.id}/ai-fix-proposals`, { token: tokenY });
    assert.ok(byId.status >= 400, `GET /api/findings/:id -> ${byId.status} ${byId.text.slice(0, 200)}`);
    assert.ok(proposals.status >= 400 || !proposals.text.includes('ZZX'), `GET .../ai-fix-proposals -> ${proposals.status} ${proposals.text.slice(0, 200)}`);
  });
});
