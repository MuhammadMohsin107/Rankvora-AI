// ─── REPRO IF-009: a Google OAuth state can be used again within its 10 minutes (EXPECTED TO FAIL until fixed) ───
// signGoogleState (lib/jwt.ts) issues a stateless 10 minute JWT with no jti; handleGoogleCallback
// (services/google-oauth.service.ts) verifies the signature and never records that the state was used, so the same callback
// URL (leaked from browser history or a referer) is accepted a second time with a different authorization code.
// The ownership half of this finding is covered by qa-tenant-isolation-repro-TI005-google-callback-ownership.test.ts.
//
// Fake Google client id/secret and a stubbed fetch for Google's two endpoints: nothing leaves this machine.

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { env, makeTenant, startApp, stopApp } from './helpers/qa-tenant-isolation.js';

const { handleGoogleCallback } = await import('../services/google-oauth.service.js');
const { signGoogleState } = await import('../lib/jwt.js');

let tenant: Awaited<ReturnType<typeof makeTenant>>;
const realFetch = globalThis.fetch;
const codesExchanged: string[] = [];

before(async () => {
  await startApp();
  tenant = await makeTenant('if009');
  (env as Record<string, unknown>).googleClientId = 'qa-fake-google-client';
  (env as Record<string, unknown>).googleClientSecret = 'qa-fake-google-secret';
  globalThis.fetch = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = String(typeof input === 'string' || input instanceof URL ? input : input.url);
    if (url.startsWith('https://oauth2.googleapis.com/')) {
      codesExchanged.push(String(init?.body ?? ''));
      return new Response(JSON.stringify({ access_token: 'qa-fake-access', refresh_token: 'qa-fake-refresh', expires_in: 3600, scope: 'https://www.googleapis.com/auth/webmasters.readonly' }), { status: 200 });
    }
    if (url.startsWith('https://www.googleapis.com/oauth2/')) return new Response(JSON.stringify({ email: 'qa-if009@qa.example' }), { status: 200 });
    return realFetch(input, init);
  }) as typeof fetch;
});
after(async () => {
  globalThis.fetch = realFetch;
  await stopApp();
});

describe('IF-009 Google OAuth state is single use', () => {
  it('refuses a second callback that carries a state already used', async () => {
    const state = signGoogleState(tenant.userId, tenant.storeId);
    await handleGoogleCallback({ code: 'qa-code-1', state });
    await assert.rejects(
      handleGoogleCallback({ code: 'qa-code-2-from-someone-else', state }),
      (error: unknown) => [400, 401, 409].includes((error as { statusCode?: number }).statusCode ?? 0),
      'the second use of the same state was accepted and its code was exchanged',
    );
    assert.equal(codesExchanged.length, 1, 'only the first code should have been exchanged with Google');
  });
});
