// ─── REPRO RE-003: a Google hiccup is reported as "reconnect", a dropped connection as a 500, and no Google call has a timeout ──
//
// REGRESSION TEST (failed before the fix). Local fake `fetch` only; Google is never contacted.
//   (a) services/google-oauth.service.ts getValidGoogleAccessToken (lines ~426-437): `catch {}` around postToken() treats EVERY failure
//       (Google 5xx, a dropped connection, a malformed body) as "Google refused the refresh token". It writes lastError, flips BOTH
//       Search Console and Analytics to needs_attention and answers 401 GOOGLE_RECONNECT_REQUIRED, so a 30-second Google outage tells the
//       merchant to reconnect an integration whose refresh token is perfectly good. Only an `invalid_grant`-style refusal (HTTP 400/401
//       with an OAuth error body) should do that; anything else should be a 502 GOOGLE_UNAVAILABLE and change no state.
//   (b) services/search-console.service.ts callApi (line ~102) and services/analytics.service.ts callApi (line ~138): `await fetch(...)` is
//       not wrapped, so a network failure (DNS, reset, TLS) escapes as a TypeError -> 500 "Internal server error" instead of the 502
//       GOOGLE_UNAVAILABLE the same function returns for an HTTP 5xx.
//   (c) the same calls, and google-oauth.service.ts postToken (line ~143) and fetchAccountEmail (line ~165), pass no AbortSignal: a Google
//       endpoint that accepts the connection and never answers holds the merchant's request for as long as the runtime allows.
//       (Compare shopify-client.ts, pagespeed.service.ts, url-inspection.service.ts, indexnow.service.ts, which all set one.)

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { eq } from 'drizzle-orm';
import { call, insertReturning, makeTenant, startApp, stopApp, type Tenant } from './helpers/qa-inventory-core.js';

const { env } = await import('../config/env.js');
const { db } = await import('../db/client.js');
const { googleConnections, integrations } = await import('../db/schema.js');
const { encryptToken } = await import('../lib/crypto.js');

let mode: 'token503' | 'tokenNetwork' | 'apiNetwork' | 'ok' = 'ok';
const googleCalls: Array<{ url: string; hasSignal: boolean }> = [];

before(async () => {
  await startApp();
  const mutable = env as unknown as Record<string, unknown>;
  mutable.googleClientId = 'qa-client-id';
  mutable.googleClientSecret = 'qa-client-secret';
  const blocking = globalThis.fetch; // the harness's own fetch: loopback only, everything else refused
  globalThis.fetch = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
    if (!url.hostname.endsWith('googleapis.com')) return blocking(input, init);
    googleCalls.push({ url: url.href, hasSignal: Boolean(init?.signal) });
    const isToken = url.hostname === 'oauth2.googleapis.com';
    if (isToken && mode === 'token503') return new Response('unavailable', { status: 503 });
    if (isToken && mode === 'tokenNetwork') throw new TypeError('fetch failed');
    if (!isToken && mode === 'apiNetwork') throw new TypeError('fetch failed');
    if (isToken) return new Response(JSON.stringify({ access_token: 'new-access', expires_in: 3600 }), { status: 200 });
    return new Response(JSON.stringify({ rows: [] }), { status: 200 });
  }) as typeof fetch;
});
after(async () => { await stopApp(); });

async function tenantWithGoogle(expired: boolean): Promise<Tenant> {
  const tenant = await makeTenant('google');
  await insertReturning(googleConnections, {
    storeId: tenant.storeId, accessTokenEncrypted: encryptToken('old-access'), refreshTokenEncrypted: encryptToken('good-refresh'),
    accessTokenExpiresAt: new Date(expired ? 0 : Date.now() + 3_600_000), scope: 'webmasters.readonly', siteUrl: 'sc-domain:qa.example',
  });
  for (const provider of ['search-console', 'analytics']) {
    await insertReturning(integrations, { storeId: tenant.storeId, provider, status: 'connected' });
  }
  return tenant;
}

describe('RE-003 Google transient failures', () => {
  it('(a) a Google 5xx while renewing the access token is a 502 and leaves the connection healthy', async () => {
    const tenant = await tenantWithGoogle(true);
    mode = 'token503';
    const reply = await call('/api/google/performance', { token: tenant.token() });
    assert.equal(reply.status, 502, `got ${reply.status} ${reply.text}`);
    const [connection] = await db.select().from(googleConnections).where(eq(googleConnections.storeId, tenant.storeId));
    assert.equal(connection!.lastError, null, 'a transient outage was recorded as a dead grant');
    const rows = await db.select().from(integrations).where(eq(integrations.storeId, tenant.storeId));
    assert.deepEqual(rows.map((row) => row.status), ['connected', 'connected'], 'both Google integrations were flipped to needs_attention');
  });

  it('(a) a dropped connection while renewing the access token is not "reconnect required" either', async () => {
    const tenant = await tenantWithGoogle(true);
    mode = 'tokenNetwork';
    const reply = await call('/api/google/performance', { token: tenant.token() });
    assert.notEqual(reply.json?.code, 'GOOGLE_RECONNECT_REQUIRED', reply.text);
    assert.equal(reply.status, 502, reply.text);
  });

  it('(b) a dropped connection on a Search Console read is a 502 GOOGLE_UNAVAILABLE, not a 500', async () => {
    const tenant = await tenantWithGoogle(false);
    mode = 'apiNetwork';
    const reply = await call('/api/google/performance', { token: tenant.token() });
    assert.equal(reply.status, 502, `got ${reply.status} ${reply.text}`);
    assert.equal(reply.json?.code, 'GOOGLE_UNAVAILABLE');
  });

  it('(c) every outbound Google request carries an AbortSignal (a timeout)', async () => {
    googleCalls.length = 0;
    mode = 'ok';
    const expired = await tenantWithGoogle(true);
    await call('/api/google/performance', { token: expired.token() });
    assert.ok(googleCalls.length >= 2, 'expected a token refresh and a Search Console read');
    const unbounded = googleCalls.filter((entry) => !entry.hasSignal).map((entry) => entry.url);
    assert.deepEqual(unbounded, [], `Google requests with no timeout: ${unbounded.join(', ')}`);
  });
});
