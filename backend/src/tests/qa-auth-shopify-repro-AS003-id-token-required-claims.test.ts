// ─── REPRO AS-003: the ID-token verifier does not REQUIRE the claims Shopify always sends ───────────
// lib/shopify-id-token.ts verifyShopifyIdToken passes jsonwebtoken only { algorithms, audience, clockTolerance }.
// jsonwebtoken validates `exp` / `nbf` when they are PRESENT but does not require them, and nothing checks `sid`
// or `jti` at all (`sub` is left optional on purpose: tests/shopify-id-token.test.ts accepts a token with no staff id). A token with the right signature but no `exp` is therefore accepted forever, and one with
// no `jti` / `sid` can never be tied to a session. Only Shopify can sign today, so this is hardening (defence in
// depth against a leaked client secret or a Shopify-side bug that omits `exp`), not an open door.
//
// EXPECTED behaviour, asserted below: a token missing exp or jti is refused (sid stays optional, see the verifier).
// These tests FAIL today; they are the acceptance tests for the fix.

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import jwt from 'jsonwebtoken';

const { env } = await import('../config/env.js');
const { verifyShopifyIdToken } = await import('../lib/shopify-id-token.js');

const SHOP = 'as3-shop.myshopify.com';
const now = Math.floor(Date.now() / 1000);
const full = { iss: `https://${SHOP}/admin`, dest: `https://${SHOP}`, aud: env.shopifyApiKey, sub: '1', sid: 's', jti: 'j', exp: now + 60, nbf: now - 5, iat: now - 5 };
const without = (claim: string) => {
  const copy: Record<string, unknown> = { ...full };
  delete copy[claim];
  return jwt.sign(copy, env.shopifyApiSecret!, { algorithm: 'HS256', noTimestamp: true });
};

describe('AS-003: required claims', () => {
  it('control: the complete token is accepted', () => {
    assert.equal(verifyShopifyIdToken(jwt.sign(full, env.shopifyApiSecret!, { algorithm: 'HS256' })).shop, SHOP);
  });

  // `sid` is deliberately NOT required (nothing consumes it, and `sub` is optional too): see lib/shopify-id-token.ts.
  for (const claim of ['exp', 'jti']) {
    it(`a correctly signed token with no "${claim}" is refused`, () => {
      assert.throws(() => verifyShopifyIdToken(without(claim)), (error: unknown) => error instanceof Error, `a token with no ${claim} was accepted`);
    });
  }
});
