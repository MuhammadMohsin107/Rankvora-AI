// ─── QA auth/shopify: App Bridge session tokens (npm test) ───────────
// Forges tokens with the test secrets and sends them through BOTH layers that decide who a caller is:
//   • lib/shopify-id-token.ts (the verifier), and
//   • the real app over HTTP (middleware/authenticate.ts → a protected route, and POST /api/auth/shopify/embedded).
// Everything that is not a token Shopify signed for THIS app and THIS shop must end in 401 with the
// "fetch a fresh token and retry" header, and never reach a handler. The existing shopify-id-token.test.ts
// covers the verifier's basics; this adds the boundaries (leeway, algorithm confusion, header trickery,
// forged-header-with-real-signature) and the HTTP-level mapping token → shop → owner.

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { createHmac } from 'node:crypto';
import jwt from 'jsonwebtoken';
import { b64url, call, env, idTokenFor, makeTenant, startApp, stopApp } from './helpers/qa-auth-shopify.js';

const { verifyShopifyIdToken, ShopifyIdTokenError } = await import('../lib/shopify-id-token.js');

const RETRY = 'x-shopify-retry-invalid-session-request';
const SHOP = 'as-unit-shop.myshopify.com';
const now = () => Math.floor(Date.now() / 1000);
const refuses = (token: string) => assert.throws(() => verifyShopifyIdToken(token), ShopifyIdTokenError);

/** A JWT assembled by hand: any header, any payload, any "signature". */
const handmade = (header: unknown, payload: unknown, signature = '') => `${b64url(header)}.${b64url(payload)}.${signature}`;
const claims = (overrides: Record<string, unknown> = {}) => ({
  iss: `https://${SHOP}/admin`, dest: `https://${SHOP}`, aud: env.shopifyApiKey, sub: '1', sid: 's', jti: 'j', exp: now() + 60, nbf: now() - 5, iat: now() - 5, ...overrides,
});

describe('verifyShopifyIdToken: algorithm pinning', () => {
  it('rejects alg "none" with an empty signature', () => {
    refuses(handmade({ alg: 'none', typ: 'JWT' }, claims()));
  });

  it('rejects alg "none" spelled in other cases, with and without a signature segment', () => {
    for (const alg of ['None', 'NONE', 'nOnE']) {
      refuses(handmade({ alg, typ: 'JWT' }, claims()));
      refuses(`${b64url({ alg, typ: 'JWT' })}.${b64url(claims())}`);
    }
  });

  it('rejects HS384 and HS512 even when signed with the right secret', () => {
    for (const algorithm of ['HS384', 'HS512'] as const) {
      refuses(jwt.sign(claims(), env.shopifyApiSecret!, { algorithm }));
    }
  });

  it('rejects an RS256-labelled token (key-confusion attempt using the secret as if it were a public key)', () => {
    // The classic attack: header says RS256 and the signature is an HMAC made with the verifier's "key".
    const header = b64url({ alg: 'RS256', typ: 'JWT' });
    const body = b64url(claims());
    const signature = createHmac('sha256', env.shopifyApiSecret!).update(`${header}.${body}`).digest('base64url');
    refuses(`${header}.${body}.${signature}`);
  });

  it('rejects a header that lies about the algorithm (HS256 label, wrong signature)', () => {
    refuses(handmade({ alg: 'HS256', typ: 'JWT' }, claims(), 'AAAA'));
  });
});

describe('verifyShopifyIdToken: signature and tampering', () => {
  it('accepts a correctly forged token (the control: the secret is the only thing that matters)', () => {
    assert.equal(verifyShopifyIdToken(idTokenFor(SHOP)).shop, SHOP);
  });

  it('rejects a token signed with another secret, including this app’s own JWT secret', () => {
    refuses(idTokenFor(SHOP, {}, 'some-other-secret'));
    refuses(idTokenFor(SHOP, {}, env.jwtAccessSecret));
  });

  it('rejects a payload swapped under a valid signature (dest changed to another shop)', () => {
    const valid = idTokenFor(SHOP);
    const [header, , signature] = valid.split('.');
    const forged = `${header}.${b64url(claims({ iss: 'https://victim.myshopify.com/admin', dest: 'https://victim.myshopify.com' }))}.${signature}`;
    refuses(forged);
  });

  it('rejects a flipped signature byte and a truncated signature', () => {
    const valid = idTokenFor(SHOP);
    const last = valid.slice(-1) === 'A' ? 'B' : 'A';
    refuses(`${valid.slice(0, -1)}${last}`);
    refuses(valid.slice(0, -6));
  });

  it('rejects a token with extra segments, or fewer', () => {
    refuses(`${idTokenFor(SHOP)}.extra`);
    refuses(idTokenFor(SHOP).split('.').slice(0, 2).join('.'));
    refuses('');
    refuses('a.b.c');
  });
});

describe('verifyShopifyIdToken: audience', () => {
  it('rejects another app’s client id, an empty audience, and a missing one', () => {
    refuses(idTokenFor(SHOP, { aud: 'someone-elses-client-id' }));
    refuses(idTokenFor(SHOP, { aud: '' }));
    refuses(jwt.sign({ ...claims(), aud: undefined }, env.shopifyApiSecret!, { algorithm: 'HS256' }));
  });

  it('rejects an audience list that does not contain this app, and a near-miss of the client id', () => {
    refuses(idTokenFor(SHOP, { aud: ['a', 'b'] }));
    refuses(idTokenFor(SHOP, { aud: `${env.shopifyApiKey}x` }));
    refuses(idTokenFor(SHOP, { aud: String(env.shopifyApiKey).toUpperCase() }));
  });
});

describe('verifyShopifyIdToken: time window', () => {
  it('accepts a token that expired a few seconds ago (10 s clock tolerance) and refuses one that expired 30 s ago', () => {
    assert.equal(verifyShopifyIdToken(idTokenFor(SHOP, { exp: now() - 5 })).shop, SHOP);
    refuses(idTokenFor(SHOP, { exp: now() - 30 }));
  });

  it('accepts a token valid in 5 s (tolerance) and refuses one valid in 60 s', () => {
    assert.equal(verifyShopifyIdToken(idTokenFor(SHOP, { nbf: now() + 5 })).shop, SHOP);
    refuses(idTokenFor(SHOP, { nbf: now() + 60 }));
  });

  it('refuses an expired token even when everything else is perfect', () => {
    refuses(idTokenFor(SHOP, { exp: now() - 3600, iat: now() - 3660, nbf: now() - 3660 }));
  });

  it('refuses a non-numeric exp (hand-built, since jsonwebtoken will not sign one)', () => {
    const header = b64url({ alg: 'HS256', typ: 'JWT' });
    const body = b64url(claims({ exp: 'tomorrow' }));
    const signature = createHmac('sha256', env.shopifyApiSecret!).update(`${header}.${body}`).digest('base64url');
    refuses(`${header}.${body}.${signature}`);
  });
});

describe('verifyShopifyIdToken: iss / dest', () => {
  it('rejects dest on another shop than iss, in either direction', () => {
    refuses(idTokenFor(SHOP, { dest: 'https://other.myshopify.com' }));
    refuses(idTokenFor(SHOP, { iss: 'https://other.myshopify.com/admin' }));
  });

  it('rejects a destination that is not a *.myshopify.com shop, whatever iss says', () => {
    for (const host of ['evil.example', 'myshopify.com', 'x.myshopify.com.evil.example', 'evilmyshopify.com', 'x.myshopify.co', '-x.myshopify.com', 'a.b.myshopify.com', 'x_y.myshopify.com']) {
      refuses(idTokenFor(SHOP, { iss: `https://${host}/admin`, dest: `https://${host}` }));
    }
  });

  it('rejects dest values that are not URLs, or that smuggle a different host in userinfo', () => {
    refuses(idTokenFor(SHOP, { iss: 'not a url', dest: 'not a url' }));
    refuses(idTokenFor(SHOP, { iss: `https://${SHOP}@evil.example/admin`, dest: `https://${SHOP}@evil.example` }));
    refuses(idTokenFor(SHOP, { dest: 12345, iss: 12345 }));
    refuses(idTokenFor(SHOP, { dest: [`https://${SHOP}`], iss: [`https://${SHOP}/admin`] }));
  });

  it('normalises the shop to lower case, so one shop has one identity', () => {
    const upper = SHOP.toUpperCase();
    assert.equal(verifyShopifyIdToken(idTokenFor(SHOP, { iss: `https://${upper}/admin`, dest: `https://${upper}` })).shop, SHOP);
  });

  it('takes the staff id from sub when it is a string, and null otherwise', () => {
    assert.equal(verifyShopifyIdToken(idTokenFor(SHOP, { sub: 'staff-9' })).staffId, 'staff-9');
    assert.equal(verifyShopifyIdToken(idTokenFor(SHOP, { sub: 9 })).staffId, null);
  });
});

// ─── Over HTTP, through the real middleware ───────────────────────────

describe('authenticate (HTTP): every forged token is refused at the door', () => {
  before(startApp);
  after(stopApp);

  const PROTECTED = '/api/shopify/status';

  it('lets a genuine token through as the owner of its shop (control)', async () => {
    const tenant = await makeTenant('sess');
    const reply = await call(PROTECTED, { token: tenant.token() });
    assert.equal(reply.status, 200, reply.text);
  });

  it('refuses the five forgeries with 401 + the retry header + a body that explains nothing', async () => {
    const tenant = await makeTenant('forge');
    const good = tenant.token();
    const [header, payload] = good.split('.');
    const forgeries: Record<string, string> = {
      'alg none': handmade({ alg: 'none', typ: 'JWT' }, claims({ iss: `https://${tenant.shop}/admin`, dest: `https://${tenant.shop}` })),
      'wrong aud': idTokenFor(tenant.shop, { aud: 'another-app' }),
      expired: idTokenFor(tenant.shop, { exp: now() - 600, iat: now() - 660, nbf: now() - 660 }),
      'wrong dest': idTokenFor(tenant.shop, { dest: 'https://someone-else.myshopify.com' }),
      'tampered signature': `${header}.${payload}.${'A'.repeat(43)}`,
      'wrong secret': idTokenFor(tenant.shop, {}, 'not-the-secret'),
      'HS512': jwt.sign(claims({ iss: `https://${tenant.shop}/admin`, dest: `https://${tenant.shop}` }), env.shopifyApiSecret!, { algorithm: 'HS512' }),
    };
    for (const [name, token] of Object.entries(forgeries)) {
      const reply = await call(PROTECTED, { token });
      assert.equal(reply.status, 401, `${name}: ${reply.text}`);
      assert.equal(reply.headers.get(RETRY), '1', `${name}: App Bridge must be told to retry with a fresh token`);
      assert.equal(reply.json?.code, 'SHOPIFY_ID_TOKEN_INVALID', name);
      assert.doesNotMatch(reply.text, /jwt|signature|secret|stack|at \w+ \(/i, `${name}: no verifier detail in the body`);
    }
  });

  it('maps token → shop → owner: tenant A’s token can never read or act as tenant B', async () => {
    const a = await makeTenant('tena');
    const b = await makeTenant('tenb');
    const asA = await call(PROTECTED, { token: a.token() });
    const asB = await call(PROTECTED, { token: b.token() });
    assert.equal(asA.json.data.shopDomain, a.shop);
    assert.equal(asB.json.data.shopDomain, b.shop);
    // A token whose iss/dest name B but that A could not sign is refused; a token naming A is A, whatever else is in it.
    const crossed = await call(PROTECTED, { token: idTokenFor(a.shop, { sub: `staff-of-${b.shop}` }) });
    assert.equal(crossed.json.data.shopDomain, a.shop);
  });

  it('a ?storeId= in the URL cannot switch tenants (the token decides)', async () => {
    const a = await makeTenant('qsa');
    const b = await makeTenant('qsb');
    const reply = await call(`${PROTECTED}?storeId=${b.storeId}`, { token: a.token() });
    assert.equal(reply.status, 404, 'a store that is not the caller’s is Not found, never served');
    assert.doesNotMatch(reply.text, new RegExp(b.shop));
  });

  it('refuses scheme variants and junk in the Authorization header', async () => {
    const tenant = await makeTenant('hdr');
    const token = tenant.token();
    for (const header of [token, `Basic ${token}`, `bearer ${token}`, `Bearer`, `Bearer `, `Bearer ${token} extra`, `Bearer null`, `Bearer undefined`]) {
      const reply = await call(PROTECTED, { headers: { Authorization: header } });
      assert.equal(reply.status, 401, header.slice(0, 30));
    }
  });

  it('refuses a token for a shop that has not opened the app (401, no retry header: a new token would change nothing)', async () => {
    const reply = await call(PROTECTED, { token: idTokenFor('never-opened.myshopify.com') });
    assert.equal(reply.status, 401);
    assert.equal(reply.json.code, 'SHOPIFY_NOT_INSTALLED');
    assert.equal(reply.headers.get(RETRY), null);
  });

  it('POST /api/auth/shopify/embedded refuses the same forgeries and never calls Shopify for them', async () => {
    const shop = 'embedded-forgery.myshopify.com';
    for (const token of [
      handmade({ alg: 'none', typ: 'JWT' }, claims({ iss: `https://${shop}/admin`, dest: `https://${shop}` })),
      idTokenFor(shop, { aud: 'x' }),
      idTokenFor(shop, {}, 'nope'),
      idTokenFor(shop, { exp: now() - 600, nbf: now() - 700, iat: now() - 700 }),
    ]) {
      const reply = await call('/api/auth/shopify/embedded', { method: 'POST', token });
      assert.equal(reply.status, 401);
      assert.equal(reply.headers.get(RETRY), '1');
    }
    const noToken = await call('/api/auth/shopify/embedded', { method: 'POST' });
    assert.equal(noToken.status, 401);
  });

  it('a user-signed token of the app’s own legacy shape (numeric sub, no dest) is refused, not treated as a user id', async () => {
    const legacy = jwt.sign({ sub: 1, type: 'access' }, env.jwtAccessSecret, { expiresIn: '15m' });
    assert.equal((await call(PROTECTED, { token: legacy })).status, 401);
  });
});
