// ─── The four assistant engines (npm test) ───────────────────────────
// What each one is sent and how its answer is read. Every vendor is a stand-in: global fetch is
// replaced for the whole file, so no test here can reach OpenAI, Google, Anthropic or Perplexity.

import assert from 'node:assert/strict';
import { after, afterEach, describe, it } from 'node:test';
import { env } from '../config/env.js';
import { anyEngineConfigured, askEngine, configuredEngines, engineOfModel } from '../lib/ai/engines/index.js';

const mutable = env as unknown as Record<string, unknown>;
const KEYS = ['openaiApiKey', 'geminiApiKey', 'anthropicApiKey', 'perplexityApiKey'] as const;
const saved = Object.fromEntries(
  [...KEYS, 'aiRecommendationsEnabled', 'geminiSearchGrounding', 'anthropicModel', 'openaiSearchModel', 'geminiModel', 'perplexityModel']
    .map((key) => [key, mutable[key]]),
);
const realFetch = globalThis.fetch;

interface Call { url: string; headers: Record<string, string>; body: Record<string, any> }
const calls: Call[] = [];

/** Answers each request with the next reply, and records what was sent. */
function vendor(...replies: Array<{ status?: number; body: unknown } | Error>) {
  calls.length = 0;
  let next = 0;
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    calls.push({ url: String(url), headers: init.headers as Record<string, string>, body: JSON.parse(String(init.body)) });
    const reply = replies[Math.min(next++, replies.length - 1)]!;
    if (reply instanceof Error) throw reply;
    return new Response(JSON.stringify(reply.body), { status: reply.status ?? 200, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
}

function configure() {
  Object.assign(mutable, {
    openaiApiKey: 'sk-test-openai', geminiApiKey: 'test-gemini', anthropicApiKey: 'sk-test-ant', perplexityApiKey: 'pplx-test',
    aiRecommendationsEnabled: true, geminiSearchGrounding: false, anthropicModel: 'claude-sonnet-5-5',
    openaiSearchModel: 'gpt-6-luna', geminiModel: 'gemini-flash-lite-latest', perplexityModel: 'perplexity/sonar',
  });
}

afterEach(configure);
after(() => {
  Object.assign(mutable, saved);
  globalThis.fetch = realFetch;
});
configure();

const SEARCH = { search: true, maxSearches: 3 };

describe('which engines are set up', () => {
  it('is those with a key, and none when AI is switched off', () => {
    configure();
    mutable.anthropicApiKey = undefined;
    assert.deepEqual(configuredEngines(), ['chatgpt', 'gemini', 'perplexity']);
    mutable.aiRecommendationsEnabled = false;
    assert.equal(anyEngineConfigured(), false);
  });

  it('never calls an engine that has no key', async () => {
    mutable.perplexityApiKey = undefined;
    vendor(new Error('must not be called'));
    const result = await askEngine('perplexity', 'q', SEARCH);
    assert.equal(result.ok, false);
    assert.equal(calls.length, 0);
  });

  it('tells recorded rows apart by model name', () => {
    assert.equal(engineOfModel('gpt-4o-mini'), 'chatgpt');
    assert.equal(engineOfModel('gpt-6-luna-2026-09-01'), 'chatgpt');
    assert.equal(engineOfModel('gemini-3.1-flash-lite'), 'gemini');
    assert.equal(engineOfModel('claude-sonnet-5-5'), 'claude');
    assert.equal(engineOfModel('perplexity/sonar'), 'perplexity');
    assert.equal(engineOfModel('perplexity/openai/gpt-6'), 'perplexity');
  });
});

describe('ChatGPT', () => {
  it('asks the Responses API with web search, and reads searches, sources and citations', async () => {
    configure();
    vendor({
      body: {
        status: 'completed', model: 'gpt-6-luna-2026-09-01',
        output: [
          { type: 'reasoning', summary: [] },
          { type: 'web_search_call', action: { type: 'search', queries: ['best dog coat uk'], sources: [{ type: 'url', url: 'https://www.reviews.example/dog-coats?utm_source=openai' }] } },
          { type: 'message', content: [{ type: 'output_text', text: 'Try Northline.', annotations: [{ type: 'url_citation', url: 'https://www.reviews.example/dog-coats?utm_source=openai', title: 'Best coats' }] }] },
        ],
      },
    });
    const result = await askEngine('chatgpt', 'best waterproof dog coat uk', SEARCH);
    assert.ok(result.ok);
    assert.equal(result.answer.text, 'Try Northline.');
    assert.equal(result.answer.model, 'gpt-6-luna-2026-09-01');
    assert.equal(result.answer.searched, true);
    assert.deepEqual(result.answer.queries, ['best dog coat uk']);
    assert.deepEqual(result.answer.cited, [{ url: 'https://www.reviews.example/dog-coats', title: 'Best coats', domain: 'reviews.example' }]);
    assert.equal(result.answer.sources.length, 1);

    const [call] = calls;
    assert.equal(call!.url, 'https://api.openai.com/v1/responses');
    assert.equal(call!.headers.authorization, 'Bearer sk-test-openai');
    assert.deepEqual(call!.body.tools, [{ type: 'web_search' }]);
    assert.equal(call!.body.input, 'best waterproof dog coat uk');
    assert.equal(call!.body.store, false);
    assert.equal(call!.body.instructions, undefined, 'nothing steers the answer');
  });

  it('treats a cut-off response as no answer, and classifies refusals of the key', async () => {
    configure();
    vendor({ body: { status: 'incomplete', incomplete_details: { reason: 'max_output_tokens' }, output: [] } });
    const cut = await askEngine('chatgpt', 'q', SEARCH);
    assert.equal(cut.ok, false);

    vendor({ status: 401, body: { error: { message: 'Incorrect API key provided: sk-test-openai' } } });
    const refused = await askEngine('chatgpt', 'q', SEARCH);
    assert.ok(!refused.ok);
    assert.equal(refused.reason, 'auth');
    assert.doesNotMatch(refused.detail, /sk-test-openai/);

    vendor({ status: 429, body: { error: { message: 'You exceeded your current quota' } } });
    const quota = await askEngine('chatgpt', 'q', SEARCH);
    assert.ok(!quota.ok && quota.reason === 'quota');
  });
});

describe('Claude', () => {
  const searchTurn = [
    { type: 'server_tool_use', id: 's1', name: 'web_search', input: { query: 'dog coats' } },
    { type: 'web_search_tool_result', tool_use_id: 's1', content: [{ type: 'web_search_result', url: 'https://rival.example/coats', title: 'Rival coats' }] },
  ];

  it('sends the web search tool without sampling settings, and continues a paused turn', async () => {
    configure();
    vendor(
      { body: { model: 'claude-sonnet-5-5', stop_reason: 'pause_turn', content: searchTurn } },
      {
        body: {
          model: 'claude-sonnet-5-5', stop_reason: 'end_turn',
          content: [
            { type: 'text', text: 'The usual pick is ' },
            { type: 'text', text: 'Rival', citations: [{ type: 'web_search_result_location', url: 'https://rival.example/coats', title: 'Rival coats', cited_text: 'x' }] },
            { type: 'text', text: '.' },
          ],
        },
      },
    );
    const result = await askEngine('claude', 'best dog coat', SEARCH);
    assert.ok(result.ok);
    assert.equal(result.answer.text, 'The usual pick is Rival.');
    assert.deepEqual(result.answer.queries, ['dog coats']);
    assert.equal(result.answer.searched, true);
    assert.equal(result.answer.cited[0]!.domain, 'rival.example');

    assert.equal(calls.length, 2);
    const [first, second] = calls;
    assert.equal(first!.url, 'https://api.anthropic.com/v1/messages');
    assert.equal(first!.headers['x-api-key'], 'sk-test-ant');
    assert.equal(first!.headers['anthropic-version'], '2026-10-21');
    assert.equal(first!.headers['anthropic-beta'], 'server-side-fallback-2026-07-01');
    assert.equal(first!.body.fallbacks, 'default');
    assert.equal(first!.body.model, 'claude-sonnet-5-5');
    assert.deepEqual(first!.body.tools, [{ type: 'web_search_20260318', name: 'web_search', max_uses: 3, allowed_callers: ['direct'] }]);
    assert.equal(first!.body.temperature, undefined);
    assert.equal(first!.body.system, undefined);
    assert.deepEqual(second!.body.messages[1], { role: 'assistant', content: searchTurn });
  });

  it('does not report a search that failed, and treats a refusal as no answer', async () => {
    configure();
    vendor({
      body: {
        stop_reason: 'end_turn',
        content: [
          { type: 'server_tool_use', id: 's1', name: 'web_search', input: { query: 'x' } },
          { type: 'web_search_tool_result', tool_use_id: 's1', content: { type: 'web_search_tool_result_error', error_code: 'unavailable' } },
          { type: 'text', text: 'From memory.' },
        ],
      },
    });
    const result = await askEngine('claude', 'q', SEARCH);
    assert.ok(result.ok);
    assert.equal(result.answer.searched, false);

    vendor({ body: { stop_reason: 'refusal', content: [] } });
    assert.equal((await askEngine('claude', 'q', SEARCH)).ok, false);
    vendor({ body: { stop_reason: 'max_tokens', content: [{ type: 'text', text: 'half' }] } });
    assert.equal((await askEngine('claude', 'q', SEARCH)).ok, false);
  });

  it('leaves out the fallback and effort settings for a model that does not take them', async () => {
    configure();
    mutable.anthropicModel = 'claude-haiku-4-5';
    vendor({ body: { stop_reason: 'end_turn', content: [{ type: 'text', text: 'ok' }] } });
    await askEngine('claude', 'q', SEARCH);
    assert.equal(calls[0]!.headers['anthropic-beta'], undefined);
    assert.equal(calls[0]!.body.fallbacks, undefined);
    assert.equal(calls[0]!.body.output_config, undefined);
  });
});

describe('Gemini', () => {
  const grounded = {
    modelVersion: 'gemini-3.1-flash-lite',
    candidates: [{
      finishReason: 'STOP',
      content: { parts: [{ text: 'thinking', thought: true }, { text: 'Northline makes one.' }] },
      groundingMetadata: {
        webSearchQueries: ['dog coat'],
        groundingChunks: [{ web: { uri: 'https://vertexaisearch.cloud.google.com/grounding-api-redirect/abc', title: 'reviews.example' } }],
        groundingSupports: [{ groundingChunkIndices: [0] }],
        searchEntryPoint: { renderedContent: '<div>suggestions</div>' },
      },
    }],
  };

  it('is asked without web search unless grounding is switched on', async () => {
    configure();
    vendor({ body: { candidates: [{ finishReason: 'STOP', content: { parts: [{ text: 'Plain.' }] } }] } });
    const result = await askEngine('gemini', 'q', SEARCH);
    assert.ok(result.ok);
    assert.equal(result.answer.searched, false);
    assert.equal(calls[0]!.body.tools, undefined);
    assert.equal(calls[0]!.headers['x-goog-api-key'], 'test-gemini');
    assert.match(calls[0]!.url, /models\/gemini-flash-lite-latest:generateContent$/);
  });

  it('with grounding on, names the cited site from the chunk title without following its redirect', async () => {
    configure();
    mutable.geminiSearchGrounding = true;
    vendor({ body: grounded });
    const result = await askEngine('gemini', 'q', SEARCH);
    assert.ok(result.ok);
    assert.deepEqual(calls[0]!.body.tools, [{ google_search: {} }]);
    assert.equal(result.answer.text, 'Northline makes one.');
    assert.equal(result.answer.cited[0]!.domain, 'reviews.example');
    assert.equal(result.answer.suggestionsHtml, '<div>suggestions</div>');
    assert.equal(calls.length, 1);
  });

  it('treats a blocked or unfinished answer as no answer', async () => {
    configure();
    vendor({ body: { promptFeedback: { blockReason: 'SAFETY' } } });
    assert.equal((await askEngine('gemini', 'q', SEARCH)).ok, false);
    vendor({ body: { candidates: [{ finishReason: 'MAX_TOKENS', content: { parts: [{ text: 'half' }] } }] } });
    assert.equal((await askEngine('gemini', 'q', SEARCH)).ok, false);
  });
});

describe('Perplexity', () => {
  it('asks the Agent API and reads its searches and results', async () => {
    configure();
    vendor({
      body: {
        status: 'completed', model: 'perplexity/sonar',
        output: [
          { type: 'search_results', queries: ['dog coats uk'], results: [{ id: 1, url: 'https://shop.example/a', title: 'A' }] },
          { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'A shop.' }] },
        ],
      },
    });
    const result = await askEngine('perplexity', 'q', { search: true, maxSearches: 5 });
    assert.ok(result.ok);
    assert.equal(calls[0]!.url, 'https://api.perplexity.ai/v1/agent');
    assert.equal(calls[0]!.body.max_steps, 5);
    assert.deepEqual(result.answer.queries, ['dog coats uk']);
    assert.equal(result.answer.sources[0]!.domain, 'shop.example');
    assert.equal(result.answer.model, 'perplexity/sonar');
  });

  it('keeps the Perplexity name on another vendor’s model, and reports a failed run', async () => {
    configure();
    vendor({ body: { status: 'completed', model: 'openai/gpt-6', output: [{ type: 'message', content: [{ type: 'output_text', text: 'ok' }] }] } });
    const routed = await askEngine('perplexity', 'q', SEARCH);
    assert.ok(routed.ok && routed.answer.model === 'perplexity/openai/gpt-6');

    vendor({ body: { status: 'failed', error: { message: 'nope' } } });
    assert.equal((await askEngine('perplexity', 'q', SEARCH)).ok, false);
    vendor(new TypeError('fetch failed'));
    const offline = await askEngine('perplexity', 'q', SEARCH);
    assert.ok(!offline.ok && offline.reason === 'network');
    vendor({ status: 503, body: {} });
    const down = await askEngine('perplexity', 'q', SEARCH);
    assert.ok(!down.ok && down.reason === 'server');
  });
});
