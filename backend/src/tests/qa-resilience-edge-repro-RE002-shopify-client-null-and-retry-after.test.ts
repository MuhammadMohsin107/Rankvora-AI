// ─── REPRO RE-002: ShopifyClient mishandles a `null` JSON body and an unbounded / unparseable Retry-After ───
//
// REGRESSION TEST (failed before the fix). audit-engine/store-data/shopify-client.ts:
//   (a) line ~158: `const errors = normalizeErrors(body.errors)` dereferences the parsed body without checking it is an object.
//       A 200 whose body is the JSON text `null` throws a raw TypeError instead of StoreDataError(MALFORMED_RESPONSE), so the
//       caller sees a programming error (a 500 from routes that only map StoreDataError, "unknown error" in a failed audit job).
//   (b) line ~146: `Number(response.headers.get('Retry-After') ?? '2')` is passed to `Math.max(1000, retryAfter * 1000)` with no upper
//       bound. `Retry-After: 86400` makes ONE call sleep a day per attempt (3 attempts), holding an audit run / a Worker invocation.
//       An HTTP-date Retry-After (allowed by RFC 9110) or any non-number parses to NaN, `Math.max(1000, NaN)` is NaN and the sleep is
//       ~0 ms, so the "wait" turns into an immediate retry (still bounded by maxRetries, but it ignores the server's request).

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { ShopifyClient } from '../audit-engine/store-data/shopify-client.js';
import { StoreDataError } from '../audit-engine/store-data/types.js';

function make(fetchImpl: () => Promise<Response>, maxRetries = 3) {
  const sleeps: number[] = [];
  const client = new ShopifyClient({ shopDomain: 'qa.myshopify.com', accessToken: 't', maxRetries, fetchImpl: async () => fetchImpl(), sleepImpl: async (ms) => { sleeps.push(ms); } });
  return { client, sleeps };
}

describe('RE-002 ShopifyClient edge answers', () => {
  it('(a) a 200 whose JSON body is null is a StoreDataError, not a TypeError', async () => {
    const { client } = make(async () => new Response('null', { status: 200 }));
    await assert.rejects(client.graphql('{ shop { name } }'), (error: unknown) => error instanceof StoreDataError && error.code === 'MALFORMED_RESPONSE');
  });

  it('(b) Retry-After is capped: a day-long header never turns into a day-long sleep', async () => {
    const { client, sleeps } = make(async () => new Response('{}', { status: 429, headers: { 'Retry-After': '86400' } }), 1);
    await assert.rejects(client.graphql('{ shop { name } }'));
    for (const ms of sleeps) assert.ok(ms <= 60_000, `slept ${ms} ms on a single Retry-After`);
  });

  it('(b) an unparseable Retry-After (HTTP-date or text) still waits at least a second', async () => {
    for (const value of ['Wed, 21 Oct 2026 07:28:00 GMT', 'soon']) {
      const { client, sleeps } = make(async () => new Response('{}', { status: 429, headers: { 'Retry-After': value } }), 1);
      await assert.rejects(client.graphql('{ shop { name } }'));
      for (const ms of sleeps) assert.ok(Number.isFinite(ms) && ms >= 1000, `Retry-After "${value}" produced a ${ms} ms wait`);
    }
  });
});
