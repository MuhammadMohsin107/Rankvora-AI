// ─── REPRO IC-009: costly Shopify-backed actions have no rate limit (npm test) ─
// Expected to FAIL until fixed. POST /api/shopify/sync, POST /api/stores/current/refresh-from-shopify and
// POST /api/audits/run (routes/shopify.ts:47, routes/stores.ts, routes/audits.ts:15) chain no rateLimitMiddleware, while the
// comparable POST /api/link-scans has one (6 a minute, routes/link-scans.ts:22). Each of these spends the shop's
// shared Shopify API budget. Forty back-to-back requests from one caller are never answered with 429.
// Shopify is a local stand-in that refuses every call at once, so the requests fail fast; nothing leaves the machine.
import assert from 'node:assert/strict';
import { after, before, it } from 'node:test';
import { call, makeTenant, startApp, stopApp } from './helpers/qa-inventory-core.js';

const realFetch = globalThis.fetch;

before(startApp);
after(async () => {
  globalThis.fetch = realFetch;
  await stopApp();
});

/** The shop answers every call at once with 403, so each request fails fast without a real network call. */
function standInShopifyAlwaysForbidden(shop: string) {
  const previous = globalThis.fetch;
  globalThis.fetch = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
    if (url.hostname !== shop) return previous(input, init);
    return new Response(JSON.stringify({ errors: 'forbidden' }), { status: 403, headers: { 'Content-Type': 'application/json' } });
  }) as typeof fetch;
}

const ROUTES: Array<[string, string]> = [
  ['POST', '/api/shopify/sync'],
  ['POST', '/api/stores/current/refresh-from-shopify'],
  ['POST', '/api/audits/run'],
];

for (const [method, path] of ROUTES) {
  it(`IC-009 ${method} ${path} is rate limited per caller`, async () => {
    const t = await makeTenant('ic009');
    standInShopifyAlwaysForbidden(t.shop);
    const statuses: number[] = [];
    for (let i = 0; i < 40; i += 1) statuses.push((await call(path, { method, token: t.token() })).status);
    assert.ok(statuses.includes(429), `40 rapid calls were never limited: ${[...new Set(statuses)].join(',')}`);
  });
}
