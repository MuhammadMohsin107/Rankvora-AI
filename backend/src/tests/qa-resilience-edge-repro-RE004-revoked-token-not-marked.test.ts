// ─── REPRO RE-004: a revoked Shopify token (HTTP 401 on the Admin API) is not recorded on the integration ───────────
//
// REGRESSION TEST (failed before the fix). A 401 from Shopify becomes StoreDataError('TOKEN_REVOKED') (audit-engine/store-data/shopify-client.ts:137).
// services/shopify-sync.service.ts syncShopifyStore catches it and only writes `shopify_connections.last_sync_error` + a bell row; it never
// sets integrations.status = 'needs_attention' (the only writers are shopify-oauth.service.ts markReauthRequired, which runs for DATE-based
// expiry and a refused refresh, never for a 401 on a live-looking token). Consequences proven below:
//   • GET /api/integrations (the list the Integrations page and the dashboard read) keeps saying Shopify is "connected" after a 401;
//   • (not asserted here) nothing marks the connection, so later audits discover the same dead token again one by one;
//   • the sync failure is answered 502 SHOPIFY_SYNC_FAILED, while lib/shopify-errors.ts answers the same TOKEN_REVOKED with 409
//     SHOPIFY_RECONNECT_REQUIRED on every other route, so the screen cannot act on it by code.

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { call, insertReturning, makeTenant, startApp, stopApp } from './helpers/qa-inventory-core.js';

const { integrations } = await import('../db/schema.js');

before(async () => {
  await startApp();
  const blocking = globalThis.fetch;
  globalThis.fetch = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
    if (!url.hostname.endsWith('.myshopify.com')) return blocking(input, init);
    return new Response('{"errors":"[API] Invalid API key or access token"}', { status: 401 });
  }) as typeof fetch;
});
after(async () => { await stopApp(); });

describe('RE-004 revoked token', () => {
  it('after a 401 the integrations list no longer reports Shopify as connected', async () => {
    const tenant = await makeTenant('re004');
    await insertReturning(integrations, { storeId: tenant.storeId, provider: 'shopify', status: 'connected' });
    const sync = await call('/api/shopify/sync', { method: 'POST', token: tenant.token() });
    assert.equal(sync.status !== 200, true);
    const list = await call('/api/integrations', { token: tenant.token() });
    assert.equal(list.status, 200);
    const rows: Array<{ provider?: string; id?: string; status: string }> = list.json.data;
    const shopify = rows.find((row) => (row.provider ?? row.id) === 'shopify');
    assert.ok(shopify, list.text.slice(0, 300));
    assert.equal(shopify.status, 'needs_attention', `Shopify still reads "${shopify.status}" after Shopify refused the token`);
  });

  it('a revoked token on a sync is answered with the same 409 SHOPIFY_RECONNECT_REQUIRED the other routes use', async () => {
    const tenant = await makeTenant('re004b');
    await insertReturning(integrations, { storeId: tenant.storeId, provider: 'shopify', status: 'connected' });
    const sync = await call('/api/shopify/sync', { method: 'POST', token: tenant.token() });
    assert.equal(sync.status, 409, `got ${sync.status} ${sync.text}`);
    assert.equal(sync.json.code, 'SHOPIFY_RECONNECT_REQUIRED');
  });
});
