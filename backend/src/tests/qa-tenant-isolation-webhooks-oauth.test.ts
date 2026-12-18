// ─── QA tenant isolation: webhooks and OAuth callbacks resolve their tenant only from what is signed (npm test) ─
// Two synthetic shops, A and B, on the in-memory database, through the REAL app.
//
// Webhooks (/api/shopify/webhooks/*): the tenant is the `X-Shopify-Shop-Domain` header, so everything rests on the HMAC over
// the body. Proves: no / wrong / other-secret / other-body signatures are 401 and change nothing; a correctly signed webhook for
// B changes B's rows only and A's snapshot is identical afterwards; a header naming no shop (or something shaped like SQL, or in
// another case) changes nothing; GDPR shop/redact for one shop never erases the other, nor an installed shop.
//
// OAuth callbacks (/api/shopify/callback): the tenant is the signed `state`. Proves: a bad HMAC, a state signed with another secret
// or of another kind, a state for another shop, and a state that pairs one account with ANOTHER account's store are all refused
// before any token is requested, and nothing changes.
// Outbound network is refused by the harness.

import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import jwt from 'jsonwebtoken';
import {
  call, db, env, insertReturning, makeTenant, outboundCalls, postWebhook, schema, seedAuditWithFinding, snapshot, startApp, stopApp, webhookSignature,
} from './helpers/qa-tenant-isolation.js';

const { eq } = await import('drizzle-orm');
const t = schema;

let a: Awaited<ReturnType<typeof makeTenant>>;
let b: Awaited<ReturnType<typeof makeTenant>>;

before(async () => {
  await startApp();
  a = await makeTenant('hooka');
  b = await makeTenant('hookb');
  for (const tenant of [a, b]) {
    await seedAuditWithFinding(tenant.storeId, `finding of ${tenant.label}`);
    await insertReturning(t.integrations, { storeId: tenant.storeId, provider: 'shopify', status: 'connected', accountDetail: tenant.shop });
    await insertReturning(t.integrations, { storeId: tenant.storeId, provider: 'klaviyo', status: 'connected', accountDetail: `klaviyo of ${tenant.label}` });
  }
});
after(stopApp);

/** A snapshot without the webhook delivery stamp, which a shop/redact for an INSTALLED shop legitimately sets. */
const unstamped = (snap: Record<string, unknown[]>) => ({ ...snap, shopifyConnections: (snap.shopifyConnections as Array<Record<string, unknown>>).map(({ lastWebhookAt: _stamp, ...rest }) => rest) });

const TOPICS = ['app-uninstalled', 'app-scopes-update', 'customers-data-request', 'customers-redact', 'shop-redact'];

describe('webhooks: nothing is done without a valid signature', () => {
  it('no signature, a wrong signature, another secret\'s signature and a signature over another body are 401 on every topic, and change nothing', async () => {
    const beforeA = await snapshot(a.storeId, a.userId);
    const beforeB = await snapshot(b.storeId, b.userId);
    const payload = { current: ['read_products'], shop_id: 1, shop_domain: b.shop };
    const body = JSON.stringify(payload);
    for (const topic of TOPICS) {
      const attempts: Array<[string, Awaited<ReturnType<typeof postWebhook>>]> = [
        ['no signature', await postWebhook(topic, b.shop, payload, { signature: null })],
        ['wrong signature', await postWebhook(topic, b.shop, payload, { signature: 'AAAA' })],
        ['empty signature', await postWebhook(topic, b.shop, payload, { signature: '' })],
        ['other secret', await postWebhook(topic, b.shop, payload, { signature: webhookSignature(body, 'not-the-app-secret') })],
        ['other body', await postWebhook(topic, b.shop, payload, { signature: webhookSignature(JSON.stringify({ ...payload, extra: 1 })) })],
        ['hex instead of base64', await postWebhook(topic, b.shop, payload, { signature: createHmac('sha256', env.shopifyApiSecret!).update(body).digest('hex') })],
      ];
      for (const [name, reply] of attempts) assert.equal(reply.status, 401, `${topic}: ${name} -> ${reply.status}`);
    }
    assert.deepEqual(await snapshot(a.storeId, a.userId), beforeA);
    assert.deepEqual(await snapshot(b.storeId, b.userId), beforeB);
  });

  it('a signed webhook with no shop header is 400 and changes nothing; the header cannot be a way to name two shops', async () => {
    const reply = await postWebhook('app-uninstalled', null, {});
    assert.equal(reply.status, 400);
    const beforeA = await snapshot(a.storeId, a.userId);
    const body = JSON.stringify({});
    const response = await call('/api/shopify/webhooks/app-uninstalled', {
      method: 'POST', rawBody: body, headers: { 'X-Shopify-Shop-Domain': `${a.shop}, ${b.shop}`, 'X-Shopify-Hmac-Sha256': webhookSignature(body) },
    });
    assert.ok(response.status === 200 || response.status === 400);
    assert.deepEqual(await snapshot(a.storeId, a.userId), beforeA, 'a list in the header must not match shop A');
    const [connectionB] = await db.select().from(t.shopifyConnections).where(eq(t.shopifyConnections.storeId, b.storeId));
    assert.equal(connectionB!.uninstalledAt, null);
  });

  it('a signed webhook whose header names no shop, a SQL-shaped value or another case changes no one\'s rows', async () => {
    const beforeA = await snapshot(a.storeId, a.userId);
    const beforeB = await snapshot(b.storeId, b.userId);
    const payload = { current: ['read_products'] };
    const signed = JSON.stringify(payload);
    for (const header of ['nobody-here.myshopify.com', `x' OR '1'='1`, `${b.shop}' --`, '%', '*', '', `${a.shop.toUpperCase()}`, `${a.shop}/`]) {
      for (const topic of ['app-uninstalled', 'app-scopes-update', 'customers-data-request', 'customers-redact']) {
        // A scopes delivery with no trigger time is not acted on at all (webhook-scopes-update-freshness.test.ts), which
        // would stop it reaching the shop lookup this test is about; Shopify always sends one, so this one does too.
        const reply = topic === 'app-scopes-update'
          ? await call('/api/shopify/webhooks/app-scopes-update', {
            method: 'POST', rawBody: signed,
            headers: { 'X-Shopify-Shop-Domain': header, 'X-Shopify-Hmac-Sha256': webhookSignature(signed), 'X-Shopify-Triggered-At': new Date().toISOString() },
          })
          : await postWebhook(topic, header, payload);
        assert.ok(reply.status === 200 || reply.status === 400, `${topic} "${header}" -> ${reply.status}`);
      }
    }
    assert.deepEqual(await snapshot(a.storeId, a.userId), beforeA, 'A changed');
    assert.deepEqual(await snapshot(b.storeId, b.userId), beforeB, 'B changed');
  });
});

describe('webhooks: a correctly signed one for B touches B and only B', () => {
  it('app/scopes_update rewrites B\'s granted scopes only', async () => {
    const beforeA = await snapshot(a.storeId, a.userId);
    // Shopify stamps a delivery with when it was triggered, and one without is not acted on (see
    // webhook-scopes-update-freshness.test.ts), so this one carries a fresh stamp. postWebhook takes no headers.
    const body = JSON.stringify({ current: ['read_products', 'write_products'] });
    const reply = await call('/api/shopify/webhooks/app-scopes-update', {
      method: 'POST', rawBody: body,
      headers: { 'X-Shopify-Shop-Domain': b.shop, 'X-Shopify-Hmac-Sha256': webhookSignature(body), 'X-Shopify-Triggered-At': new Date().toISOString() },
    });
    assert.equal(reply.status, 200);
    const [connectionB] = await db.select().from(t.shopifyConnections).where(eq(t.shopifyConnections.storeId, b.storeId));
    assert.equal(connectionB!.scope, 'read_products,write_products');
    assert.deepEqual(await snapshot(a.storeId, a.userId), beforeA);
  });

  it('customers/data_request and customers/redact only stamp B\'s connection', async () => {
    const beforeA = await snapshot(a.storeId, a.userId);
    assert.equal((await postWebhook('customers-data-request', b.shop, { customer: { id: 1 } })).status, 200);
    assert.equal((await postWebhook('customers-redact', b.shop, { customer: { id: 1 } })).status, 200);
    const [connectionB] = await db.select().from(t.shopifyConnections).where(eq(t.shopifyConnections.storeId, b.storeId));
    assert.ok(connectionB!.lastWebhookAt, 'B\'s webhook stamp should be set');
    assert.deepEqual(await snapshot(a.storeId, a.userId), beforeA);
  });

  it('shop/redact while B is still installed erases nothing (the shop came back)', async () => {
    const beforeA = await snapshot(a.storeId, a.userId);
    const reply = await postWebhook('shop-redact', b.shop, { shop_id: 1, shop_domain: b.shop });
    assert.equal(reply.status, 200);
    assert.equal((await db.select().from(t.stores).where(eq(t.stores.id, b.storeId))).length, 1);
    assert.equal((await db.select().from(t.users).where(eq(t.users.id, b.userId))).length, 1);
    assert.deepEqual(await snapshot(a.storeId, a.userId), beforeA);
  });

  it('app/uninstalled for B marks B\'s connection and integration, alerts B, and A is byte-for-byte unchanged and still signed in', async () => {
    const beforeA = await snapshot(a.storeId, a.userId);
    assert.equal((await call('/api/users/me', { token: b.token() })).status, 200);
    const reply = await postWebhook('app-uninstalled', b.shop, { id: 1, myshopify_domain: b.shop });
    assert.equal(reply.status, 200);

    const [connectionB] = await db.select().from(t.shopifyConnections).where(eq(t.shopifyConnections.storeId, b.storeId));
    assert.ok(connectionB!.uninstalledAt, 'B\'s connection should be marked uninstalled');
    const integrationsB = await db.select().from(t.integrations).where(eq(t.integrations.storeId, b.storeId));
    assert.equal(integrationsB.find((row) => row.provider === 'shopify')!.status, 'not_connected');
    assert.equal(integrationsB.find((row) => row.provider === 'klaviyo')!.status, 'connected', 'only the Shopify row, not B\'s other integrations');
    const notesB = await db.select().from(t.notifications).where(eq(t.notifications.storeId, b.storeId));
    assert.ok(notesB.some((note) => note.title === 'Shopify app uninstalled'));

    assert.deepEqual(await snapshot(a.storeId, a.userId), beforeA, 'the uninstall of B changed something of A\'s');
    assert.equal((await call('/api/users/me', { token: a.token() })).status, 200);
    assert.equal((await call('/api/users/me', { token: b.token() })).status, 401, 'B\'s token must stop working once uninstalled');
    assert.deepEqual((await db.select().from(t.notifications).where(eq(t.notifications.storeId, a.storeId))).filter((n) => n.title === 'Shopify app uninstalled'), []);
  });

  it('a replayed or duplicate uninstall for B is harmless and still leaves A alone', async () => {
    const beforeA = await snapshot(a.storeId, a.userId);
    assert.equal((await postWebhook('app-uninstalled', b.shop, { id: 1 })).status, 200);
    assert.deepEqual(await snapshot(a.storeId, a.userId), beforeA);
  });
});

describe('webhooks: shop/redact erases the redacted shop\'s account and nobody else\'s', () => {
  it('after B uninstalled, shop/redact for A (still installed) erases nothing; for B it deletes B\'s account, store and rows, never A\'s', async () => {
    const beforeA = await snapshot(a.storeId, a.userId);

    // Header names A but the signed body names B: refused outright (AS-002), so nothing is erased or even stamped.
    assert.equal((await postWebhook('shop-redact', a.shop, { shop_id: 999, shop_domain: b.shop })).status, 401);
    assert.deepEqual(unstamped(await snapshot(a.storeId, a.userId)), unstamped(beforeA));
    assert.equal((await db.select().from(t.users).where(eq(t.users.id, b.userId))).length, 1, 'B must survive a redact that names A');

    // Header names B (uninstalled): B's account goes with everything under it.
    assert.equal((await postWebhook('shop-redact', b.shop, { shop_id: 1, shop_domain: b.shop })).status, 200);
    assert.equal((await db.select().from(t.users).where(eq(t.users.id, b.userId))).length, 0, 'B\'s account should be erased');
    assert.equal((await db.select().from(t.stores).where(eq(t.stores.id, b.storeId))).length, 0);
    assert.equal((await db.select().from(t.audits).where(eq(t.audits.storeId, b.storeId))).length, 0);
    assert.equal((await db.select().from(t.integrations).where(eq(t.integrations.storeId, b.storeId))).length, 0);
    assert.deepEqual(unstamped(await snapshot(a.storeId, a.userId)), unstamped(beforeA), 'A lost or changed something when B was redacted');
  });

  it('shop/redact for a shop nobody holds is a no-op (200), and a malformed shop name never reaches a query', async () => {
    const beforeA = await snapshot(a.storeId, a.userId);
    for (const header of ['ghost-shop.myshopify.com', `%.myshopify.com`, `a'b.myshopify.com`, 'example.com', '../../etc/passwd']) {
      const reply = await postWebhook('shop-redact', header, { shop_id: 5 });
      assert.equal(reply.status, 200, header);
    }
    assert.deepEqual(await snapshot(a.storeId, a.userId), beforeA);
  });
});

// ─── OAuth callback ──────────────────────────────────────────────────

function signedCallback(query: Record<string, string>): string {
  const message = Object.keys(query).sort().map((key) => `${key}=${query[key]}`).join('&');
  const hmac = createHmac('sha256', env.shopifyApiSecret!).update(message).digest('hex');
  return new URLSearchParams({ ...query, hmac }).toString();
}

const state = (claims: Record<string, unknown>, secret = env.jwtAccessSecret, options: jwt.SignOptions = { expiresIn: '10m' }) =>
  jwt.sign({ type: 'shopify_state', ...claims }, secret, options);

describe('the Shopify OAuth callback trusts only a signed state, and re-checks who owns the store it names', () => {
  let c: Awaited<ReturnType<typeof makeTenant>>;
  let d: Awaited<ReturnType<typeof makeTenant>>;
  const reasonOf = (location: string | null) => new URL(location ?? 'http://none/').searchParams.get('reason');

  before(async () => {
    c = await makeTenant('oauthc');
    d = await makeTenant('oauthd');
    // Their live connection would be a different 409; the callback must refuse BEFORE that, so give the target stores none.
    await db.delete(t.shopifyConnections).where(eq(t.shopifyConnections.storeId, d.storeId));
  });

  const callback = (query: Record<string, string>) => call(`/api/shopify/callback?${signedCallback(query)}`, { redirect: 'manual' });
  const base = () => ({ shop: 'oauth-target.myshopify.com', code: 'c0de', timestamp: String(Math.floor(Date.now() / 1000)) });

  it('refuses every forged or mismatched state before asking Shopify for a token, and changes nothing', async () => {
    const snapC = await snapshot(c.storeId, c.userId);
    const snapD = await snapshot(d.storeId, d.userId);
    const calls = outboundCalls.length;
    const now = Math.floor(Date.now() / 1000);
    const cases: Array<[string, Record<string, string>, string]> = [
      ['a state signed with another secret', { ...base(), state: state({ sub: c.userId, storeId: c.storeId, shop: base().shop }, 'attacker-secret') }, 'SHOPIFY_STATE_INVALID'],
      ['an expired state', { ...base(), state: state({ sub: c.userId, storeId: c.storeId, shop: base().shop, iat: now - 7200, exp: now - 3600 }, env.jwtAccessSecret, {}) }, 'SHOPIFY_STATE_INVALID'],
      ['a state of another kind (a Google one)', { ...base(), state: jwt.sign({ sub: c.userId, storeId: c.storeId, type: 'google_state' }, env.jwtAccessSecret, { expiresIn: '10m' }) }, 'SHOPIFY_STATE_INVALID'],
      ['a state with alg none', { ...base(), state: `${Buffer.from('{"alg":"none","typ":"JWT"}').toString('base64url')}.${Buffer.from(JSON.stringify({ sub: c.userId, storeId: d.storeId, shop: base().shop, type: 'shopify_state' })).toString('base64url')}.` }, 'SHOPIFY_STATE_INVALID'],
      ['a state minted for a different shop', { ...base(), state: state({ sub: c.userId, storeId: c.storeId, shop: 'another-shop.myshopify.com' }) }, 'SHOPIFY_STATE_MISMATCH'],
      ['a state pairing account C with account D\'s store', { ...base(), state: state({ sub: c.userId, storeId: d.storeId, shop: base().shop }) }, 'STORE_NOT_FOUND'],
      ['a state naming a store that does not exist', { ...base(), state: state({ sub: c.userId, storeId: 999999, shop: base().shop }) }, 'STORE_NOT_FOUND'],
      ['a state for a user that does not exist', { ...base(), state: state({ sub: 999999, shop: base().shop }) }, 'STORE_NOT_FOUND'],
    ];
    for (const [name, query, reason] of cases) {
      const reply = await callback(query);
      assert.equal(reply.status, 302, name);
      assert.equal(reasonOf(reply.headers.get('location')), reason, name);
      assert.ok(new URL(reply.headers.get('location')!).searchParams.get('shopify') === 'failed', name);
    }
    assert.equal(outboundCalls.length, calls, 'a refused callback must not call Shopify');
    assert.deepEqual(await snapshot(c.storeId, c.userId), snapC);
    assert.deepEqual(await snapshot(d.storeId, d.userId), snapD);
    assert.equal((await db.select().from(t.shopifyConnections).where(eq(t.shopifyConnections.shopDomain, base().shop))).length, 0, 'no connection may be created by a refused callback');
  });

  it('a bad or missing HMAC, or a doctored query, is refused (the state is never trusted on its own)', async () => {
    const good = { ...base(), state: state({ sub: c.userId, storeId: c.storeId, shop: base().shop }) };
    const signed = signedCallback(good);
    const tampered = signed.replace('shop=oauth-target.myshopify.com', `shop=${a.shop}`);
    for (const query of [tampered, signed.replace(/hmac=[0-9a-f]+/, 'hmac=deadbeef'), new URLSearchParams(good).toString(), `${signed}&extra=1`]) {
      const reply = await call(`/api/shopify/callback?${query}`, { redirect: 'manual' });
      assert.equal(reply.status, 302);
      assert.equal(new URL(reply.headers.get('location')!).searchParams.get('shopify'), 'failed');
    }
    assert.equal((await db.select().from(t.shopifyConnections).where(eq(t.shopifyConnections.shopDomain, base().shop))).length, 0);
  });

  it('GET /api/shopify/install signs the CALLER\'S account and store into the state, whatever else is asked', async () => {
    // The shop must be the caller's own (AS-001), so c's own shop is named.
    const reply = await call(`/api/shopify/install?shop=${c.shop}`, { token: c.token() });
    assert.equal(reply.status, 200);
    const url = new URL(reply.json.data.url);
    const claims = jwt.verify(url.searchParams.get('state')!, env.jwtAccessSecret) as unknown as { sub: number; storeId: number; shop: string };
    assert.equal(claims.sub, c.userId);
    assert.equal(claims.storeId, c.storeId);
    // Asking for another account's store is a 404 at install time, and no URL is issued.
    const other = await call(`/api/shopify/install?shop=${c.shop}&storeId=${d.storeId}`, { token: c.token() });
    assert.notEqual(other.status, 200);
    assert.equal(other.json?.data?.url, undefined);
  });
});
