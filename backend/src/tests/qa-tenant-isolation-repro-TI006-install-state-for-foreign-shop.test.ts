// ─── REPRO TI-006: any signed-in merchant can mint a "connect" link that attaches ANOTHER shop to THEIR account (npm test: FAILS today) ─
// GET /api/shopify/install?shop=<anything>.myshopify.com (controllers/shopify.controller.ts getInstall) signs {caller's account, caller's store,
// the shop named in the query} into the OAuth `state` (lib/jwt.ts signShopifyState) and returns Shopify's authorize URL for THAT shop. The
// callback (handleShopifyCallback) trusts the state: it checks Shopify's HMAC (so the code really came from the named shop), that the state's shop
// equals the callback's shop, and that the state's account owns the state's store — but nothing ties the state to the BROWSER that completes it.
// So merchant M can send the URL for victim shop V to V's admin. Shopify skips its consent screen for an app V already granted (managed
// installation), redirects straight back with a valid code and hmac, and V's shop is connected to M's account and store — V's token, catalogue and
// every later audit now belong to M, and V opening the app resolves (findInstalledOwner) to M's account. It is refused only when V already holds a
// LIVE connection (409 SHOPIFY_SHOP_ALREADY_CLAIMED); a shop that installed through Shopify but has not yet opened the app here, or one that
// uninstalled (its lapsed claim is released), is open to it.
//
// Expected (and asserted): a caller authenticated as shop M cannot obtain an install link for a different shop V.

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import jwt from 'jsonwebtoken';
import { call, env, makeTenant, startApp, stopApp } from './helpers/qa-tenant-isolation.js';

let m: Awaited<ReturnType<typeof makeTenant>>;
before(async () => {
  await startApp();
  m = await makeTenant('attacker');
});
after(stopApp);

describe('TI-006: install link for a shop other than the caller\'s own', () => {
  it('control: the caller\'s own shop is fine, and the state carries the caller\'s identity', async () => {
    const reply = await call(`/api/shopify/install?shop=${m.shop}`, { token: m.token() });
    assert.equal(reply.status, 200);
    const claims = jwt.decode(new URL(reply.json.data.url).searchParams.get('state')!) as unknown as { sub: number; shop: string };
    assert.equal(claims.sub, m.userId);
    assert.equal(claims.shop, m.shop);
  });

  it('is refused for somebody else\'s shop', async () => {
    const victim = 'victim-not-yet-opened.myshopify.com';
    const reply = await call(`/api/shopify/install?shop=${victim}`, { token: m.token() });
    assert.ok(reply.status >= 400 && reply.status < 500, `a ${reply.status} issued a link: ${reply.text.slice(0, 160)}`);
    assert.equal(reply.json?.data?.url, undefined);
    assert.ok(env.shopifyApiKey);
  });
});
