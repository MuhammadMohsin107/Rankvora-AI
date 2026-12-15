// ─── REPRO AS-008: the OAuth callback never checks Shopify's `timestamp` ─────────────────────────────
// Shopify signs `timestamp` into every callback query. handleShopifyCallback (services/shopify-oauth.service.ts)
// verifies the HMAC, which covers it, but never compares it with the clock, so a captured callback URL stays
// HMAC-valid forever; only the 10-minute `state` and the single-use authorization code limit a replay. Hardening: a
// callback whose timestamp is far from "now" should be refused (the shopify-api library allows about 90 seconds).
//
// EXPECTED (secure) behaviour, asserted below: a callback stamped 1970 (or a day old) is refused with a "failed"
// redirect, while the control (stamped now) still connects. The "stale" tests FAIL today.

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { call, makeTenant, shopifyApproves, signedCallbackQuery, startApp, stopApp, useShopifyStandIn } from './helpers/qa-auth-shopify.js';

before(startApp);
after(stopApp);

async function callbackWith(timestamp: string, label: string): Promise<string> {
  const tenant = await makeTenant(label);
  const install = await call(`/api/shopify/install?shop=${tenant.shop}`, { token: tenant.token() });
  assert.equal(install.status, 200);
  const state = new URL(install.json.data.url).searchParams.get('state')!;
  useShopifyStandIn(shopifyApproves(tenant.shop, { access: 'shpat_as8', refresh: 'shprt_as8' }, 'gid://shopify/Shop/808'));
  const reply = await call(`/api/shopify/callback?${signedCallbackQuery({ shop: tenant.shop, state, code: 'as8-code', timestamp })}`);
  assert.equal(reply.status, 302);
  return reply.headers.get('location') ?? '';
}

describe('AS-008: callback timestamp freshness', () => {
  it('control: a callback stamped now connects', async () => {
    const location = await callbackWith(String(Math.floor(Date.now() / 1000)), 'as8a');
    assert.match(location, /shopify=connected/);
  });

  it('a callback stamped in 1970 is refused', async () => {
    const location = await callbackWith('1', 'as8b');
    assert.match(location, /shopify=failed/, `stale callback accepted: ${location}`);
  });

  it('a callback stamped a day ago is refused', async () => {
    const location = await callbackWith(String(Math.floor(Date.now() / 1000) - 86_400), 'as8c');
    assert.match(location, /shopify=failed/, `stale callback accepted: ${location}`);
  });
});
