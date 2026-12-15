// ─── QA resilience: what a revoked / refused Shopify token does to the store's state and to the caller (npm test) ───
// The REAL app over HTTP on the in-memory database; Shopify is a local fake `fetch`. Nothing real is contacted.

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { eq } from 'drizzle-orm';
import { call, insertReturning, makeTenant, startApp, stopApp, type Tenant } from './helpers/qa-inventory-core.js';

const { db } = await import('../db/client.js');
const { integrations, notifications, shopifyConnections } = await import('../db/schema.js');

let shopifyStatus = 401;
let shopifyBody = '{}';
const shopifyCalls: string[] = [];

before(async () => {
  await startApp();
  const blocking = globalThis.fetch;
  globalThis.fetch = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
    if (!url.hostname.endsWith('.myshopify.com')) return blocking(input, init);
    shopifyCalls.push(`${init?.method ?? 'GET'} ${url.pathname}`);
    return new Response(shopifyBody, { status: shopifyStatus, headers: { 'Content-Type': 'application/json' } });
  }) as typeof fetch;
});
after(async () => { await stopApp(); });

async function connectedTenant(): Promise<Tenant> {
  const tenant = await makeTenant('revoked');
  await insertReturning(integrations, { storeId: tenant.storeId, provider: 'shopify', status: 'connected' });
  return tenant;
}

describe('a Shopify token Shopify no longer accepts (HTTP 401 on the Admin API)', () => {
  it('POST /api/shopify/sync fails cleanly (409 SHOPIFY_RECONNECT_REQUIRED, RE-004), tells the merchant to reconnect, and leaks nothing', async () => {
    const tenant = await connectedTenant();
    shopifyStatus = 401;
    shopifyBody = '{"errors":"[API] Invalid API key or access token (unrecognized login or wrong password)"}';
    shopifyCalls.length = 0;
    const reply = await call('/api/shopify/sync', { method: 'POST', token: tenant.token() });
    assert.equal(reply.status, 409);
    assert.equal(reply.json.code, 'SHOPIFY_RECONNECT_REQUIRED');
    assert.match(reply.json.error, /reconnect/i);
    assert.doesNotMatch(reply.text, /shpat|access token|unrecognized login|qa-not-a-real-token/i);
    assert.ok(shopifyCalls.length >= 1 && shopifyCalls.length <= 3, `a permanent 401 must not be retried: ${shopifyCalls.length} calls`);
  });

  it('the failure is recorded where the Integrations page reads it (status "reauthorization_required" + a reconnect message, RE-004)', async () => {
    const tenant = await connectedTenant();
    shopifyStatus = 401;
    await call('/api/shopify/sync', { method: 'POST', token: tenant.token() });
    const status = await call('/api/shopify/status', { token: tenant.token() });
    assert.equal(status.status, 200);
    assert.equal(status.json.data.status, 'reauthorization_required');
    assert.match(status.json.data.lastSyncError, /reconnect/i);
    const [connection] = await db.select().from(shopifyConnections).where(eq(shopifyConnections.storeId, tenant.storeId));
    assert.match(connection!.lastSyncError ?? '', /reconnect/i);
  });

  it('the merchant is told once in the bell (critical/warning notification), not once per attempt', async () => {
    const tenant = await connectedTenant();
    shopifyStatus = 401;
    await call('/api/shopify/sync', { method: 'POST', token: tenant.token() });
    await call('/api/shopify/sync', { method: 'POST', token: tenant.token() });
    await call('/api/shopify/sync', { method: 'POST', token: tenant.token() });
    const rows = await db.select().from(notifications).where(eq(notifications.storeId, tenant.storeId));
    const sync = rows.filter((row) => row.title === 'Shopify sync failed');
    assert.equal(sync.length, 1, `three failed syncs produced ${sync.length} identical bell rows`);
    assert.match(sync[0]!.message, /reconnect/i);
  });

  it('a 403 (missing scope) is reported as a permission problem, not as an outage', async () => {
    const tenant = await connectedTenant();
    shopifyStatus = 403;
    const reply = await call('/api/shopify/sync', { method: 'POST', token: tenant.token() });
    assert.equal(reply.status, 409);
    assert.match(reply.json.error, /permission/i);
  });

  it('a garbled (non-JSON) 200 from Shopify is a clean JSON failure, never an HTML 500', async () => {
    const tenant = await connectedTenant();
    shopifyStatus = 200;
    shopifyBody = '<html>maintenance</html>';
    const reply = await call('/api/shopify/sync', { method: 'POST', token: tenant.token() });
    shopifyBody = '{}';
    assert.ok(reply.status === 502, `got ${reply.status}`);
    assert.ok(reply.json?.error, reply.text);
    assert.doesNotMatch(reply.text, /<html|SyntaxError|at \w+ \(/);
  });

  it('while it is failing, the failing store never makes another tenant\'s status read fail', async () => {
    const failing = await connectedTenant();
    const healthy = await connectedTenant();
    shopifyStatus = 401;
    await call('/api/shopify/sync', { method: 'POST', token: failing.token() });
    const other = await call('/api/shopify/status', { token: healthy.token() });
    assert.equal(other.status, 200);
    assert.equal(other.json.data.status, 'connected');
    assert.equal(other.json.data.lastSyncError, null);
  });
});
