// ─── QA resilience: the Shopify GraphQL client under hostile upstream behaviour (npm test) ───────────────
// Local fakes only (fetchImpl / sleepImpl are injected; nothing reaches Shopify). Proves the bounds that the
// existing shopify-client.test.ts leaves implicit: how many requests one call can make, how much time it can
// ask to sleep, what a garbled or empty body does, and that one failed call does not poison the serialized
// queue behind it. Defects found here are NOT asserted (they would fail) — see the qa-resilience-edge-repro-* files.

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { ShopifyClient } from '../audit-engine/store-data/shopify-client.js';
import { StoreDataError } from '../audit-engine/store-data/types.js';

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });

function harness(fetchImpl: (url: string, init?: { signal?: AbortSignal; headers?: Record<string, string>; body?: string }) => Promise<Response>, maxRetries = 3, requestTimeoutMs?: number) {
  const sleeps: number[] = [];
  let calls = 0;
  const client = new ShopifyClient({
    shopDomain: 'qa.myshopify.com',
    accessToken: 'shpat_qa_not_a_real_token',
    maxRetries,
    ...(requestTimeoutMs ? { requestTimeoutMs } : {}),
    fetchImpl: async (url, init) => { calls += 1; return fetchImpl(url, init); },
    sleepImpl: async (ms) => { sleeps.push(ms); },
  });
  return { client, sleeps, calls: () => calls };
}

const rejects = async (promise: Promise<unknown>) => {
  try { await promise; } catch (error) { return error as StoreDataError; }
  assert.fail('expected the call to fail');
};

describe('ShopifyClient · request and time bounds', () => {
  it('makes at most maxRetries + 1 requests for a permanent 5xx, and sleeps a bounded, growing backoff', async () => {
    const { client, sleeps, calls } = harness(async () => new Response('boom', { status: 503 }));
    const error = await rejects(client.graphql('{ shop { name } }'));
    assert.equal(error.code, 'API_UNAVAILABLE');
    assert.equal(error.retryable, true);
    assert.equal(calls(), 4);
    assert.deepEqual(sleeps, [500, 1000, 2000]);
  });

  it('never retries a 4xx other than 429 (400/404/422/423 are permanent)', async () => {
    for (const status of [400, 402, 404, 422, 423]) {
      const { client, calls } = harness(async () => new Response('{}', { status }));
      const error = await rejects(client.graphql('{ shop { name } }'));
      assert.equal(error.code, 'API_UNAVAILABLE', `status ${status}`);
      assert.equal(error.retryable, false, `status ${status}`);
      assert.equal(calls(), 1, `status ${status} was retried`);
    }
  });

  it('honours Retry-After on 429 (never sleeps less than it asked, and never less than 1s)', async () => {
    const { client, sleeps } = harness(async () => json({}, 429, { 'Retry-After': '7' }), 2);
    await rejects(client.graphql('{ shop { name } }'));
    assert.deepEqual(sleeps, [7000, 7000]);
    const small = harness(async () => json({}, 429, { 'Retry-After': '0' }), 1);
    await rejects(small.client.graphql('{ shop { name } }'));
    assert.deepEqual(small.sleeps, [1000]);
  });

  it('a 429 without Retry-After still waits (2s default) instead of hammering', async () => {
    const { client, sleeps, calls } = harness(async () => json({}, 429), 3);
    const error = await rejects(client.graphql('{ shop { name } }'));
    assert.equal(error.code, 'RATE_LIMITED');
    assert.equal(calls(), 4);
    assert.deepEqual(sleeps, [2000, 2000, 2000]);
  });

  it('a THROTTLED GraphQL error is retried a bounded number of times, then reported as RATE_LIMITED', async () => {
    const body = { errors: [{ message: 'Throttled', extensions: { code: 'THROTTLED' } }], extensions: { cost: { throttleStatus: { maximumAvailable: 1000, currentlyAvailable: 0, restoreRate: 50 } } } };
    const { client, sleeps, calls } = harness(async () => json(body), 3);
    const error = await rejects(client.graphql('{ shop { name } }'));
    assert.equal(error.code, 'RATE_LIMITED');
    assert.equal(calls(), 4);
    assert.equal(sleeps.length, 3);
    for (const ms of sleeps) assert.ok(ms >= 1000 && ms <= 10_000, `throttle wait ${ms}ms is outside 1-10s`);
  });

  it('a throttle status with a zero or negative restoreRate cannot produce a zero or infinite wait', async () => {
    for (const restoreRate of [0, -5]) {
      const body = { errors: [{ message: 'Throttled', extensions: { code: 'THROTTLED' } }], extensions: { cost: { throttleStatus: { maximumAvailable: 1000, currentlyAvailable: 0, restoreRate } } } };
      const { client, sleeps } = harness(async () => json(body), 2);
      await rejects(client.graphql('{ shop { name } }'));
      for (const ms of sleeps) assert.ok(Number.isFinite(ms) && ms >= 1000 && ms <= 10_000, `restoreRate ${restoreRate}: wait ${ms}`);
    }
  });

  it('a low cost bucket on a SUCCESSFUL response pauses once (bounded to 10s) and still returns the data', async () => {
    const body = { data: { shop: { name: 'A' } }, extensions: { cost: { throttleStatus: { maximumAvailable: 2000, currentlyAvailable: 0, restoreRate: 1 } } } };
    const { client, sleeps } = harness(async () => json(body));
    const data = await client.graphql<{ shop: { name: string } }>('{ shop { name } }');
    assert.equal(data.shop.name, 'A');
    assert.deepEqual(sleeps, [10_000]);
  });

  it('an attempt that never answers is cut at requestTimeoutMs and the total attempts stay bounded', async () => {
    const started = Date.now();
    const { client, calls } = harness((_url, init) => new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(Object.assign(new Error('The operation was aborted'), { name: 'TimeoutError' })));
    }), 2, 60);
    const error = await rejects(client.graphql('{ shop { name } }'));
    assert.equal(error.code, 'API_UNAVAILABLE');
    assert.equal(calls(), 3);
    assert.ok(Date.now() - started < 2000, 'three 60 ms timeouts must not take seconds');
  });
});

describe('ShopifyClient · what a hostile or garbled answer does', () => {
  it('an HTML error page behind a 200 is MALFORMED_RESPONSE, not a thrown SyntaxError', async () => {
    const { client, calls } = harness(async () => new Response('<html>502 Bad Gateway</html>', { status: 200 }));
    const error = await rejects(client.graphql('{ shop { name } }'));
    assert.ok(error instanceof StoreDataError);
    assert.equal(error.code, 'MALFORMED_RESPONSE');
    assert.equal(calls(), 1);
  });

  it('JSON that is not an object (array, string, number, boolean; null is RE-002) never crashes the client', async () => {
    for (const raw of ['[]', '"x"', '42', 'true']) {
      const { client } = harness(async () => new Response(raw, { status: 200 }));
      try {
        await client.graphql('{ shop { name } }');
        assert.fail(`${raw} was accepted as data`);
      } catch (error) {
        assert.ok(error instanceof StoreDataError, `${raw}: ${String(error)}`);
        assert.equal((error as StoreDataError).code, 'MALFORMED_RESPONSE', raw);
      }
    }
  });

  it('data: null with no errors, and an empty body object, are MALFORMED_RESPONSE', async () => {
    for (const body of [{ data: null }, {}, { errors: [] }]) {
      const { client } = harness(async () => json(body));
      const error = await rejects(client.graphql('{ shop { name } }'));
      assert.equal(error.code, 'MALFORMED_RESPONSE', JSON.stringify(body));
    }
  });

  it('errors as a bare string / a number / an object do not crash the normaliser', async () => {
    for (const errors of ['Invalid API key or access token', 12, { message: 'x' }]) {
      const { client } = harness(async () => json({ errors, data: null }));
      try {
        await client.graphql('{ shop { name } }');
        assert.fail('accepted');
      } catch (error) {
        assert.ok(error instanceof StoreDataError, String(error));
      }
    }
  });

  it('partial GraphQL data alongside a non-throttle error is refused (the error wins, no half result)', async () => {
    const { client } = harness(async () => json({ data: { shop: { name: 'A' } }, errors: [{ message: 'Field x does not exist', extensions: { code: 'FIELD' } }] }));
    const error = await rejects(client.graphql('{ shop { name } }'));
    assert.equal(error.code, 'MALFORMED_RESPONSE');
  });

  it('the access token is sent only as a header, never in the URL, the body or an error message', async () => {
    let seenUrl = '';
    let seenBody = '';
    let seenHeaders: Record<string, string> = {};
    const { client } = harness(async (url, init) => {
      seenUrl = url; seenBody = init?.body ?? ''; seenHeaders = init?.headers ?? {};
      return new Response('nope', { status: 500 });
    }, 0);
    const error = await rejects(client.graphql('{ shop { name } }'));
    assert.equal(seenHeaders['X-Shopify-Access-Token'], 'shpat_qa_not_a_real_token');
    assert.ok(!seenUrl.includes('shpat_'));
    assert.ok(!seenBody.includes('shpat_'));
    assert.ok(!error.message.includes('shpat_'));
  });

  it('a network error message is surfaced, but a request that failed with a non-Error value still gives a clean error', async () => {
    const { client } = harness(async () => { throw 'string rejection'; }, 0);
    const error = await rejects(client.graphql('{ shop { name } }'));
    assert.equal(error.code, 'API_UNAVAILABLE');
    assert.match(error.message, /network error/);
  });
});

describe('ShopifyClient · the serialized queue', () => {
  it('one failed call does not poison the calls queued behind it', async () => {
    let n = 0;
    const { client } = harness(async () => {
      n += 1;
      if (n === 1) return new Response('{}', { status: 401 });
      return json({ data: { ok: true } });
    });
    const first = client.graphql('{ a }');
    const second = client.graphql<{ ok: boolean }>('{ b }');
    await assert.rejects(first, (error: StoreDataError) => error.code === 'TOKEN_REVOKED');
    assert.deepEqual(await second, { ok: true });
  });

  it('concurrent calls are issued one at a time, in order (never a burst past the cost bucket)', async () => {
    let inFlight = 0;
    let peak = 0;
    const order: string[] = [];
    const { client } = harness(async (_url, init) => {
      inFlight += 1; peak = Math.max(peak, inFlight);
      order.push((JSON.parse(init?.body ?? '{}') as { query: string }).query);
      await new Promise((resolve) => setTimeout(resolve, 5));
      inFlight -= 1;
      return json({ data: { ok: true } });
    });
    await Promise.all(['q1', 'q2', 'q3', 'q4'].map((q) => client.graphql(q)));
    assert.equal(peak, 1);
    assert.deepEqual(order, ['q1', 'q2', 'q3', 'q4']);
  });

  it('paginate surfaces a mid-walk failure instead of returning the pages read so far as if complete', async () => {
    let page = 0;
    const { client } = harness(async () => {
      page += 1;
      if (page === 2) return new Response('{}', { status: 401 });
      return json({ data: { products: { nodes: [{ id: page }], pageInfo: { hasNextPage: true, endCursor: `c${page}` } } } });
    });
    await assert.rejects(
      client.paginate<{ id: number }, { products: { nodes: Array<{ id: number }>; pageInfo: { hasNextPage: boolean; endCursor: string | null } } }>('q', (data) => data.products, 10),
      (error: StoreDataError) => error.code === 'TOKEN_REVOKED',
    );
  });
});
