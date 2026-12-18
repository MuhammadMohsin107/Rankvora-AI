// ─── Connecting Google is confirmed from inside the app (npm test) ──────────────────────────────────────
// Google's callback is a plain browser visit with no session, so the signed state only says who STARTED a connection, not who
// APPROVED it. Anyone could start a flow for their own store and send the consent link to somebody else; if that person
// approved, their Google account was filed against the sender's store and the sender could read their search data.
//
// Now the callback connects nothing. It exchanges the code, parks the encrypted tokens and redirects with a secret that exists
// nowhere else; the app, signed in as the person the state names, presents it to POST /api/google/connect.
//   - the callback parks the grant and connects nothing, and redirects with `google=pending` and the secret;
//   - confirming with the right secret, as the right merchant, connects; anything else is refused the same way;
//   - a grant can be confirmed once, only for a short while, and a newer consent replaces an older one;
//   - the secret is not stored, not logged, and not in the status the app reads.
// Google is a local stand-in; nothing leaves the machine.

import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, it } from 'node:test';
import { call, db, env, makeTenant, schema, startApp, stopApp } from './helpers/qa-tenant-isolation.js';

const { and, eq } = await import('drizzle-orm');
const { signGoogleState } = await import('../lib/jwt.js');
const { handleGoogleCallback, finishGoogleConnection, disconnectGoogle } = await import('../services/google-oauth.service.js');
const { readDocument, writeDocument } = await import('../services/store-document.service.js');
const { decryptToken } = await import('../lib/crypto.js');
const { describeError } = await import('../lib/logger.js');

type Tenant = Awaited<ReturnType<typeof makeTenant>>;
let a: Tenant;
let b: Tenant;

const realFetch = globalThis.fetch;
/** What Google's token endpoint answers next. */
let tokenAnswer: () => Response;
let codesExchanged = 0;
const SCOPE = 'https://www.googleapis.com/auth/webmasters.readonly https://www.googleapis.com/auth/analytics.readonly https://www.googleapis.com/auth/userinfo.email';
const withRefresh = () => new Response(JSON.stringify({ access_token: 'qa-access-1', refresh_token: 'qa-refresh-1', expires_in: 3600, scope: SCOPE }), { status: 200 });
const withoutRefresh = () => new Response(JSON.stringify({ access_token: 'qa-access-2', expires_in: 3600, scope: SCOPE }), { status: 200 });

before(async () => {
  await startApp();
  a = await makeTenant('gc-a');
  b = await makeTenant('gc-b');
  (env as Record<string, unknown>).googleClientId = 'qa-fake-google-client';
  (env as Record<string, unknown>).googleClientSecret = 'qa-fake-google-secret';
  const blocking = globalThis.fetch;
  globalThis.fetch = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = String(typeof input === 'string' || input instanceof URL ? input : input.url);
    if (url.startsWith('https://oauth2.googleapis.com/')) {
      codesExchanged += 1;
      return tokenAnswer();
    }
    if (url.startsWith('https://www.googleapis.com/oauth2/')) return new Response(JSON.stringify({ email: 'merchant@gmail.example' }), { status: 200 });
    return blocking(input, init);
  }) as typeof fetch;
});
after(async () => {
  globalThis.fetch = realFetch;
  await stopApp();
});
beforeEach(async () => {
  tokenAnswer = withRefresh;
  codesExchanged = 0;
  for (const tenant of [a, b]) {
    await db.delete(schema.googleConnections).where(eq(schema.googleConnections.storeId, tenant.storeId));
    await db.delete(schema.integrations).where(and(eq(schema.integrations.storeId, tenant.storeId), eq(schema.integrations.provider, 'search-console')));
    await db.delete(schema.integrations).where(and(eq(schema.integrations.storeId, tenant.storeId), eq(schema.integrations.provider, 'analytics')));
    await db.delete(schema.pageSettings).where(and(eq(schema.pageSettings.storeId, tenant.storeId), eq(schema.pageSettings.slug, 'sys:google-grant')));
  }
});

const connectionsOf = (tenant: Tenant) => db.select().from(schema.googleConnections).where(eq(schema.googleConnections.storeId, tenant.storeId));
const parkedFor = (tenant: Tenant) => readDocument<Record<string, unknown>>(tenant.storeId, 'google-grant');
/** A merchant approves at Google: the callback parks the grant and hands back the secret. */
const approve = (tenant: Tenant, code = 'qa-code') => handleGoogleCallback({ code, state: signGoogleState(tenant.userId, tenant.storeId) });
const confirm = (tenant: Tenant, grant: string) => call('/api/google/connect', { method: 'POST', token: tenant.token(), body: { grant } });

describe('the callback', () => {
  it('connects nothing: it parks the grant and hands back a secret', async () => {
    const { grant, storeId } = await approve(a);
    assert.equal(storeId, a.storeId);
    assert.ok(grant.length >= 40, 'the secret is long enough to be unguessable');

    assert.deepEqual(await connectionsOf(a), [], 'no connection yet');
    const rows = await db.select().from(schema.integrations).where(and(eq(schema.integrations.storeId, a.storeId), eq(schema.integrations.provider, 'search-console')));
    assert.deepEqual(rows, [], 'no Integrations row says connected');
    assert.ok(await parkedFor(a), 'the grant is waiting');
  });

  it('parks the tokens encrypted and the secret only as a hash', async () => {
    const { grant } = await approve(a);
    const parked = await parkedFor(a);
    const text = JSON.stringify(parked);
    for (const plain of ['qa-access-1', 'qa-refresh-1', grant]) assert.ok(!text.includes(plain), `${plain} is stored in the clear`);
    assert.equal(decryptToken(parked!.accessTokenEncrypted as string), 'qa-access-1');
    assert.equal(decryptToken(parked!.refreshTokenEncrypted as string), 'qa-refresh-1');
    assert.notEqual(parked!.token, grant);
  });

  it('redirects to the app with the secret and "pending", never "connected"', async () => {
    const state = signGoogleState(a.userId, a.storeId, 'onboarding');
    const reply = await fetch(`${(await import('./helpers/qa-tenant-isolation.js')).base}/api/google/callback?code=qa-code&state=${state}`, { redirect: 'manual' });
    assert.equal(reply.status, 302);
    const target = new URL(reply.headers.get('location')!);
    assert.equal(target.searchParams.get('google'), 'pending');
    const secret = target.searchParams.get('grant');
    assert.ok(secret && secret.length >= 40);
    assert.match(target.pathname, /onboarding/);
    assert.ok(!target.search.includes('qa-code') && !target.search.includes('qa-access'), 'neither the code nor a token is in the redirect');
    assert.deepEqual(await connectionsOf(a), []);
  });

  it('still reports a failure in the redirect, parks nothing, and does not hand out a secret', async () => {
    tokenAnswer = () => new Response(JSON.stringify({ error: 'invalid_grant' }), { status: 400 });
    const state = signGoogleState(a.userId, a.storeId);
    const reply = await fetch(`${(await import('./helpers/qa-tenant-isolation.js')).base}/api/google/callback?code=qa-code&state=${state}`, { redirect: 'manual' });
    const target = new URL(reply.headers.get('location')!);
    assert.equal(target.searchParams.get('google'), 'failed');
    assert.equal(target.searchParams.get('reason'), 'GOOGLE_TOKEN_FAILED');
    assert.equal(target.searchParams.get('grant'), null);
    assert.equal(await parkedFor(a), null);
  });

  it('refuses a first grant with no refresh token, and parks nothing', async () => {
    tokenAnswer = withoutRefresh;
    await assert.rejects(approve(a), (error: unknown) => (error as { code?: string }).code === 'GOOGLE_NO_REFRESH_TOKEN');
    assert.equal(await parkedFor(a), null);
  });
});

describe('POST /api/google/connect', () => {
  it('connects the account when the right merchant presents the secret from the redirect', async () => {
    const { grant } = await approve(a);
    const reply = await confirm(a, grant);
    assert.equal(reply.status, 200, reply.text);
    assert.equal(reply.json.data.connected, true);
    assert.equal(reply.json.data.googleEmail, 'merchant@gmail.example');

    const [connection] = await connectionsOf(a);
    assert.ok(connection);
    assert.equal(decryptToken(connection.accessTokenEncrypted), 'qa-access-1');
    assert.equal(decryptToken(connection.refreshTokenEncrypted!), 'qa-refresh-1');
    assert.equal(connection.googleEmail, 'merchant@gmail.example');
    assert.equal(connection.disconnectedAt, null);
    const rows = await db.select().from(schema.integrations).where(eq(schema.integrations.storeId, a.storeId));
    assert.deepEqual(rows.filter((row) => ['search-console', 'analytics'].includes(row.provider)).map((row) => `${row.provider}:${row.status}`).sort(), ['analytics:connected', 'search-console:connected']);
    assert.equal(await parkedFor(a), null, 'the grant is taken off the shelf');
  });

  it('is refused without a session', async () => {
    const { grant } = await approve(a);
    const reply = await call('/api/google/connect', { method: 'POST', body: { grant } });
    assert.equal(reply.status, 401);
    assert.deepEqual(await connectionsOf(a), []);
  });

  it('refuses a wrong secret the same way as a missing, expired or foreign grant, and connects nothing', async () => {
    const { grant } = await approve(a);
    const replies = [
      await confirm(a, 'x'.repeat(43)),
      await confirm(a, `${grant.slice(0, -1)}${grant.endsWith('A') ? 'B' : 'A'}`),
      await confirm(b, grant), // another merchant presenting the real secret: B has no parked grant at all
    ];
    for (const reply of replies) {
      assert.equal(reply.status, 400);
      assert.equal(reply.json.code, 'GOOGLE_GRANT_INVALID');
    }
    assert.equal(new Set(replies.map((reply) => reply.text)).size, 1, 'the refusals differ, so they say which part was right');
    assert.deepEqual(await connectionsOf(a), []);
    assert.deepEqual(await connectionsOf(b), []);
    // A wrong guess does not spend the grant: the right secret still works.
    assert.equal((await confirm(a, grant)).status, 200);
  });

  it('refuses a grant that belongs to another account, even with the right secret', async () => {
    // The state named account B, but the grant ended up parked in A's store (a state that pairs one account with another's
    // store is refused at the callback; this is the second lock at the other end). A is signed in and has the secret.
    const { grant } = await approve(b);
    const parked = await parkedFor(b);
    await writeDocument(a.storeId, 'google-grant', parked!);
    const reply = await confirm(a, grant);
    assert.equal(reply.status, 400);
    assert.equal(reply.json.code, 'GOOGLE_GRANT_INVALID');
    assert.deepEqual(await connectionsOf(a), []);
    await assert.rejects(finishGoogleConnection(a.userId, a.storeId, grant), (error: unknown) => (error as { code?: string }).code === 'GOOGLE_GRANT_INVALID');
  });

  it('is the sender who cannot connect somebody else’s approval: the sender has the session but never the secret', async () => {
    // A starts a connection and sends the consent link to somebody, who approves. The callback runs in THEIR browser, so the
    // secret is only in the redirect they receive.
    const state = signGoogleState(a.userId, a.storeId);
    const reply = await fetch(`${(await import('./helpers/qa-tenant-isolation.js')).base}/api/google/callback?code=victims-code&state=${state}`, { redirect: 'manual' });
    const victimsSecret = new URL(reply.headers.get('location')!).searchParams.get('grant');
    assert.ok(victimsSecret);

    // Everything A can do from their own session without the secret.
    for (const guess of ['', 'a'.repeat(43), 'victims-code', state]) {
      const attempt = await confirm(a, guess);
      assert.ok(attempt.status === 400, `${guess.slice(0, 12)} -> ${attempt.status}`);
    }
    assert.deepEqual(await connectionsOf(a), [], 'the victim’s Google account was never attached');
  });

  it('can be confirmed once: the same secret a second time finds nothing', async () => {
    const { grant } = await approve(a);
    assert.equal((await confirm(a, grant)).status, 200);
    const again = await confirm(a, grant);
    assert.equal(again.status, 400);
    assert.equal(again.json.code, 'GOOGLE_GRANT_INVALID');
    assert.equal((await connectionsOf(a)).length, 1);
  });

  it('survives a double click: two confirmations at once leave one connection', async () => {
    const { grant } = await approve(a);
    const replies = await Promise.all([confirm(a, grant), confirm(a, grant)]);
    assert.ok(replies.some((reply) => reply.status === 200), replies.map((reply) => reply.status).join(','));
    assert.equal((await connectionsOf(a)).length, 1);
    assert.equal(await parkedFor(a), null);
  });

  it('refuses a grant that has waited too long, and clears it', async () => {
    const { grant } = await approve(a);
    const parked = await parkedFor(a);
    await writeDocument(a.storeId, 'google-grant', { ...parked, parkedAt: new Date(Date.now() - 11 * 60 * 1000).toISOString() });
    const reply = await confirm(a, grant);
    assert.equal(reply.status, 400);
    assert.equal(reply.json.code, 'GOOGLE_GRANT_INVALID');
    assert.deepEqual(await connectionsOf(a), []);
    assert.equal(await parkedFor(a), null);
  });

  it('refuses a grant whose date cannot be read', async () => {
    const { grant } = await approve(a);
    await writeDocument(a.storeId, 'google-grant', { ...(await parkedFor(a))!, parkedAt: 'not a date' });
    assert.equal((await confirm(a, grant)).status, 400);
    assert.deepEqual(await connectionsOf(a), []);
  });

  it('lets a newer approval replace an older one that was never confirmed', async () => {
    const first = await approve(a, 'first-code');
    const second = await approve(a, 'second-code');
    assert.equal((await confirm(a, first.grant)).status, 400, 'the older secret is dead');
    assert.equal((await confirm(a, second.grant)).status, 200);
  });

  it('keeps the stored refresh token when Google sends no new one on a reconnect', async () => {
    assert.equal((await confirm(a, (await approve(a)).grant)).status, 200);
    const [first] = await connectionsOf(a);

    tokenAnswer = withoutRefresh;
    assert.equal((await confirm(a, (await approve(a)).grant)).status, 200);
    const [second] = await connectionsOf(a);
    assert.equal(second!.refreshTokenEncrypted, first!.refreshTokenEncrypted, 'the renewable credential survived');
    assert.equal(decryptToken(second!.accessTokenEncrypted), 'qa-access-2', 'the access token is the new one');
  });

  it('refuses to connect with no renewable credential if the old connection was disconnected meanwhile', async () => {
    assert.equal((await confirm(a, (await approve(a)).grant)).status, 200);
    tokenAnswer = withoutRefresh;
    const { grant } = await approve(a); // passes: the stored refresh token exists
    const waiting = (await parkedFor(a))!;
    await disconnectGoogle(a.storeId); // destroys the stored refresh token, and the parked grant with it
    await writeDocument(a.storeId, 'google-grant', waiting); // as if the grant had been parked after the disconnect's check
    const reply = await confirm(a, grant);
    assert.equal(reply.status, 400);
    assert.equal(reply.json.code, 'GOOGLE_NO_REFRESH_TOKEN');
    assert.deepEqual((await connectionsOf(a)).map((row) => row.refreshTokenEncrypted), [null]);
    assert.equal((await connectionsOf(a))[0]!.disconnectedAt instanceof Date, true, 'still disconnected');
  });

  it('is validated: the body must be exactly a secret of sensible size', async () => {
    for (const body of [{}, { grant: '' }, { grant: 'short' }, { grant: 'x'.repeat(200) }, { grant: 12345 }, { grant: 'x'.repeat(43), extra: true }]) {
      const reply = await call('/api/google/connect', { method: 'POST', token: a.token(), body });
      assert.equal(reply.status, 400, JSON.stringify(body).slice(0, 60));
    }
  });
});

describe('the secret stays secret', () => {
  it('is not written to the log, and the status the app reads never contains it', async () => {
    const lines: string[] = [];
    const originals = { log: console.log, warn: console.warn, error: console.error, info: console.info };
    for (const level of ['log', 'warn', 'error', 'info'] as const) console[level] = (...parts: unknown[]) => { lines.push(parts.map(String).join(' ')); };
    let secret = '';
    let status = '';
    try {
      secret = (await approve(a)).grant;
      status = (await confirm(a, secret)).text;
      await confirm(a, secret); // a refusal, too
    } finally {
      Object.assign(console, originals);
    }
    assert.ok(lines.length > 0, 'the test saw the log');
    assert.ok(!lines.join('\n').includes(secret), 'the secret reached the log');
    assert.ok(!status.includes(secret) && !/qa-access|qa-refresh/.test(status), 'the status carries a secret or a token');
  });

  it('is redacted from any log line that quotes an address with it', () => {
    const text = describeError(new Error('GET https://app.example/integrations?google=pending&grant=SECRETSECRETSECRET123 failed'));
    assert.doesNotMatch(text, /SECRETSECRETSECRET123/);
    assert.match(text, /grant=\[redacted\]/);
  });
});

describe('disconnecting', () => {
  it('also drops an approval that is still waiting to be confirmed', async () => {
    const { grant } = await approve(a);
    await disconnectGoogle(a.storeId);
    assert.equal(await parkedFor(a), null);
    const reply = await confirm(a, grant);
    assert.equal(reply.status, 400);
    assert.deepEqual(await connectionsOf(a), []);
  });
});

describe('the callback is still refused for a state that is not good', () => {
  it('does not exchange a code for a used state, so a second approval of the same link parks nothing', async () => {
    const state = signGoogleState(a.userId, a.storeId);
    await handleGoogleCallback({ code: 'qa-code-1', state });
    const before = codesExchanged;
    await assert.rejects(handleGoogleCallback({ code: 'qa-code-2', state }), (error: unknown) => (error as { statusCode?: number }).statusCode === 401);
    assert.equal(codesExchanged, before, 'the second code was never exchanged');
  });
});
