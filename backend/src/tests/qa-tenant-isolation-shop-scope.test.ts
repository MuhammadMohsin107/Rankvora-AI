// Regression guards for the TI-001 fix (services/shop-scope.ts): the rule that hides a previous shop's history
// must not hide a store's OWN history. A store that is disconnected and then re-connected to the SAME shop, and a
// store with no live connection at all, still read everything they have.

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { call, db, idTokenFor, insertReturning, makeTenant, schema, startApp, stopApp } from './helpers/qa-tenant-isolation.js';
import { encryptToken } from '../lib/crypto.js';

const t = schema;
const TITLE = 'QA-own-history-finding';
let tenant: Awaited<ReturnType<typeof makeTenant>>;

before(async () => {
  await startApp();
  tenant = await makeTenant('ownhistory');
  const audit = await insertReturning(t.audits, { storeId: tenant.storeId, overallScore: 70, source: 'engine', metadata: { overallAvailable: true, shopDomain: tenant.shop } });
  await db.insert(t.auditScores).values({ auditId: audit.id, pillar: 'seo', score: 70 });
  const finding = await insertReturning(t.findings, {
    auditId: audit.id, pillar: 'seo', subPillar: 'title-tags', title: TITLE, severity: 'high', affectedCount: 2, affectedLabel: 'products', why: 'w', recommendation: 'r',
  });
  await insertReturning(t.aiFixProposals, {
    findingId: finding.id, storeId: tenant.storeId, resourceType: 'product', resourceId: '1', field: 'seo.title', currentValue: 'a', proposedValue: 'b', reason: 'r', status: 'applied',
  });
  await insertReturning(t.notifications, { storeId: tenant.storeId, type: 'critical_issue', title: 'Critical issues', message: 'QA own notice' });
});
after(stopApp);

describe('shop scope: a store\'s own history stays visible', () => {
  it('while the same shop is connected', async () => {
    const findings = await call('/api/findings', { token: tenant.token() });
    assert.deepEqual(findings.json.data.items.map((item: { title: string }) => item.title), [TITLE]);
    assert.equal((await call('/api/ai-fixes/history', { token: tenant.token() })).json.data.items.length, 1);
    assert.equal((await call('/api/notifications', { token: tenant.token() })).json.data.items.length, 1);
  });

  it('after Disconnect and a reconnect of the SAME shop', async () => {
    assert.equal((await call('/api/shopify/disconnect', { method: 'POST', token: tenant.token() })).status, 200);
    // Disconnect deletes the connection row; connecting again inserts a new one, with a new install time.
    await insertReturning(t.shopifyConnections, { storeId: tenant.storeId, shopDomain: tenant.shop, accessTokenEncrypted: encryptToken('qa-not-a-real-token'), scope: 'x', installedAt: new Date(Date.now() + 60_000) });
    const token = idTokenFor(tenant.shop);
    const findings = await call('/api/findings', { token });
    assert.deepEqual(findings.json.data.items.map((item: { title: string }) => item.title), [TITLE]);
    assert.equal((await call('/api/ai-fixes/history', { token })).json.data.items.length, 1);
    assert.equal((await call('/api/notifications', { token })).json.data.items.length, 1, 'notices written before a same-shop reinstall are still its own');
  });

  it('and a different shop whose own audit is the newest sees only that audit', async () => {
    assert.equal((await call('/api/shopify/disconnect', { method: 'POST', token: idTokenFor(tenant.shop) })).status, 200);
    const shopY = `ownhistory-y-${process.pid}.myshopify.com`;
    await db.delete(t.shopifyConnections);
    await insertReturning(t.shopifyConnections, { storeId: tenant.storeId, shopDomain: shopY, accessTokenEncrypted: encryptToken('qa-not-a-real-token'), scope: 'x' });
    const audit = await insertReturning(t.audits, { storeId: tenant.storeId, overallScore: 50, source: 'engine', metadata: { overallAvailable: true, shopDomain: shopY } });
    await insertReturning(t.findings, { auditId: audit.id, pillar: 'seo', subPillar: 'title-tags', title: 'QA-shop-y-finding', severity: 'high', affectedCount: 1, affectedLabel: 'products', why: 'w', recommendation: 'r' });
    const findings = await call('/api/findings', { token: idTokenFor(shopY) });
    assert.deepEqual(findings.json.data.items.map((item: { title: string }) => item.title), ['QA-shop-y-finding']);
  });
});
