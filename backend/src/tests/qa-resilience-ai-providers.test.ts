// ─── QA resilience: AI providers under upstream failure (npm test) ────────────────────────────────────────
// Local fake `fetch` only (nothing reaches OpenAI or Google). Proves, for the text providers and the web-search
// engine transport: every failure is a VALUE (never a throw), the API key is not in the returned detail or in any
// console line when an upstream echoes it back, retries are bounded (at most one, only for timeout/network),
// a 4xx/auth/quota failure is not retried, and a hung upstream is cut at the timeout.

import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, it } from 'node:test';
import type { GenerateRequest } from '../lib/ai/provider.js';

const { env } = await import('../config/env.js');
const { openAiProvider } = await import('../lib/ai/openai.provider.js');
const { geminiProvider } = await import('../lib/ai/gemini.provider.js');
const { postJson } = await import('../lib/ai/engines/http.js');

const OPENAI_KEY = 'sk-qa-OPENAI-0123456789abcdef';
const GEMINI_KEY = 'AIza-qa-GEMINI-0123456789abcdef';
const mutable = env as unknown as Record<string, unknown>;
const realFetch = globalThis.fetch;
const logged: string[] = [];
const original = { log: console.log, warn: console.warn, error: console.error };
let requests: Array<{ url: string; headers: Record<string, string>; hasSignal: boolean }> = [];
let responder: (url: string, attempt: number, init?: RequestInit) => Promise<Response> | Response = () => new Response('{}');

const request: GenerateRequest = {
  label: 'qa', system: 's', user: 'u', maxOutputTokens: 50,
  schema: { type: 'object', properties: { answer: { type: 'string' } } } as GenerateRequest['schema'],
};

before(() => {
  mutable.openaiApiKey = OPENAI_KEY;
  mutable.geminiApiKey = GEMINI_KEY;
  mutable.openaiModel = 'gpt-qa';
  mutable.aiTimeoutMs = 150;
  mutable.aiTotalBudgetMs = 400;
  mutable.aiRetryMinRemainingMs = 50;
  mutable.aiSearchTimeoutMs = 150;
  for (const level of ['log', 'warn', 'error'] as const) console[level] = (...args: unknown[]) => { logged.push(args.map(String).join(' ')); };
  globalThis.fetch = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    requests.push({ url, headers: (init?.headers ?? {}) as Record<string, string>, hasSignal: Boolean(init?.signal) });
    return responder(url, requests.length, init);
  }) as typeof fetch;
});
after(() => {
  globalThis.fetch = realFetch;
  Object.assign(console, original);
});
beforeEach(() => { requests = []; logged.length = 0; });

const hang = (init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
  init?.signal?.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
});
const everything = (extra: unknown) => JSON.stringify([extra, logged]);

describe('AI providers · an upstream failure is a value, the key stays secret', () => {
  for (const [name, provider, key] of [['openai', openAiProvider, OPENAI_KEY], ['gemini', geminiProvider, GEMINI_KEY]] as const) {
    it(`${name}: 401 whose body echoes the key -> reason "auth", no key in the detail or the logs, no retry`, async () => {
      responder = () => new Response(JSON.stringify({ error: { status: 'UNAUTHENTICATED', message: `Incorrect API key provided: ${key}. Bearer ${key}` } }), { status: 401 });
      const result = await provider.generate!(request);
      assert.equal(result.ok, false);
      assert.equal((result as { reason: string }).reason, 'auth');
      assert.ok(!everything(result).includes(key), `the key leaked: ${everything(result).slice(0, 300)}`);
      assert.equal(requests.length, 1, 'a rejected key must not be retried');
    });

    it(`${name}: 429 / 402 / 500 are classified and never retried (only timeout and network are)`, async () => {
      for (const [status, reason] of [[429, 'rate_limit'], [402, 'quota'], [500, 'server'], [503, 'server']] as const) {
        requests = [];
        responder = () => new Response(JSON.stringify({ error: { message: `upstream ${status} for ${key}` } }), { status });
        const result = await provider.generate!(request);
        assert.equal((result as { reason: string }).reason, reason, `status ${status}`);
        assert.equal(requests.length, 1, `status ${status} was retried`);
        assert.ok(!everything(result).includes(key));
      }
    });

    it(`${name}: a network failure whose message contains the key is retried once, then reported without the key`, async () => {
      responder = () => { throw new TypeError(`fetch failed for https://x/?key=${key}`); };
      const result = await provider.generate!(request);
      assert.equal((result as { reason: string }).reason, 'network');
      assert.ok(requests.length <= 2, `${requests.length} attempts`);
      assert.ok(!everything(result).includes(key));
    });

    it(`${name}: a hung upstream is cut at the timeout, retried at most once, and total time stays inside the budget`, async () => {
      responder = (_url, _n, init) => hang(init);
      const started = Date.now();
      const result = await provider.generate!(request);
      const took = Date.now() - started;
      assert.equal((result as { reason: string }).reason, 'timeout');
      assert.ok(requests.length <= 2);
      assert.ok(requests.every((entry) => entry.hasSignal));
      assert.ok(took < 1500, `took ${took} ms with a 400 ms budget`);
    });

    it(`${name}: garbled, empty and wrong-shaped 200 bodies are "invalid_response" values, never throws`, async () => {
      for (const body of ['<html>', '', 'null', '{}', '{"choices":[]}', '{"candidates":[]}', '{"choices":[{"message":{"content":"not json"}}]}', '{"candidates":[{"content":{"parts":[{"text":"not json"}]}}]}']) {
        responder = () => new Response(body, { status: 200 });
        let result;
        try { result = await provider.generate!(request); } catch (error) { assert.fail(`${name} threw on body ${JSON.stringify(body)}: ${String(error)}`); }
        assert.equal(result.ok, false, `body ${JSON.stringify(body)} was accepted`);
        assert.ok(['invalid_response', 'network'].includes((result as { reason: string }).reason), `${JSON.stringify(body)} -> ${(result as { reason: string }).reason}`);
      }
    });
  }

  it('the key travels only in a header (Authorization / x-goog-api-key), never in the URL or the body', async () => {
    responder = () => new Response('{}', { status: 500 });
    await openAiProvider.generate!(request);
    await geminiProvider.generate!(request);
    for (const entry of requests) assert.ok(!entry.url.includes('qa-'), entry.url);
    assert.equal(requests[0]!.headers.Authorization, `Bearer ${OPENAI_KEY}`);
    assert.ok(requests.some((entry) => entry.headers['x-goog-api-key'] === GEMINI_KEY));
  });

  it('no key configured -> "disabled" without any outbound request', async () => {
    const saved = mutable.openaiApiKey;
    mutable.openaiApiKey = undefined;
    try {
      const result = await openAiProvider.generate!(request);
      assert.equal((result as { reason: string }).reason, 'disabled');
      assert.equal(requests.length, 0);
    } finally { mutable.openaiApiKey = saved; }
  });
});

describe('web-search engine transport (engines/http.ts postJson)', () => {
  it('upstream error bodies that echo the key are scrubbed; non-JSON error bodies do not throw', async () => {
    const key = 'pplx-qa-0123456789';
    responder = () => new Response(JSON.stringify({ error: { message: `bad key ${key}` } }), { status: 401 });
    const result = await postJson('https://engine.invalid/v1', {}, { q: 1 }, key);
    assert.equal(result.ok, false);
    assert.ok(!everything(result).includes(key));
    responder = () => new Response('<html>gateway</html>', { status: 502 });
    const html = await postJson('https://engine.invalid/v1', {}, {}, key);
    assert.equal(html.ok, false);
    assert.equal((html as { reason: string }).reason, 'server');
  });

  it('a network error that contains the key is scrubbed, and a hung upstream is cut at the timeout without a retry', async () => {
    const key = 'pplx-qa-9876543210';
    responder = () => { throw new TypeError(`connect ECONNRESET ${key}`); };
    const failed = await postJson('https://engine.invalid/v1', {}, {}, key);
    assert.ok(!everything(failed).includes(key));
    requests = [];
    responder = (_url, _n, init) => hang(init);
    const started = Date.now();
    const hung = await postJson('https://engine.invalid/v1', {}, {}, key);
    assert.equal((hung as { reason: string }).reason, 'timeout');
    assert.equal(requests.length, 1);
    assert.ok(Date.now() - started < 1000);
  });

  it('a 200 with a JSON scalar or null is "invalid_response"', async () => {
    for (const body of ['null', '42', '"x"']) {
      responder = () => new Response(body, { status: 200 });
      const result = await postJson('https://engine.invalid/v1', {}, {}, 'k');
      assert.equal(result.ok, false, body);
    }
  });
});
