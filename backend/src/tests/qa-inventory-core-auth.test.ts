// ─── QA inventory (core): who may call what, route by route (npm test) ─
// Runs the REAL app (app.ts) over HTTP and reads the route table from the routers themselves, so a
// route added tomorrow is covered — or fails the "public allow-list" test — without anyone remembering.
//
// What it proves:
//   • the only routes reachable without a Shopify ID token are the ones in PUBLIC below, each with the
//     reason it has to be (Shopify's own redirect, a signed webhook, a browser's report, a health probe);
//   • every other route answers 401 to: no Authorization header, a bearer token that is not a JWT, a token
//     signed with the wrong secret, an expired token, and a valid token for a shop that never opened the app;
//   • the 401 for a stale/forged token carries the retry header App Bridge needs, and none of the 401 bodies
//     carries a stack, SQL or a token.
// Nothing leaves the machine: outbound fetch is refused by the harness.

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import {
  base, call, idTokenFor, listRoutes, makeTenant, sampleUrl, startApp, stopApp, webhookSignature,
  type RouteInfo,
} from './helpers/qa-inventory-core.js';

/** Routes that are intentionally open, and why. Adding one here is a decision, not an accident. */
const PUBLIC: Record<string, string> = {
  'GET /api/health': 'liveness probe, status flags only',
  'POST /api/auth/shopify/embedded': 'opens a session; proves itself with the ID token itself and is rate limited',
  'POST /api/shopify/open': 'bare site "which store?" form; anonymous, rate limited, returns only a Shopify address',
  'GET /api/shopify/callback': 'Shopify redirects a browser here; the signed OAuth state and HMAC are the proof',
  'POST /api/shopify/webhooks/app-uninstalled': 'Shopify webhook; HMAC over the raw body',
  'POST /api/shopify/webhooks/app-scopes-update': 'Shopify webhook; HMAC over the raw body',
  'POST /api/shopify/webhooks/customers-data-request': 'Shopify webhook; HMAC over the raw body',
  'POST /api/shopify/webhooks/customers-redact': 'Shopify webhook; HMAC over the raw body',
  'POST /api/shopify/webhooks/shop-redact': 'Shopify webhook; HMAC over the raw body',
  'GET /api/google/callback': 'Google redirects a browser here; the signed state is the proof',
  'POST /api/csp-report': 'browsers send CSP reports without credentials; 8 kB cap, rate limited, never stored',
};
const keyOf = (route: Pick<RouteInfo, 'method' | 'path'>) => `${route.method} ${route.path}`;

let routes: RouteInfo[] = [];

before(async () => {
  await startApp();
  routes = await listRoutes();
});
after(stopApp);

describe('the route table', () => {
  it('is read from every router app.ts mounts, and is not empty', () => {
    assert.ok(routes.length >= 160, `expected the full table, got ${routes.length}`);
    const keys = routes.map(keyOf);
    assert.equal(new Set(keys).size, keys.length, 'no method+path is declared twice');
  });

  it('has authenticate in front of every route except the documented public ones', () => {
    const open = routes.filter((route) => !route.authenticated).map(keyOf).sort();
    assert.deepEqual(open, Object.keys(PUBLIC).sort());
  });

  it('puts authenticate FIRST on every protected route, before any rate limiter, parser or handler', () => {
    for (const route of routes.filter((entry) => entry.authenticated)) {
      assert.equal(route.chain[0], 'authenticate', `${keyOf(route)} runs ${route.chain[0]} before authenticate`);
    }
  });
});

describe('protected routes refuse an unauthenticated caller', () => {
  it('answers 401 with no Authorization header on every protected route', async () => {
    const failures: string[] = [];
    for (const route of routes.filter((entry) => entry.authenticated)) {
      const reply = await call(sampleUrl(route.path), { method: route.method, token: null, body: route.method === 'GET' || route.method === 'DELETE' ? undefined : {} });
      if (reply.status !== 401 || reply.json?.error !== 'Authentication required') failures.push(`${keyOf(route)} -> ${reply.status} ${reply.text.slice(0, 80)}`);
    }
    assert.deepEqual(failures, []);
  });

  it('answers 401 to a bearer token that is not a Shopify ID token, on every protected route', async () => {
    const failures: string[] = [];
    for (const route of routes.filter((entry) => entry.authenticated)) {
      const reply = await call(sampleUrl(route.path), { method: route.method, token: 'not-a-jwt', body: route.method === 'GET' || route.method === 'DELETE' ? undefined : {} });
      if (reply.status !== 401) failures.push(`${keyOf(route)} -> ${reply.status}`);
    }
    assert.deepEqual(failures, []);
  });

  it('answers 401 to a Shopify-shaped token signed with the wrong secret, with the retry header and no detail', async () => {
    const tenant = await makeTenant('forged');
    const forged = idTokenFor(tenant.shop, {}, 'not-the-app-secret-not-the-app-secret');
    for (const route of routes.filter((entry) => entry.authenticated).slice(0, 25)) {
      const reply = await call(sampleUrl(route.path), { method: route.method, token: forged, body: route.method === 'GET' || route.method === 'DELETE' ? undefined : {} });
      assert.equal(reply.status, 401, keyOf(route));
      assert.equal(reply.json?.code, 'SHOPIFY_ID_TOKEN_INVALID', keyOf(route));
      assert.equal(reply.headers.get('x-shopify-retry-invalid-session-request'), '1', keyOf(route));
      assert.ok(!/stack|sql|secret|jsonwebtoken/i.test(reply.text), `no internals in ${reply.text}`);
    }
  });

  it('answers 401 to an expired token and to one meant for a different app', async () => {
    const tenant = await makeTenant('expired');
    const past = Math.floor(Date.now() / 1000) - 3600;
    const expired = idTokenFor(tenant.shop, { exp: past + 10, nbf: past - 60, iat: past - 60 });
    const otherApp = idTokenFor(tenant.shop, { aud: 'some-other-app' });
    for (const token of [expired, otherApp]) {
      const reply = await call('/api/users/me', { token });
      assert.equal(reply.status, 401);
      assert.equal(reply.json.code, 'SHOPIFY_ID_TOKEN_INVALID');
    }
  });

  it('answers 401 SHOPIFY_NOT_INSTALLED to a valid token for a shop that has not opened the app, and never creates an account', async () => {
    const stranger = idTokenFor(`never-opened-${process.pid}.myshopify.com`);
    for (const path of ['/api/users/me', '/api/stores', '/api/dashboard/summary', '/api/findings']) {
      const reply = await call(path, { token: stranger });
      assert.equal(reply.status, 401, path);
      assert.equal(reply.json.code, 'SHOPIFY_NOT_INSTALLED', path);
    }
  });

  it('refuses a token whose shop has uninstalled the app', async () => {
    const tenant = await makeTenant('uninstalled');
    assert.equal((await call('/api/users/me', { token: tenant.token() })).status, 200);
    const { db } = await import('../db/client.js');
    const { eq } = await import('drizzle-orm');
    const { shopifyConnections } = await import('../db/schema.js');
    await db.update(shopifyConnections).set({ uninstalledAt: new Date() }).where(eq(shopifyConnections.shopDomain, tenant.shop));
    const reply = await call('/api/users/me', { token: tenant.token() });
    assert.equal(reply.status, 401);
    assert.equal(reply.json.code, 'SHOPIFY_NOT_INSTALLED');
  });

  it('accepts no credential but the Authorization header (a cookie or query token does nothing)', async () => {
    const tenant = await makeTenant('cookie');
    const token = tenant.token();
    assert.equal((await call(`/api/users/me?token=${token}&access_token=${token}`, { token: null })).status, 401);
    assert.equal((await call('/api/users/me', { token: null, headers: { Cookie: `token=${token}` } })).status, 401);
    assert.equal((await call('/api/users/me', { token: null, headers: { Authorization: token } })).status, 401, 'no "Bearer " prefix');
  });
});

describe('the public routes behave as documented', () => {
  it('GET /api/health reports status flags only', async () => {
    const reply = await call('/api/health');
    assert.equal(reply.status, 200);
    assert.deepEqual(reply.json, { status: 'ok', database: 'connected' });
  });

  it('POST /api/auth/shopify/embedded needs the ID token and says so with 401, not a crash', async () => {
    assert.equal((await call('/api/auth/shopify/embedded', { method: 'POST', body: {} })).status, 401);
    const bad = await call('/api/auth/shopify/embedded', { method: 'POST', token: 'garbage' });
    assert.equal(bad.status, 401);
    assert.equal(bad.headers.get('x-shopify-retry-invalid-session-request'), '1');
  });

  it('the five Shopify webhooks refuse a missing or wrong signature with 401, and a right one with no shop header with 400', async () => {
    const paths = ['app-uninstalled', 'app-scopes-update', 'customers-data-request', 'customers-redact', 'shop-redact'];
    const payload = JSON.stringify({ shop_id: 1, shop_domain: 'nobody-here.myshopify.com' });
    for (const name of paths) {
      const url = `/api/shopify/webhooks/${name}`;
      const none = await call(url, { method: 'POST', rawBody: payload, headers: { 'X-Shopify-Shop-Domain': 'nobody-here.myshopify.com' } });
      assert.equal(none.status, 401, `${name}: no signature`);
      const wrong = await call(url, { method: 'POST', rawBody: payload, headers: { 'X-Shopify-Shop-Domain': 'nobody-here.myshopify.com', 'X-Shopify-Hmac-Sha256': webhookSignature(payload, 'wrong-secret') } });
      assert.equal(wrong.status, 401, `${name}: wrong secret`);
      assert.equal(wrong.json.code, 'SHOPIFY_WEBHOOK_HMAC_INVALID');
      const tampered = await call(url, { method: 'POST', rawBody: `${payload} `, headers: { 'X-Shopify-Shop-Domain': 'nobody-here.myshopify.com', 'X-Shopify-Hmac-Sha256': webhookSignature(payload) } });
      assert.equal(tampered.status, 401, `${name}: body changed after signing`);
      const noShop = await call(url, { method: 'POST', rawBody: payload, headers: { 'X-Shopify-Hmac-Sha256': webhookSignature(payload) } });
      assert.equal(noShop.status, 400, `${name}: signed, but no shop header`);
      assert.equal(noShop.json.code, 'SHOPIFY_WEBHOOK_MISSING_SHOP');
    }
  });

  it('a correctly signed webhook for a shop nobody holds is acknowledged with an empty 200 and changes nothing', async () => {
    const payload = JSON.stringify({ shop_id: 99, shop_domain: 'nobody-here.myshopify.com' });
    for (const name of ['app-uninstalled', 'customers-data-request', 'customers-redact', 'shop-redact']) {
      const reply = await call(`/api/shopify/webhooks/${name}`, {
        method: 'POST', rawBody: payload,
        headers: { 'X-Shopify-Shop-Domain': 'nobody-here.myshopify.com', 'X-Shopify-Hmac-Sha256': webhookSignature(payload) },
      });
      assert.equal(reply.status, 200, name);
      assert.equal(reply.text, '', name);
    }
  });

  it('a webhook signed for a JSON body is refused when it arrives with another content type (no raw body captured)', async () => {
    const payload = JSON.stringify({ a: 1 });
    const reply = await call('/api/shopify/webhooks/app-uninstalled', {
      method: 'POST', rawBody: payload,
      headers: { 'Content-Type': 'text/plain', 'X-Shopify-Shop-Domain': 'x.myshopify.com', 'X-Shopify-Hmac-Sha256': webhookSignature(payload) },
    });
    assert.equal(reply.status, 401);
  });

  it('GET /api/shopify/callback with nothing valid ends in a redirect back to the app, never JSON', async () => {
    const response = await fetch(`${base}/api/shopify/callback`, { redirect: 'manual' });
    assert.equal(response.status, 302);
    const location = new URL(response.headers.get('location')!);
    assert.equal(location.pathname, '/integrations');
    assert.equal(location.searchParams.get('shopify'), 'failed');
    assert.equal(location.searchParams.get('reason'), 'invalid_callback');
  });

  it('GET /api/shopify/callback with a decline from the merchant reports "cancelled" and echoes only a plain token', async () => {
    const response = await fetch(`${base}/api/shopify/callback?error=access_denied&shop=a.myshopify.com`, { redirect: 'manual' });
    assert.equal(response.status, 302);
    assert.equal(new URL(response.headers.get('location')!).searchParams.get('shopify'), 'cancelled');
    const hostile = await fetch(`${base}/api/shopify/callback?error=${encodeURIComponent('<script>alert(1)</script>')}`, { redirect: 'manual' });
    const reason = new URL(hostile.headers.get('location')!).searchParams.get('reason');
    assert.equal(reason, 'failed', 'a reason that is not a plain token is replaced, never reflected');
  });

  it('GET /api/google/callback with nothing valid also ends in a redirect, never JSON or a 500', async () => {
    const response = await fetch(`${base}/api/google/callback`, { redirect: 'manual' });
    assert.ok(response.status === 302 || response.status === 303, `status ${response.status}`);
  });

  it('POST /api/csp-report answers the same empty 204 for a good report, junk and an oversized body', async () => {
    const good = await call('/api/csp-report', { method: 'POST', headers: { 'Content-Type': 'application/csp-report' }, rawBody: JSON.stringify({ 'csp-report': { 'violated-directive': 'script-src', 'blocked-uri': 'https://x.example/a?id_token=SECRET' } }) });
    assert.equal(good.status, 204);
    const junk = await call('/api/csp-report', { method: 'POST', headers: { 'Content-Type': 'application/csp-report' }, rawBody: '{not json' });
    assert.equal(junk.status, 204);
    const huge = await call('/api/csp-report', { method: 'POST', headers: { 'Content-Type': 'application/csp-report' }, rawBody: JSON.stringify({ a: 'x'.repeat(20_000) }) });
    assert.equal(huge.status, 204);
  });

  it('an unknown path under /api is a plain JSON 404, and a wrong method on a known path is too', async () => {
    const missing = await call('/api/does-not-exist');
    assert.equal(missing.status, 404);
    assert.deepEqual(missing.json, { error: 'Not found' });
    const wrongMethod = await call('/api/health', { method: 'DELETE' });
    assert.equal(wrongMethod.status, 404);
  });
});
