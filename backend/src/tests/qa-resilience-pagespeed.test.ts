// ─── QA resilience: PageSpeed Insights failures through POST /api/pagespeed/run (npm test) ──────────────────────────
// The REAL app over HTTP, Google answered by a local fake `fetch` (any other host is refused). Proves each upstream failure — network error,
// 429, 5xx with an HTML body, 200 with a non-JSON body, 200 with no Lighthouse result, a JSON `null` — is a clean 502 PAGESPEED_RUN_FAILED
// with a human sentence, never a 500; that the upstream's own text (which can echo the API key) never reaches the caller; that every
// request to Google carries a timeout signal; and that status stays readable.

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { call, makeTenant, startApp, stopApp, type Tenant } from './helpers/qa-inventory-core.js';


let mode = 'net';
let tenant: Tenant;
const requests: Array<{ url: string; hasSignal: boolean }> = [];

before(async () => {
  await startApp();
  const blocking = globalThis.fetch;
  globalThis.fetch = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
    if (url.hostname !== 'www.googleapis.com' || !url.pathname.includes('pagespeedonline')) return blocking(input, init);
    requests.push({ url: url.href, hasSignal: Boolean(init?.signal) });
    if (mode === 'net') throw new TypeError(`fetch failed ${url.search}`);
    if (mode === '429') return new Response('{"error":{"code":429,"status":"RESOURCE_EXHAUSTED","message":"Quota exceeded for key=AIzaSyQA-SECRET-KEY"}}', { status: 429 });
    if (mode === '500') return new Response('<html>upstream exploded AIzaSyQA-SECRET-KEY</html>', { status: 500 });
    if (mode === 'garbled') return new Response('not json at all', { status: 200 });
    if (mode === 'empty') return new Response('{}', { status: 200 });
    return new Response('null', { status: 200 });
  }) as typeof fetch;
  tenant = await makeTenant('pagespeed');
});
after(async () => { await stopApp(); });

describe('PageSpeed Insights failing upstream', () => {
  for (const failure of ['net', '429', '500', 'garbled', 'empty', 'null']) {
    it(`${failure}: 502 PAGESPEED_RUN_FAILED, a readable sentence, no upstream text or key, a timeout on every request`, async () => {
      mode = failure;
      requests.length = 0;
      const reply = await call('/api/pagespeed/run', { method: 'POST', token: tenant.token() });
      assert.equal(reply.status, 502, `${reply.status} ${reply.text.slice(0, 160)}`);
      assert.equal(reply.json.code, 'PAGESPEED_RUN_FAILED');
      assert.ok(typeof reply.json.error === 'string' && reply.json.error.length > 20);
      assert.doesNotMatch(reply.text, /AIzaSy|<html|RESOURCE_EXHAUSTED|key=/);
      assert.ok(requests.length >= 1 && requests.length <= 2, `${requests.length} Google requests for one run`);
      assert.ok(requests.every((entry) => entry.hasSignal), 'a Google request without a timeout');
    });
  }

  it('a failed run is not retried in a loop: three consecutive failures cost at most two upstream calls each', async () => {
    mode = '500';
    requests.length = 0;
    for (let i = 0; i < 3; i += 1) await call('/api/pagespeed/run', { method: 'POST', token: tenant.token() });
    assert.ok(requests.length <= 6, `${requests.length} upstream calls`);
  });

  it('status is still readable and honest after the failures (nothing invented)', async () => {
    const reply = await call('/api/pagespeed/status', { token: tenant.token() });
    assert.equal(reply.status, 200, reply.text.slice(0, 200));
    assert.doesNotMatch(reply.text, /"score":\s*\d/);
  });
});
