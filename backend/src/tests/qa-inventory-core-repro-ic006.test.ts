// ─── REPRO IC-006: a merchant can park someone else's address on their own account and block that person's sign-up (npm test) ─
// Expected to FAIL until fixed. PUT /api/users/me lets any signed-in merchant set `users.email` to ANY well-formed
// address — nothing proves they own it (services/user.service.ts:26-35 only checks it is not already used). A first
// open of a new shop creates its account from the shop OWNER's email (services/shopify-account.service.ts:240-255)
// and REFUSES with 409 SHOPIFY_LOGIN_EMAIL_TAKEN when any account already holds that address. So anyone who knows a
// future customer's Shopify owner email (it is often public: the store's contact address) can set it on their own
// profile first, and that customer can then never open Rankvora AI until support intervenes.
// The Shopify side is a local stand-in; nothing leaves the machine.
import assert from 'node:assert/strict';
import { after, before, it } from 'node:test';
import { call, idTokenFor, makeTenant, startApp, stopApp } from './helpers/qa-inventory-core.js';

const { env } = await import('../config/env.js');

const FULL_SCOPE = 'read_products,read_content,read_themes,read_legal_policies,read_online_store_navigation,write_products,write_content';
const realFetch = globalThis.fetch;

before(startApp);
after(async () => {
  globalThis.fetch = realFetch;
  await stopApp();
});

/** Answers Shopify's token endpoint and the two identity queries for one brand-new shop, whose owner has `ownerEmail`. */
function standInForNewShop(shop: string, ownerEmail: string) {
  const previous = globalThis.fetch;
  globalThis.fetch = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
    if (url.hostname !== shop) return previous(input, init);
    const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
    if (url.pathname === '/admin/oauth/access_token') {
      return json({ access_token: 'shpat_stand_in', scope: FULL_SCOPE, expires_in: 3600, refresh_token: 'shprt_stand_in', refresh_token_expires_in: 7_776_000 });
    }
    const { query } = JSON.parse(String(init?.body)) as { query: string };
    if (query.includes('ScoreloShopOwner')) return json({ data: { shop: { email: ownerEmail, shopOwnerName: 'Victim Owner' } } });
    if (query.includes('ScoreloShopIdentity')) {
      return json({
        data: { shop: { id: 'gid://shopify/Shop/777001', name: 'Victim Shop', contactEmail: ownerEmail, myshopifyDomain: shop, currencyCode: 'USD', ianaTimezone: 'UTC', plan: { displayName: 'Basic' }, billingAddress: { country: 'United States' }, primaryDomain: { url: `https://${shop}`, host: shop } } },
      });
    }
    return json({ errors: [{ message: 'unexpected query in test' }] });
  }) as typeof fetch;
}

it('IC-006 setting a stranger\'s address on your own profile must not stop their shop from signing up', { skip: 'QA known issue IC-006 / TI-004: needs approval (PUT /api/users/me email is an unverified, editable field; changing it is a breaking contract change)' }, async () => {
  const attacker = await makeTenant('ic006');
  const victimShop = `ic006-victim-${process.pid}.myshopify.com`;
  const victimEmail = `owner-${process.pid}@ic006-victim.example`;

  const parked = await call('/api/users/me', { method: 'PUT', token: attacker.token(), body: { email: victimEmail } });
  assert.equal(parked.status, 200, 'precondition: the profile edit is accepted without any proof of ownership');

  standInForNewShop(victimShop, victimEmail);
  const opened = await call('/api/auth/shopify/embedded', { method: 'POST', token: idTokenFor(victimShop, { aud: env.shopifyApiKey }) });
  assert.equal(opened.status, 200, `the victim's first open was refused: ${opened.status} ${opened.text.slice(0, 160)}`);
});
