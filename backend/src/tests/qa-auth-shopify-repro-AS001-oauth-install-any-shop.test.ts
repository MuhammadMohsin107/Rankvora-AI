// ─── REPRO AS-001: the OAuth connect flow lets one account install ANOTHER merchant's shop ───────────
// GET /api/shopify/install (controllers/shopify.controller.ts getInstall) signs whatever `shop` the caller types
// into a state that names the CALLER's user and store, and the callback (services/shopify-oauth.service.ts
// handleShopifyCallback) trusts that state alone: it is not bound to the browser that completes the flow (no
// cookie / nonce) and `shop` is never required to be the shop the caller's own ID token names.
//
// So an attacker (a merchant of shop A) can mint an authorize URL for VICTIM's shop carrying the ATTACKER's state,
// and get the victim — or anyone who can approve an install on that shop — to open it. Shopify then signs a perfectly
// valid callback for the victim's shop, and Rankvora AI files the victim's shop, its token and its audits under the
// attacker's account. From then on the victim's own App Bridge ID tokens resolve to the ATTACKER'S user id
// (findInstalledOwner), i.e. the victim is shown the attacker's workspace and the attacker reads the victim's catalogue.
// (The one-live-shop-per-workspace guard makes the attacker disconnect their own shop first; Disconnect is one click.)
//
// EXPECTED (secure) behaviour, asserted below: an install can only be started for the shop the caller's own ID token
// names. These tests FAIL today; they are the acceptance tests for the fix.

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { call, makeTenant, shopifyApproves, signedCallbackQuery, startApp, stopApp, useShopifyStandIn } from './helpers/qa-auth-shopify.js';

const { findInstalledOwner } = await import('../services/shopify-embedded.service.js');

before(startApp);
after(stopApp);

describe('AS-001: install is bound to the caller’s own shop', () => {
  it('GET /install for a shop other than the one in the caller’s ID token is refused', async () => {
    const attacker = await makeTenant('as1a');
    const victimShop = 'as1-victim-one.myshopify.com';
    const reply = await call(`/api/shopify/install?shop=${victimShop}`, { token: attacker.token() });
    assert.ok(reply.status >= 400 && reply.status < 500, `minting an authorize URL (with the attacker's state) for someone else's shop must be refused, got ${reply.status}`);
  });

  it('end to end: a victim approving an attacker-minted install does not hand their shop to the attacker', async () => {
    const attacker = await makeTenant('as1b');
    const victimShop = 'as1-victim-two.myshopify.com';

    // 1. The attacker mints a state for the victim's shop, then frees their own workspace (the one-shop guard).
    const install = await call(`/api/shopify/install?shop=${victimShop}`, { token: attacker.token() });
    // Fixed behaviour: the chain is broken at step 1 — no state is ever issued for a shop that is not the caller's.
    if (install.status !== 200) {
      assert.equal(install.status, 403, 'refused as a mismatched shop');
      assert.equal(install.json?.code, 'SHOPIFY_SHOP_MISMATCH');
      assert.equal(await findInstalledOwner(victimShop), null, 'and nothing was filed under anyone');
      return;
    }
    const state = new URL(install.json.data.url).searchParams.get('state');
    assert.equal((await call('/api/shopify/disconnect', { method: 'POST', token: attacker.token() })).status, 200);
    assert.ok(state);

    // 2. The victim (no Rankvora session at all) approves, and Shopify redirects their browser to the callback.
    useShopifyStandIn(shopifyApproves(victimShop, { access: 'shpat_victim', refresh: 'shprt_victim' }, 'gid://shopify/Shop/31337'));
    const reply = await call(`/api/shopify/callback?${signedCallbackQuery({ shop: victimShop, state: state!, code: 'victim-code', timestamp: '1' })}`);
    assert.equal(reply.status, 302);

    // 3. Whoever the victim's shop now resolves to must not be the attacker.
    assert.notEqual(await findInstalledOwner(victimShop), attacker.userId, 'the victim’s shop was filed under the attacker’s account');
  });
});
