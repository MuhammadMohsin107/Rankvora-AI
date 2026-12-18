// ─── TI-004 (fixed): a merchant cannot claim another e-mail address and so block its real owner from signing up (npm test) ─
// Was: PUT /api/users/me accepted any `email` (only its shape was checked, nothing proved the caller owns it) and
// services/user.service.ts stored it once no other account held it. shopify-account.service.ts then REFUSES to create an account for a
// shop whose Shopify owner e-mail an existing account already uses (SHOPIFY_LOGIN_EMAIL_TAKEN, "ACCOUNTS ARE NEVER LINKED BY EMAIL").
// So merchant M, signed in through their own shop, could set their address to a victim's — a competitor's, or a known agency's — before
// the victim opened the app for the first time; the victim's shop could then never create its account ("Contact support").
//
// Now: the address is Shopify's and read-only (services/user.service.ts). A different address is refused with 403 EMAIL_MANAGED_BY_SHOPIFY,
// so changing the profile e-mail cannot block a different shop's sign-up.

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
  it('the squatter cannot set the victim\'s address, and their own address is left as it was', async () => {
    const before = (await call('/api/users/me', { token: m.token() })).json.data.email as string;
    const reply = await call('/api/users/me', { method: 'PUT', token: m.token(), body: { email: 'Victim.Owner@brand.example' } });
    assert.equal(reply.status, 403);
    assert.equal(reply.json.code, 'EMAIL_MANAGED_BY_SHOPIFY');
    assert.equal((await call('/api/users/me', { token: m.token() })).json.data.email, before);
  });

  it('so the victim\'s shop can still open its account when it first opens the app', async () => {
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
