// ─── REPRO TI-005: the Google OAuth callback files tokens under the state's storeId without re-checking who owns it (npm test: FAILS today) ─
// The Shopify callback re-resolves the state's store through the tenancy seam ("getCurrentStoreId ... also re-verifies the signed id rather than
// trusting it", services/shopify-oauth.service.ts). services/google-oauth.service.ts handleGoogleCallback does not: it writes the Google
// connection to `payload.storeId` exactly as the signed state says. The state is HMAC-signed by this server, which only mints one for a store the
// caller owns, so this is not exploitable on its own — it is a missing second lock: any state that pairs one account with another account's store
// (a minting bug, a store that changed hands, a replayed state after a transfer) silently connects Google to the wrong store.
//
// Fake Google client id/secret and a stubbed fetch for Google's two endpoints: nothing leaves this machine.
// Expected (and asserted): the callback refuses a state whose store the state's user does not own, and writes nothing.

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import jwt from 'jsonwebtoken';
import { db, env, makeTenant, schema, snapshot, startApp, stopApp } from './helpers/qa-tenant-isolation.js';

const { eq } = await import('drizzle-orm');
const { finishGoogleConnection, handleGoogleCallback } = await import('../services/google-oauth.service.js');

let a: Awaited<ReturnType<typeof makeTenant>>;
let b: Awaited<ReturnType<typeof makeTenant>>;
const stubbedFetch = globalThis.fetch;

before(async () => {
  await startApp();
  a = await makeTenant('gcba');
  b = await makeTenant('gcbb');
  (env as Record<string, unknown>).googleClientId = 'qa-fake-google-client';
  (env as Record<string, unknown>).googleClientSecret = 'qa-fake-google-secret';
  const blocking = globalThis.fetch;
  globalThis.fetch = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = String(typeof input === 'string' || input instanceof URL ? input : input.url);
    if (url.startsWith('https://oauth2.googleapis.com/')) {
      return new Response(JSON.stringify({ access_token: 'qa-fake-access', refresh_token: 'qa-fake-refresh', expires_in: 3600, scope: 'https://www.googleapis.com/auth/webmasters.readonly' }), { status: 200 });
    }
    if (url.startsWith('https://www.googleapis.com/oauth2/')) return new Response(JSON.stringify({ email: 'qa-google-user@qa.example' }), { status: 200 });
    return blocking(input, init);
  }) as typeof fetch;
});
after(async () => {
  globalThis.fetch = stubbedFetch;
  await stopApp();
});

describe('TI-005: a Google callback whose state pairs account B with account A\'s store', () => {
  it('is refused, and A\'s store gets no Google connection', async () => {
    const forged = jwt.sign({ sub: b.userId, storeId: a.storeId, type: 'google_state' }, env.jwtAccessSecret, { expiresIn: '10m' });
    const before = await snapshot(a.storeId, a.userId);
    await assert.rejects(handleGoogleCallback({ code: 'qa-code', state: forged }), (error: unknown) => (error as { statusCode?: number }).statusCode === 404);
    assert.deepEqual(await snapshot(a.storeId, a.userId), before);
    assert.equal((await db.select().from(schema.googleConnections).where(eq(schema.googleConnections.storeId, a.storeId))).length, 0);
  });

  it('control: the same callback for B\'s own store connects B\'s store, once B confirms it from the app', async () => {
    const own = jwt.sign({ sub: b.userId, storeId: b.storeId, type: 'google_state' }, env.jwtAccessSecret, { expiresIn: '10m' });
    const { grant } = await handleGoogleCallback({ code: 'qa-code', state: own });
    // The callback only parks the approval (google-connect-confirmation.test.ts); the signed-in merchant confirms it.
    assert.equal((await db.select().from(schema.googleConnections).where(eq(schema.googleConnections.storeId, b.storeId))).length, 0);
    await finishGoogleConnection(b.userId, b.storeId, grant);
    assert.equal((await db.select().from(schema.googleConnections).where(eq(schema.googleConnections.storeId, b.storeId))).length, 1);
  });
});
