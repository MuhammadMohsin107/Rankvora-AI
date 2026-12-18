/**
 * The storefront crawler when the shop says "too many requests".
 *
 * The rules under test, in the order a shop would feel them:
 *   - requests to ONE storefront are spaced out, and only a few are ever in flight;
 *   - a refusal (429, 502, 503, 504) is asked again with a growing pause, or the pause the shop asked for;
 *   - when the shop keeps refusing, the crawl stops asking, keeps what it already read and says it was refused;
 *   - a refusal is "not measured", never a missing page and never a wrong password;
 *   - every request says who is asking.
 * The network is replaced, and the pacer is given its own clock, so nothing here waits or touches a real shop.
 */

import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import { env } from '../config/env.js';
import { StorefrontCrawler, type CrawlTarget } from '../audit-engine/storefront/crawler.js';
import { crawlSummary } from '../audit-engine/runner.js';
import {
  MAX_ATTEMPTS,
  RetryBudget,
  StorefrontPacer,
  backoffMs,
  fetchStorefront,
  parseRetryAfter,
} from '../audit-engine/storefront/refusals.js';
import type { StoreSnapshot } from '../audit-engine/store-data/types.js';

const ORIGIN = 'https://pace.myshopify.com';
const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });

/** A clock that only moves when something sleeps, so a pause of 8 seconds takes no time at all. */
function fakeClock() {
  const clock = { t: 0, sleeps: [] as number[] };
  return {
    clock,
    now: () => clock.t,
    sleep: async (ms: number) => { clock.sleeps.push(ms); clock.t += ms; },
  };
}

/**
 * A clock for requests that wait at the same time: each sleeper wakes at its own moment, and time moves to the
 * next one only when everything else is waiting. (The plain fake above adds every sleep to one total, which is
 * right for a single request and wrong for several.)
 */
function scheduledClock() {
  const clock = { t: 0 };
  const sleepers: Array<{ at: number; wake: () => void }> = [];
  const sleep = (ms: number) => new Promise<void>((resolve) => { sleepers.push({ at: clock.t + ms, wake: resolve }); });
  async function drive<T>(work: Promise<T>): Promise<T> {
    let finished = false;
    void work.finally(() => { finished = true; }).catch(() => undefined);
    while (!finished) {
      await new Promise((resolve) => setImmediate(resolve));
      if (finished) break;
      sleepers.sort((a, b) => a.at - b.at);
      const next = sleepers.shift();
      if (next) {
        clock.t = Math.max(clock.t, next.at);
        next.wake();
      }
    }
    return work;
  }
  return { now: () => clock.t, sleep, drive };
}

function budget(retries: number, gapMs = 0) {
  const time = fakeClock();
  return { ...time, retries: new RetryBudget(retries, new StorefrontPacer(gapMs, time.now, time.sleep)) };
}

describe('reading Retry-After', () => {
  it('reads seconds, zero, and an HTTP date counted from now', () => {
    assert.equal(parseRetryAfter('3'), 3_000);
    assert.equal(parseRetryAfter('0'), 0);
    const now = Date.parse('2026-12-17T10:00:00Z');
    assert.equal(parseRetryAfter('Thu, 17 Dec 2026 10:00:05 GMT', now), 5_000);
    assert.equal(parseRetryAfter('Thu, 17 Dec 2026 09:00:00 GMT', now), 0, 'a date already past means now');
  });

  it('ignores a header that says nothing usable', () => {
    for (const value of [null, '', '   ', 'soon', '-4']) assert.equal(parseRetryAfter(value), null, JSON.stringify(value));
  });
});

describe('how long to wait before asking again', () => {
  it('doubles from one second, up to eight, when the shop does not say', () => {
    assert.deepEqual([1, 2, 3, 4, 5].map((attempt) => backoffMs(attempt, null)), [1_000, 2_000, 4_000, 8_000, 8_000]);
  });

  it('waits as long as the shop asked, but never more than eight seconds', () => {
    assert.equal(backoffMs(1, '3'), 3_000);
    assert.equal(backoffMs(1, '0'), 0);
    assert.equal(backoffMs(1, '3600'), 8_000, 'an hour is answered with "not measured", not with waiting an hour');
  });
});

describe('the pacer', () => {
  it('starts requests at least the gap apart, however many ask at once', async () => {
    const { now, sleep, drive } = scheduledClock();
    const pacer = new StorefrontPacer(300, now, sleep);
    const starts: number[] = [];
    await drive(Promise.all([1, 2, 3, 4].map(async () => { await pacer.slot(); starts.push(now()); })));
    assert.deepEqual(starts, [0, 300, 600, 900]);
  });

  it('does not wait at all when the gap is zero', async () => {
    const { now, sleep, clock } = fakeClock();
    const pacer = new StorefrontPacer(0, now, sleep);
    await Promise.all([1, 2, 3].map(() => pacer.slot()));
    assert.deepEqual(clock.sleeps, []);
  });

  it('makes every request that has not started wait out a cool-down, including ones whose turn was already reserved', async () => {
    const { now, sleep, drive } = scheduledClock();
    const pacer = new StorefrontPacer(300, now, sleep);
    const starts: number[] = [];
    // The first request goes straight away; the next two have their turns reserved at 300 ms and 600 ms.
    const taken = [1, 2, 3].map(async () => { await pacer.slot(); starts.push(now()); });
    pacer.coolDown(2_000);
    await drive(Promise.all(taken));
    assert.equal(starts[0], 0);
    assert.ok(starts[1]! >= 2_000 && starts[2]! >= 2_000, `a request started during the cool-down: ${starts}`);
  });

  it('keeps the longer of two cool-downs', async () => {
    const { now, sleep, clock } = fakeClock();
    const pacer = new StorefrontPacer(0, now, sleep);
    pacer.coolDown(5_000);
    pacer.coolDown(1_000);
    await pacer.slot();
    assert.equal(clock.t, 5_000);
  });
});

type Reply = () => Response;
const answer = (status: number, headers: Record<string, string> = {}): Reply => () => new Response(status === 200 ? 'ok' : 'no', { status, headers });

function sequence(...replies: Reply[]): { calls: Array<{ url: string; init: RequestInit }> } {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  globalThis.fetch = (async (input: string | URL, init?: RequestInit) => {
    calls.push({ url: String(input), init: init ?? {} });
    return (replies[Math.min(calls.length - 1, replies.length - 1)] as Reply)();
  }) as typeof fetch;
  return { calls };
}

describe('fetchStorefront', () => {
  it('asks again after a 429 and returns the answer that follows', async () => {
    const { calls } = sequence(answer(429, { 'retry-after': '0' }), answer(429, { 'retry-after': '0' }), answer(200));
    const { retries } = budget(12);
    const response = await fetchStorefront(`${ORIGIN}/`, {}, retries);
    assert.equal(response.status, 200);
    assert.equal(calls.length, 3);
  });

  it('treats 502, 503 and 504 like 429, and a plain 404 not at all', async () => {
    for (const status of [502, 503, 504]) {
      const { calls } = sequence(answer(status), answer(200));
      assert.equal((await fetchStorefront(`${ORIGIN}/`, {}, budget(12).retries)).status, 200, `${status} was not asked again`);
      assert.equal(calls.length, 2);
    }
    const { calls } = sequence(answer(404));
    assert.equal((await fetchStorefront(`${ORIGIN}/missing`, {}, budget(12).retries)).status, 404);
    assert.equal(calls.length, 1, 'a missing page is an answer, not a refusal');
  });

  it('gives up after the attempt limit and hands back the refusal for the caller to report', async () => {
    const { calls } = sequence(answer(429));
    const response = await fetchStorefront(`${ORIGIN}/`, {}, budget(12).retries);
    assert.equal(response.status, 429);
    assert.equal(calls.length, MAX_ATTEMPTS);
  });

  it('pauses 1 s then 2 s between tries when the shop does not say how long', async () => {
    sequence(answer(503));
    const { retries, clock } = budget(12);
    await fetchStorefront(`${ORIGIN}/`, {}, retries);
    assert.deepEqual(clock.sleeps, [1_000, 2_000]);
  });

  it('pauses as long as Retry-After says, and no longer than the cap', async () => {
    sequence(answer(429, { 'retry-after': '3' }), answer(429, { 'retry-after': '3600' }), answer(200));
    const { retries, clock } = budget(12);
    await fetchStorefront(`${ORIGIN}/`, {}, retries);
    assert.deepEqual(clock.sleeps, [3_000, 8_000]);
  });

  it('stops asking again once the crawl has spent its retries', async () => {
    const { calls } = sequence(answer(429));
    const { retries } = budget(1);
    await fetchStorefront(`${ORIGIN}/a`, {}, retries);
    await fetchStorefront(`${ORIGIN}/b`, {}, retries);
    // /a: the first try and the one retry that was left; /b: the first try only.
    assert.deepEqual(calls.map((call) => new URL(call.url).pathname), ['/a', '/a', '/b']);
  });

  it('gives each try its own time limit, so the pauses are not taken out of it', async () => {
    const { calls } = sequence(answer(429, { 'retry-after': '0' }), answer(200));
    await fetchStorefront(`${ORIGIN}/`, {}, budget(12).retries, 5_000);
    const signals = calls.map((call) => call.init.signal);
    assert.ok(signals.every((signal) => signal instanceof AbortSignal));
    assert.notEqual(signals[0], signals[1]);
  });

  it('goes on as given up after eight refusals in a row, and starts over after an answer', () => {
    const { retries } = budget(12);
    for (let i = 0; i < 7; i += 1) retries.noteRefused(429);
    assert.equal(retries.givenUp, false);
    retries.noteAnswered();
    for (let i = 0; i < 7; i += 1) retries.noteRefused(503);
    assert.equal(retries.givenUp, false, 'one answer in between starts the count again');
    retries.noteRefused(503);
    assert.equal(retries.givenUp, true);
    assert.equal(retries.lastRefusedStatus, 503);
  });
});

// ─── The whole crawler, against a storefront that pushes back ────────

const html = () => new Response('<html><head><title>Shop</title></head><body>Hello</body></html>', { status: 200, headers: { 'content-type': 'text/html' } });
const text = (body = '') => new Response(body, { status: 200, headers: { 'content-type': 'text/plain' } });
const busy = (status = 429) => new Response('Too Many Requests', { status, headers: { 'retry-after': '0' } });

const targets = (count: number): CrawlTarget[] =>
  Array.from({ length: count }, (_, index) => ({ url: `${ORIGIN}/products/p${index}`, pageType: 'product', resourceId: String(index) }));

interface Seen { path: string; method: string; headers: Record<string, string> }

function storefront(reply: (path: string, seenBefore: number, method: string) => Response | Promise<Response>): { seen: Seen[]; maxInFlight: () => number } {
  const seen: Seen[] = [];
  let inFlight = 0;
  let max = 0;
  globalThis.fetch = (async (input: string | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const method = init?.method ?? 'GET';
    const before = seen.filter((entry) => entry.path === url.pathname).length;
    seen.push({ path: url.pathname, method, headers: { ...(init?.headers as Record<string, string> | undefined) } });
    inFlight += 1;
    max = Math.max(max, inFlight);
    try {
      await new Promise((resolve) => setTimeout(resolve, 2));
      const response = await reply(url.pathname, before, method);
      return Object.defineProperty(response, 'url', { value: String(input) });
    } finally {
      inFlight -= 1;
    }
  }) as typeof fetch;
  return { seen, maxInFlight: () => max };
}

const crawlOf = (list: CrawlTarget[]) => new StorefrontCrawler(ORIGIN, { probeBots: false, indexNowKey: null }).crawl(list);

describe('the crawler against a storefront that says "too many requests"', () => {
  it('reads every page when each one is refused once and then answered', async () => {
    storefront((path, before) => (path.startsWith('/products/') && before === 0 ? busy() : path === '/' ? html() : path.startsWith('/products/') ? html() : text()));
    const crawl = await crawlOf(targets(6));
    assert.equal(crawl.available, true);
    assert.equal(crawl.pages.length, 6);
    assert.deepEqual(crawl.failures, []);
  });

  it('keeps what it read, records what it was refused, and stops asking when the shop keeps refusing', async () => {
    const { seen } = storefront((path) => (path === '/products/p0' || path === '/products/p1' || path === '/products/p2' ? html() : path.startsWith('/products/') ? busy() : path === '/' ? html() : text()));
    const crawl = await crawlOf(targets(12));
    assert.equal(crawl.available, true, 'pages already read are kept');
    assert.equal(crawl.pages.length, 3);
    assert.equal(crawl.failures.length, 9, 'every page not read is accounted for');
    assert.ok(crawl.failures.every((failure) => failure.reason === 'temporarily_refused' && failure.status === 429));
    const asked = seen.filter((entry) => entry.path.startsWith('/products/')).length;
    assert.ok(asked < 3 + 9 * MAX_ATTEMPTS, `the shop was asked ${asked} times about pages; it should have been left alone`);
  });

  it('says the storefront was too busy, with its status, when it refuses everything from the first request', async () => {
    const { seen } = storefront(() => busy(503));
    const crawl = await crawlOf(targets(20));
    assert.equal(crawl.available, false);
    assert.equal(crawl.unavailableReason, 'temporarily_refused');
    assert.equal(crawl.pages.length, 0);
    assert.equal(seen.length, MAX_ATTEMPTS, 'only the home page was asked, up to the limit, before it gave up');
    const summary = crawlSummary({ crawl } as unknown as StoreSnapshot);
    assert.equal(summary.reason, 'temporarily_refused');
    assert.equal(summary.refusedStatus, 503);
  });

  it('reports a refused password form as "too busy", not as a wrong password', async () => {
    const mutable = env as unknown as { crawlStorefrontPassword?: string };
    const saved = mutable.crawlStorefrontPassword;
    mutable.crawlStorefrontPassword = 'not-a-real-password';
    try {
      storefront((path, _before, method) => {
        if (method === 'POST') return busy();
        if (path === '/') return new Response(null, { status: 302, headers: { location: `${ORIGIN}/password` } });
        if (path === '/password') return html();
        return text();
      });
      // The password is sent only to the connected shop's own myshopify.com address, so the crawler is told which shop this is.
      const crawl = await new StorefrontCrawler(ORIGIN, { probeBots: false, indexNowKey: null, shopDomain: new URL(ORIGIN).host }).crawl(targets(3));
      assert.equal(crawl.unavailableReason, 'temporarily_refused');
      assert.equal(crawl.passwordGated, false);
      assert.equal(crawlSummary({ crawl } as unknown as StoreSnapshot).refusedStatus, 429);
    } finally {
      mutable.crawlStorefrontPassword = saved;
    }
  });

  it('has no more requests in flight than the configured limit', async () => {
    const { maxInFlight } = storefront((path) => (path === '/' || path.startsWith('/products/') ? html() : text()));
    await crawlOf(targets(25));
    assert.ok(env.crawlConcurrency <= 3, 'the default must stay polite');
    assert.ok(maxInFlight() <= env.crawlConcurrency, `${maxInFlight()} in flight, limit ${env.crawlConcurrency}`);
  });

  it('introduces itself on every request, and asks for HTML when it wants a page', async () => {
    const { seen } = storefront((path) => (path === '/' || path.startsWith('/products/') ? html() : text()));
    await crawlOf(targets(3));
    assert.ok(seen.length > 3);
    for (const entry of seen) {
      assert.match(entry.headers['User-Agent'] ?? '', /^RankvoraAuditBot\/1\.0 /, `${entry.method} ${entry.path} sent ${entry.headers['User-Agent']}`);
      assert.ok(entry.headers.Accept, `${entry.path} sent no Accept header`);
    }
    for (const entry of seen.filter((item) => item.path.startsWith('/products/'))) assert.match(entry.headers.Accept ?? '', /^text\/html/);
    assert.doesNotMatch(env.crawlUserAgent, /scorelo/i, 'the old product name is gone from what a shop sees');
  });

  it('waits as long as the shop asks before it asks again', async () => {
    storefront((path, before) => {
      if (path === '/products/p0' && before === 0) return new Response('no', { status: 429, headers: { 'retry-after': '1' } });
      return path === '/' || path.startsWith('/products/') ? html() : text();
    });
    const started = Date.now();
    const crawl = await crawlOf(targets(1));
    assert.equal(crawl.pages.length, 1);
    assert.ok(Date.now() - started >= 900, `asked again after only ${Date.now() - started} ms`);
  });
});
