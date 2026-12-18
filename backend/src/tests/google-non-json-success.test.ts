// ─── Google answers 200, but not with JSON: that is "Google could not be reached", not a 500 (npm test) ───
// A proxy's error page, an empty reply, or a body that breaks off half-way can arrive under a 200. The Search Console
// and Analytics readers handed it straight to `response.json()`, so the failure was a SyntaxError that nothing typed:
// the merchant saw "Internal server error" where every other failed answer from Google (an HTTP 5xx, a dropped
// connection) already says "Google ... could not be reached. Try again shortly." with a 502 and a code.
//
// Local fake `fetch` only; Google is never contacted. The body of such a reply is whatever its sender chose to put
// there, so it must not be written to the log either.

import assert from 'node:assert/strict';
import { after, afterEach, before, describe, it, mock } from 'node:test';
import { eq } from 'drizzle-orm';
import { call, insertReturning, makeTenant, startApp, stopApp, type Tenant } from './helpers/qa-inventory-core.js';

const { env } = await import('../config/env.js');
const { db } = await import('../db/client.js');
const { googleConnections } = await import('../db/schema.js');
const { encryptToken } = await import('../lib/crypto.js');
const { ApiError } = await import('../middleware/error.js');
const searchConsole = await import('../services/search-console.service.js');
const analytics = await import('../services/analytics.service.js');
const { getAiReferralPerformance } = await import('../services/ai-referrals.service.js');

/** Said by the sender of the bad reply. It must reach neither the caller nor the log. */
const MARKER = 'UPSTREAM-SAID-SECRET-7731';

const json = (value: unknown) => new Response(JSON.stringify(value), { status: 200, headers: { 'content-type': 'application/json' } });

/** Each is a fresh Response, because a body can be read only once. */
const BAD_REPLIES: Array<[string, () => Response]> = [
  ['an HTML page', () => new Response(`<html><body>Bad gateway ${MARKER}</body></html>`, { status: 200, headers: { 'content-type': 'text/html' } })],
  ['an empty reply', () => new Response('', { status: 200 })],
  ['JSON that is the word null', () => new Response('null', { status: 200, headers: { 'content-type': 'application/json' } })],
  ['JSON that is a list', () => new Response('[]', { status: 200, headers: { 'content-type': 'application/json' } })],
  ['JSON that is a string', () => new Response(`"${MARKER}"`, { status: 200, headers: { 'content-type': 'application/json' } })],
  ['a body that breaks off part-way', () => new Response(new ReadableStream({
    start(controller) {
      controller.enqueue(new TextEncoder().encode('{"rows":['));
      controller.error(new TypeError('terminated'));
    },
  }), { status: 200, headers: { 'content-type': 'application/json' } })],
];

let answer: () => Response = () => json({});
const googleCalls: string[] = [];

before(async () => {
  await startApp();
  const mutable = env as unknown as Record<string, unknown>;
  mutable.googleClientId = 'qa-client-id';
  mutable.googleClientSecret = 'qa-client-secret';
  const blocking = globalThis.fetch; // the harness's own fetch: loopback only, everything else refused
  globalThis.fetch = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
    if (!url.hostname.endsWith('googleapis.com')) return blocking(input, init);
    googleCalls.push(url.href);
    return answer();
  }) as typeof fetch;
});
after(async () => { await stopApp(); });
afterEach(() => {
  mock.restoreAll();
  answer = () => json({});
});

async function tenantWithGoogle(): Promise<Tenant> {
  const tenant = await makeTenant('gjson');
  await insertReturning(googleConnections, {
    storeId: tenant.storeId,
    accessTokenEncrypted: encryptToken('qa-access'),
    refreshTokenEncrypted: encryptToken('qa-refresh'),
    accessTokenExpiresAt: new Date(Date.now() + 3_600_000),
    scope: 'https://www.googleapis.com/auth/webmasters.readonly https://www.googleapis.com/auth/analytics.readonly',
    siteUrl: 'sc-domain:qa.example',
    ga4PropertyId: '498211037',
  });
  return tenant;
}

/** The error each file already gives for a failed answer from Google: same status, code and words. */
const unavailable = (code: string, message: string) => (error: unknown) => {
  assert.ok(error instanceof ApiError, `expected the typed error, got ${error instanceof Error ? `${error.name}: ${error.message}` : String(error)}`);
  assert.equal(error.statusCode, 502);
  assert.equal(error.code, code);
  assert.equal(error.message, message);
  return true;
};

const SEARCH_CONSOLE_DOWN = unavailable('GOOGLE_UNAVAILABLE', 'Google Search Console could not be reached. Try again shortly.');
const ANALYTICS_DOWN = unavailable('GA4_UNAVAILABLE', 'Google Analytics could not be reached. Try again shortly.');

/** Everything written to the error log while the test ran. */
function captureErrors(): () => string {
  const errors = mock.method(console, 'error', () => undefined);
  return () => errors.mock.calls.map((entry) => entry.arguments.map(String).join(' ')).join('\n');
}

describe('Search Console, when Google answers 200 with something that is not a JSON object', () => {
  for (const [name, reply] of BAD_REPLIES) {
    it(`is Google unavailable for every read, not a SyntaxError: ${name}`, async () => {
      const { storeId } = await tenantWithGoogle();
      const written = captureErrors();
      answer = reply;

      const reads: Record<string, () => Promise<unknown>> = {
        'the list of properties': () => searchConsole.listSearchConsoleSites(storeId),
        'performance': () => searchConsole.getSearchConsolePerformance(storeId),
        'the clicks card': () => searchConsole.getSearchConsoleClicks(storeId),
        'daily clicks': () => searchConsole.getSearchConsoleDailyClicks(storeId),
        'a keyword query': () => searchConsole.querySearchAnalytics(storeId, [{ startDate: '2026-11-01', endDate: '2026-11-28', dimensions: ['query'], rowLimit: 10 }]),
      };
      for (const [read, run] of Object.entries(reads)) {
        await assert.rejects(run(), SEARCH_CONSOLE_DOWN, `reading ${read}`);
      }

      assert.ok(!written().includes(MARKER), 'what the sender put in the body was written to the log');
      assert.match(written(), /\[scorelo-google\] Search Console API returned a body that could not be read/);
    });
  }
});

describe('Analytics, when Google answers 200 with something that is not a JSON object', () => {
  for (const [name, reply] of BAD_REPLIES) {
    it(`is Google unavailable for every read, not a SyntaxError: ${name}`, async () => {
      const { storeId } = await tenantWithGoogle();
      const written = captureErrors();
      answer = reply;

      const reads: Record<string, () => Promise<unknown>> = {
        'the list of properties': () => analytics.listAnalyticsProperties(storeId),
        'performance': () => analytics.getAnalyticsPerformance(storeId),
        // Reads through the same callApi, from the AI discovery screen.
        'AI referrals': () => getAiReferralPerformance(storeId),
      };
      for (const [read, run] of Object.entries(reads)) {
        await assert.rejects(run(), ANALYTICS_DOWN, `reading ${read}`);
      }

      assert.ok(!written().includes(MARKER), 'what the sender put in the body was written to the log');
      assert.match(written(), /\[scorelo-google\] Analytics API returned a body that could not be read/);
    });
  }
});

describe('an ordinary answer is still read', () => {
  it('reads the empty object Google sends when there is nothing to list, and does not mistake it for a failure', async () => {
    const { storeId } = await tenantWithGoogle();
    answer = () => json({});

    assert.deepEqual(await searchConsole.listSearchConsoleSites(storeId), []);
    assert.deepEqual((await searchConsole.getSearchConsolePerformance(storeId)).totals, { clicks: 0, impressions: 0, ctr: null, position: null });
    assert.deepEqual(await analytics.listAnalyticsProperties(storeId), []);
    assert.equal((await analytics.getAnalyticsPerformance(storeId)).totals.sessions, 0);
  });

  it('reads rows as before', async () => {
    const { storeId } = await tenantWithGoogle();
    answer = () => json({ rows: [{ keys: ['summer dress'], clicks: 12, impressions: 340, ctr: 0.035, position: 8.4 }] });

    const performance = await searchConsole.getSearchConsolePerformance(storeId);
    assert.equal(performance.totals.clicks, 12);
    assert.equal(performance.topQueries[0]!.key, 'summer dress');
  });
});

describe('over HTTP', () => {
  it('answers 502 with its code, not a 500, and leaves the connection looking healthy', async () => {
    const tenant = await tenantWithGoogle();
    answer = BAD_REPLIES[0]![1];

    const searchConsoleReply = await call('/api/google/performance', { token: tenant.token() });
    assert.equal(searchConsoleReply.status, 502, `${searchConsoleReply.status} ${searchConsoleReply.text}`);
    assert.equal(searchConsoleReply.json?.code, 'GOOGLE_UNAVAILABLE');

    const analyticsReply = await call('/api/google/ga4/performance', { token: tenant.token() });
    assert.equal(analyticsReply.status, 502, `${analyticsReply.status} ${analyticsReply.text}`);
    assert.equal(analyticsReply.json?.code, 'GA4_UNAVAILABLE');

    assert.ok(!searchConsoleReply.text.includes(MARKER) && !analyticsReply.text.includes(MARKER), 'the body was passed on to the merchant');
    // A reply that could not be read says nothing about the grant, so nothing is recorded against it.
    const [connection] = await db.select().from(googleConnections).where(eq(googleConnections.storeId, tenant.storeId));
    assert.equal(connection!.lastError, null);
  });
});

describe('URL inspection, when Google answers 200 with JSON that is not an object', () => {
  for (const [name, reply] of BAD_REPLIES) {
    it(`reports that Google gave no index status, and does not throw: ${name}`, async () => {
      const { inspectOne } = await import('../services/url-inspection.service.js');
      answer = reply;
      const inspected = await inspectOne({} as never, 'token', 'https://shop.example/', 'https://shop.example/products/a');
      assert.equal(inspected.indexed, false);
      assert.equal(inspected.error, 'Google returned no index status for this URL.');
    });
  }
});
