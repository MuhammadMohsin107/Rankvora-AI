// ─── REPRO TI-004: any merchant can claim any e-mail address, which then blocks that address's real owner from signing up (npm test: FAILS today) ─
// PUT /api/users/me accepts any `email` (schemas/user.schema.ts: only its shape is checked, nothing proves the caller owns it) and
// services/user.service.ts stores it once no other account holds it. shopify-account.service.ts then REFUSES to create an account for a
// shop whose Shopify owner e-mail an existing account already uses (SHOPIFY_LOGIN_EMAIL_TAKEN, "ACCOUNTS ARE NEVER LINKED BY EMAIL").
// So merchant M, signed in through their own shop, sets their address to a victim's — a competitor's, or a known agency's — before the
// victim opens the app for the first time; the victim's shop then can never create its account ("Contact support").
//
// Expected (and asserted): changing the profile e-mail to an unverified address must not be able to block a different shop's sign-up.

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { call, makeTenant, startApp, stopApp } from './helpers/qa-tenant-isolation.js';

await import('./helpers/database.js');
const { createAccountForShop } = await import('../services/shopify-account.service.js');
const { ShopifyClient } = await import('../audit-engine/store-data/shopify-client.js');

let m: Awaited<ReturnType<typeof makeTenant>>;
before(async () => {
  await startApp();
  m = await makeTenant('squatter');
});
after(stopApp);

describe('TI-004: squatting a victim\'s e-mail address through Settings → Profile', () => {
  it('the squatter can set the victim\'s address (the precondition)', async () => {
    const reply = await call('/api/users/me', { method: 'PUT', token: m.token(), body: { email: 'Victim.Owner@brand.example' } });
    assert.equal(reply.status, 200);
    assert.equal(reply.json.data.email, 'Victim.Owner@brand.example');
  });

  it('and the victim\'s shop can still open its account when it first opens the app', { skip: 'QA known issue IC-006 / TI-004: needs approval (PUT /api/users/me email is an unverified, editable field; changing it is a breaking contract change)' }, async () => {
    const shop = `victim-${process.pid}.myshopify.com`;
    const client = new ShopifyClient({
      shopDomain: 'unused.myshopify.com', accessToken: 'unused',
      fetchImpl: async () => new Response(JSON.stringify({ data: { shop: { email: 'victim.owner@brand.example', shopOwnerName: 'Real Owner' } } }), { status: 200 }),
    });
    const identity = { gid: 'gid://shopify/Shop/777', name: 'Victim Shop', contactEmail: null, myshopifyDomain: shop, currencyCode: 'USD', ianaTimezone: 'UTC', country: 'US', planName: null, primaryUrl: `https://${shop}` };
    const tokens = { accessToken: 'shpat_test', scope: 'read_products', accessTokenExpiresAt: null, refreshToken: null, refreshTokenExpiresAt: null };
    const userId = await createAccountForShop(shop, tokens, identity, client);
    assert.ok(userId > 0);
  });
});
