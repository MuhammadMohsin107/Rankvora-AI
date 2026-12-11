// ─── AI visibility: sweep, matrix, sentiment, fan-out, competitors (npm test) ──
// Runs on the in-memory database built from the D1 migration, against stand-ins for every assistant
// and website: global fetch is replaced for the whole file, and anything it does not recognise fails
// the test rather than leaving the machine.

import assert from 'node:assert/strict';
import { after, beforeEach, describe, it } from 'node:test';
import jwt from 'jsonwebtoken';
import './helpers/database.js';
import { and, eq } from 'drizzle-orm';
import { env } from '../config/env.js';
import { db } from '../db/client.js';
import { insertReturning } from '../db/returning.js';
import { onboardingState, promptChecks, promptQueries, shopifyConnections, stores, users } from '../db/schema.js';
import { pageGroup } from '../lib/page-groups.js';
import { competitorTerm } from '../lib/competitor-term.js';
import { activeEngines, saveSelectedEngines } from '../services/ai-engines.service.js';
import { getVisibility } from '../services/ai-visibility.service.js';
import { getSentiment, readAnalysis, runSentiment } from '../services/brand-sentiment.service.js';
import { addCompetitor, listCompetitors, normalizeDomain, removeCompetitor, updateCompetitor } from '../services/competitor.service.js';
import { readableText, runPromptSweep } from '../services/prompt-tracking.service.js';
import { getFanouts, runFanout } from '../services/query-fanout.service.js';
import { readSiteFacts } from '../services/site-facts.service.js';

const mutable = env as unknown as Record<string, unknown>;
const SETTINGS = [
  'openaiApiKey', 'geminiApiKey', 'anthropicApiKey', 'perplexityApiKey', 'aiRecommendationsEnabled', 'aiProvider',
  'geminiSearchGrounding', 'anthropicModel', 'openaiSearchModel', 'openaiModel', 'perplexityModel',
];
const saved = Object.fromEntries(SETTINGS.map((key) => [key, mutable[key]]));
const realFetch = globalThis.fetch;

type Reply = Response | { status?: number; body: unknown };
/** Replies by the start of the address. */
let routes: Array<[string, (url: string, init: RequestInit) => Reply]> = [];
const requested: string[] = [];

globalThis.fetch = (async (input: string | URL, init: RequestInit = {}) => {
  const url = String(input);
  requested.push(url);
  const route = routes.find(([prefix]) => url.startsWith(prefix));
  if (!route) throw new Error(`unexpected request in a test: ${url}`);
  const reply = route[1](url, init);
  return reply instanceof Response
    ? reply
    : new Response(JSON.stringify(reply.body), { status: reply.status ?? 200, headers: { 'content-type': 'application/json' } });
}) as typeof fetch;

const OPENAI = 'https://api.openai.com/v1/responses';
const CLASSIFIER = 'https://api.openai.com/v1/chat/completions';
const CLAUDE = 'https://api.anthropic.com/v1/messages';

const chatgptSays = (text: string, cited: string[] = [], queries = ['a search']) => () => ({
  body: {
    status: 'completed', model: 'gpt-6-luna',
    output: [
      { type: 'web_search_call', action: { type: 'search', queries, sources: cited.map((url) => ({ type: 'url', url })) } },
      { type: 'message', content: [{ type: 'output_text', text, annotations: cited.map((url) => ({ type: 'url_citation', url, title: 't' })) }] },
    ],
  },
});
const claudeSays = (text: string) => () => ({ body: { model: 'claude-sonnet-5-5', stop_reason: 'end_turn', content: [{ type: 'text', text }] } });

beforeEach(() => {
  Object.assign(mutable, {
    openaiApiKey: 'sk-test-openai', geminiApiKey: undefined, anthropicApiKey: 'sk-test-ant', perplexityApiKey: undefined,
    aiRecommendationsEnabled: true, aiProvider: 'openai', geminiSearchGrounding: false, anthropicModel: 'claude-sonnet-5-5',
    openaiSearchModel: 'gpt-6-luna', openaiModel: 'gpt-6-luna', perplexityModel: 'perplexity/sonar',
  });
  routes = [];
  requested.length = 0;
});
after(() => {
  Object.assign(mutable, saved);
  globalThis.fetch = realFetch;
});

let counter = 0;
async function makeStore(questions: string[] = []) {
  counter += 1;
  const user = await insertReturning(users, { fullName: 'Test', email: `visibility${counter}@example.com` });
  const store = await insertReturning(stores, {
    ownerId: user.id, workspaceName: 'W', name: 'Northline', url: `https://northline${counter}.example`, platform: 'Shopify',
    industry: 'x', country: 'GB', timezone: 'UTC', currency: 'GBP',
  });
  const queries = [];
  for (const query of questions) queries.push(await insertReturning(promptQueries, { storeId: store.id, query, brandTerm: 'Northline' }));
  return { user, store, queries };
}
const rowsOf = (storeId: number) => db.select().from(promptChecks).where(eq(promptChecks.storeId, storeId));
const code = (expected: string) => (error: unknown) => (error as { code?: string }).code === expected;

describe('which engines a store asks', () => {
  it('is the app’s own vendor until the merchant chooses, and only ones that are set up', async () => {
    const { store } = await makeStore();
    assert.deepEqual(await activeEngines(store.id), ['chatgpt']);
    await assert.rejects(saveSelectedEngines(store.id, ['perplexity']), code('ENGINE_NOT_CONFIGURED'));
    await saveSelectedEngines(store.id, ['claude', 'chatgpt']);
    assert.deepEqual(await activeEngines(store.id), ['chatgpt', 'claude']);
    mutable.anthropicApiKey = undefined;
    assert.deepEqual(await activeEngines(store.id), ['chatgpt']);
  });
});

describe('the prompt sweep', () => {
  it('asks every question of every chosen engine and records nothing for a failed call', async () => {
    const { store } = await makeStore(['best coat', 'best lead']);
    await saveSelectedEngines(store.id, ['chatgpt', 'claude']);
    await db.insert(onboardingState).values({ storeId: store.id, competitorDomains: ['rivalco.example'] });
    routes = [[OPENAI, chatgptSays('Rivalco is popular, and so is Northline.')], [CLAUDE, () => ({ status: 529, body: {} })]];

    const result = await runPromptSweep(store.id);
    assert.equal(result.checked, 2);
    assert.equal(result.mentioned, 2);
    assert.equal(result.skipped, 0);
    assert.deepEqual(result.failures.map((failure) => failure.engine), ['claude', 'claude']);
    assert.match(result.failures[0]!.detail, /^Claude: /);

    const rows = await rowsOf(store.id);
    assert.equal(rows.length, 2);
    assert.ok(rows.every((row) => row.model === 'gpt-6-luna' && row.brandRank === 2 && row.brandsNamed === 2));
  });

  it('stops at its cap and asks the pairs it left out first next time', async () => {
    const { store, queries } = await makeStore(['q one', 'q two']);
    await saveSelectedEngines(store.id, ['chatgpt', 'claude']);
    routes = [[OPENAI, chatgptSays('Nothing.')], [CLAUDE, claudeSays('Nothing.')]];

    const first = await runPromptSweep(store.id, { maxCalls: 2 });
    assert.deepEqual([first.checked, first.skipped], [2, 2]);
    await runPromptSweep(store.id, { maxCalls: 2 });
    const pairs = (await rowsOf(store.id)).map((row) => `${row.queryId}:${row.model}`).sort();
    assert.deepEqual(pairs, queries.flatMap((query) => [`${query.id}:claude-sonnet-5-5`, `${query.id}:gpt-6-luna`]).sort());
  });

  it('starts no call after its time budget', async () => {
    const { store } = await makeStore(['q one']);
    const result = await runPromptSweep(store.id, { budgetMs: 0 });
    assert.deepEqual([result.checked, result.skipped], [0, 1]);
    assert.equal(requested.length, 0);
  });

  it('runs only pairs that belong to the store and its engines', async () => {
    const mine = await makeStore(['mine']);
    const theirs = await makeStore(['theirs']);
    await assert.rejects(runPromptSweep(mine.store.id, { pairs: [{ queryId: theirs.queries[0]!.id, engine: 'chatgpt' }] }), code('PAIR_NOT_TRACKED'));
    await assert.rejects(runPromptSweep(mine.store.id, { pairs: [{ queryId: mine.queries[0]!.id, engine: 'claude' }] }), code('PAIR_NOT_TRACKED'));
    assert.equal(requested.length, 0);
  });

  it('refuses, without calling anyone, when no engine has a key', async () => {
    const { store } = await makeStore(['q']);
    Object.assign(mutable, { openaiApiKey: undefined, anthropicApiKey: undefined });
    await assert.rejects(runPromptSweep(store.id), code('AI_NOT_CONFIGURED'));
    assert.equal(requested.length, 0);
  });

  it('does not count a name hidden inside a link address', () => {
    assert.doesNotMatch(readableText('See [this guide](https://x.example/northline-alternatives).'), /northline/i);
  });
});

describe('the engine-by-engine view', () => {
  it('gives each engine its own rate and counts a competitor only since it was listed', async () => {
    const { store, queries } = await makeStore(['best coat']);
    await saveSelectedEngines(store.id, ['chatgpt', 'claude']);
    const row = (model: string, mentioned: boolean, competitors: Array<{ term: string; position: number }>, ageDays: number) =>
      db.insert(promptChecks).values({
        queryId: queries[0]!.id, storeId: store.id, model, mentioned, mentionContext: mentioned ? 'Northline' : null,
        mentionPosition: mentioned ? '0.5000' : null, brandRank: mentioned ? 2 : null, brandsNamed: competitors.length + (mentioned ? 1 : 0),
        competitorsNamed: competitors, checkedAt: new Date(Date.now() - ageDays * 86_400_000),
      });
    await row('gpt-4o-mini', false, [], 30); // before the competitor was listed
    await addCompetitor(store, 'rivalco.example');
    await row('gpt-6-luna', true, [{ term: 'rivalco', position: 0.1 }], 0);
    await row('claude-sonnet-5-5', false, [{ term: 'rivalco', position: 0.2 }], 0);

    const view = await getVisibility(store.id, 90);
    const engine = (id: string) => view.engines.find((entry) => entry.id === id)!;
    assert.deepEqual([engine('chatgpt').samples, engine('chatgpt').rate], [2, 0.5]);
    assert.deepEqual([engine('claude').samples, engine('claude').rate], [1, 0]);
    assert.deepEqual([engine('gemini').configured, engine('gemini').rate], [false, null]);
    assert.deepEqual(view.questions[0]!.cells.map((cell) => [cell.engine, cell.samples]), [['chatgpt', 2], ['claude', 1]]);
    assert.deepEqual(view.questions[0]!.cells[1]!.latest!.competitors, ['rivalco']);

    const [rival] = view.competitors;
    assert.deepEqual([rival!.answers, rival!.named, rival!.namedWithoutYou, rival!.aheadOfYou, rival!.youNamed], [2, 2, 1, 1, 1]);
    assert.deepEqual(rival!.byEngine, { chatgpt: { answers: 1, named: 1 }, claude: { answers: 1, named: 1 } });
    assert.deepEqual([view.caps.callsPerRound, view.caps.batchSize], [2, 4]);
  });
});

describe('brand sentiment', () => {
  const reading = { knows: 'yes', tone: 'mixed', summary: 'Known for coats.', praised: ['warm'], concerns: ['slow delivery'], claimsToCheck: [{ claim: 'Founded in 1990', reason: 'specific date' }] };
  const classifier = () => ({ body: { choices: [{ message: { content: JSON.stringify(reading) } }] } });

  it('keeps each answer with its reading and lists the engines that failed', async () => {
    const { store } = await makeStore();
    await saveSelectedEngines(store.id, ['chatgpt', 'claude']);
    routes = [[OPENAI, chatgptSays('Northline makes warm coats.')], [CLASSIFIER, classifier], [CLAUDE, () => ({ status: 401, body: {} })]];

    const page = await runSentiment(store);
    assert.equal(page.runs.length, 1);
    const run = page.runs[0]!;
    assert.equal(run.results[0]!.analysis!.tone, 'mixed');
    assert.deepEqual(run.results[0]!.analysis!.claims, [{ claim: 'Founded in 1990', why: 'specific date' }]);
    assert.deepEqual(run.failures.map((failure) => failure.engine), ['claude']);
    assert.equal((await getSentiment(store)).runs.length, 1);
  });

  it('saves nothing when no engine answers, and asks nobody when nothing can read the answers', async () => {
    const { store } = await makeStore();
    routes = [[OPENAI, () => ({ status: 500, body: {} })]];
    await assert.rejects(runSentiment(store), code('ENGINES_FAILED'));
    assert.equal((await getSentiment(store)).runs.length, 0);

    Object.assign(mutable, { openaiApiKey: undefined, aiProvider: 'openai' });
    await saveSelectedEngines(store.id, ['claude']);
    requested.length = 0;
    await assert.rejects(runSentiment(store), code('CLASSIFIER_NOT_CONFIGURED'));
    assert.equal(requested.length, 0);
  });

  it('rejects a reading that is not the shape asked for', () => {
    assert.equal(readAnalysis({ tone: 'glowing', knows: 'yes' }), null);
    assert.equal(readAnalysis(null), null);
  });
});

describe('query fan-out', () => {
  it('lists searches and pages by kind, says who was named, and saves it', async () => {
    const { store } = await makeStore();
    await addCompetitor(store, 'rivalco.example');
    const own = new URL(store.url).hostname;
    routes = [[OPENAI, chatgptSays('Rivalco and others.', ['https://rivalco.example/coats', 'https://www.reddit.com/r/dogs', `https://${own}/coats`, 'https://www.amazon.co.uk/dp/1'], ['dog coat uk', 'waterproof dog coat'])]];

    const analysis = await runFanout(store, 'best waterproof dog coat', 'chatgpt');
    assert.deepEqual(analysis.queries, ['dog coat uk', 'waterproof dog coat']);
    assert.deepEqual(analysis.pages.map((page) => page.group), ['competitor', 'community', 'store', 'marketplace']);
    assert.deepEqual([analysis.store.named, analysis.store.cited], [false, true]);
    assert.deepEqual(analysis.competitors, [{ domain: 'rivalco.example', named: true, cited: true }]);
    assert.ok(analysis.actions.some((action) => /your brand was not named/.test(action)));
    assert.ok(analysis.actions.some((action) => /Marketplace listings/.test(action)));
    assert.equal((await getFanouts(store)).analyses[0]!.id, analysis.id);
  });

  it('refuses an engine that cannot search, and saves nothing when the call fails', async () => {
    const { store } = await makeStore();
    mutable.geminiApiKey = 'test-gemini';
    await assert.rejects(runFanout(store, 'q', 'gemini'), code('ENGINE_CANNOT_SEARCH'));
    await assert.rejects(runFanout(store, 'q', 'perplexity'), code('ENGINE_NOT_CONFIGURED'));
    routes = [[OPENAI, () => ({ status: 500, body: {} })]];
    await assert.rejects(runFanout(store, 'q', 'chatgpt'), code('ENGINE_FAILED'));
    assert.equal((await getFanouts(store)).analyses.length, 0);
  });

  it('puts only well-known sites in a group', () => {
    assert.equal(pageGroup('shop.mine.com', ['mine.com'], []), 'store');
    assert.equal(pageGroup('en.wikipedia.org', [], []), 'reference');
    assert.equal(pageGroup('amazon.de', [], []), 'marketplace');
    assert.equal(pageGroup('nytimes.com', [], []), 'editorial');
    assert.equal(pageGroup('notamazon.com', [], []), 'other');
    assert.equal(pageGroup('mine.com.evil.example', ['mine.com'], []), 'other');
  });
});

describe('the competitor list', () => {
  it('is stored with guided setup’s answers, normalised, and refuses what is not a public site', async () => {
    const { store } = await makeStore();
    await addCompetitor(store, 'https://www.Rivalco.example/shop?x=1');
    for (const bad of ['localhost', 'http://127.0.0.1', '10.0.0.5', 'intranet.local', 'http://user:pw@a.example', 'a.example:8080', 'nodot']) {
      await assert.rejects(addCompetitor(store, bad), code('COMPETITOR_DOMAIN_INVALID'), bad);
    }
    await assert.rejects(addCompetitor(store, 'rivalco.example'), code('COMPETITOR_EXISTS'));
    await assert.rejects(addCompetitor(store, store.url), code('COMPETITOR_IS_OWN_STORE'));

    const [row] = await db.select().from(onboardingState).where(eq(onboardingState.storeId, store.id));
    assert.deepEqual(row!.competitorDomains, ['rivalco.example']);

    await updateCompetitor(store, 'rivalco.example', 'other.example');
    assert.deepEqual((await listCompetitors(store.id)).map((entry) => entry.domain), ['other.example']);
    await assert.rejects(removeCompetitor(store.id, 'rivalco.example'), code('COMPETITOR_NOT_FOUND'));
    await removeCompetitor(store.id, 'other.example');
    assert.deepEqual(await listCompetitors(store.id), []);
  });

  it('holds five and no more', async () => {
    const { store } = await makeStore();
    for (let n = 0; n < 5; n += 1) await addCompetitor(store, `rival${n}.example`);
    await assert.rejects(addCompetitor(store, 'rival9.example'), code('COMPETITOR_LIMIT'));
  });

  it('is looked for in answers by company name, not by a section of its address', () => {
    assert.equal(competitorTerm('shop.aurora-coffee.co.uk'), 'aurora coffee');
    assert.equal(competitorTerm('hm.com'), null);
    assert.equal(normalizeDomain('RIVAL.co.uk/path'), 'rival.co.uk');
  });
});

describe('reading a public site', () => {
  const page = (body: string, type: string, status = 200) => () => new Response(body, { status, headers: { 'content-type': type } });

  it('reports the homepage, crawler access, agent files and sitemap', async () => {
    routes = [
      ['https://rivalco.example/robots.txt', page('User-agent: GPTBot\nDisallow: /\n\nSitemap: https://rivalco.example/map.xml', 'text/plain')],
      ['https://rivalco.example/llms.txt', page('# Rivalco', 'text/plain')],
      ['https://rivalco.example/agents.md', page('', 'text/html', 404)],
      ['https://rivalco.example/map.xml', page('<urlset><url><loc>a</loc></url><url><loc>b</loc></url></urlset>', 'application/xml')],
      ['https://rivalco.example/', page('<title>Rivalco coats</title><meta name="description" content="Coats."><script type="application/ld+json">{"@type":"Organization"}</script>', 'text/html')],
    ];
    const facts = await readSiteFacts('rivalco.example');
    assert.equal(facts.title, 'Rivalco coats');
    assert.equal(facts.metaDescription, 'Coats.');
    assert.deepEqual(facts.schemaTypes, ['Organization']);
    const allowed = Object.fromEntries(facts.robots!.crawlers.map((crawler) => [crawler.name, crawler.allowed]));
    assert.equal(allowed.GPTBot, false);
    assert.equal(allowed.ClaudeBot, true);
    assert.equal(facts.llmsTxt, true);
    assert.equal(facts.agentsMd, false);
    assert.deepEqual([facts.sitemap!.found, facts.sitemap!.urls], [true, 2]);
  });

  it('says "could not check" rather than "no" when the site refuses', async () => {
    routes = [['https://blocked.example/', page('', 'text/html', 403)]];
    const facts = await readSiteFacts('blocked.example');
    assert.ok(facts.problem);
    assert.deepEqual([facts.title, facts.robots, facts.llmsTxt, facts.sitemap], [null, null, null, null]);
  });

  it('does not follow a redirect into a private network', async () => {
    routes = [['https://sneaky.example/', () => new Response(null, { status: 302, headers: { location: 'http://169.254.169.254/latest/meta-data/' } })]];
    const facts = await readSiteFacts('sneaky.example');
    assert.ok(facts.problem);
    assert.ok(requested.every((url) => !url.includes('169.254')));
  });
});

describe('over HTTP', () => {
  it('needs a sign-in, validates, and acts only on the caller’s store', async () => {
    const { store } = await makeStore(['q']);
    const other = await makeStore();
    const domain = `visibility-${process.pid}.myshopify.com`;
    await db.insert(shopifyConnections).values({ storeId: store.id, shopDomain: domain, accessTokenEncrypted: 'x', scope: 'x' });
    const now = Math.floor(Date.now() / 1000);
    const idToken = jwt.sign(
      { iss: `https://${domain}/admin`, dest: `https://${domain}`, aud: env.shopifyApiKey, sub: '1', exp: now + 60, nbf: now - 5, iat: now - 5, jti: 'visibility' },
      env.shopifyApiSecret!,
      { algorithm: 'HS256' },
    );
    const headers = { Authorization: `Bearer ${idToken}`, 'Content-Type': 'application/json' };

    const { app } = await import('../app.js');
    const server = app.listen(0, '127.0.0.1');
    await new Promise<void>((resolve) => server.once('listening', resolve));
    try {
      const base = `http://127.0.0.1:${(server.address() as { port: number }).port}/api/ai-discovery`;
      const send = (path: string, method = 'GET', body?: unknown) =>
        realFetch(`${base}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });

      assert.equal((await realFetch(`${base}/visibility`)).status, 401);
      assert.equal((await send('/visibility')).status, 200);
      assert.equal((await send(`/visibility?storeId=${other.store.id}`)).status, 404);
      assert.equal((await send('/visibility/engines', 'PUT', { engines: ['bing'] })).status, 400);
      assert.equal((await send('/visibility/run', 'POST', { pairs: Array.from({ length: 9 }, () => ({ queryId: 1, engine: 'chatgpt' })) })).status, 400);
      assert.equal((await send('/fanout', 'POST', { question: 'q', engine: 'chatgpt' })).status, 400);
      assert.equal((await send('/competitors', 'POST', { domain: 'localhost' })).status, 400);
      assert.equal((await send('/competitors', 'POST', { domain: 'rivalco.example' })).status, 201);
      assert.equal((await send('/competitors/compare', 'POST', { domain: 'elsewhere.example' })).status, 404);
      assert.equal((await send('/competitors?domain=rivalco.example', 'DELETE')).status, 200);
      assert.equal(requested.length, 0, 'nothing above should have called out');

      const query = (await db.select().from(promptQueries).where(and(eq(promptQueries.storeId, store.id))))[0]!;
      routes = [[OPENAI, chatgptSays('Northline.')]];
      const ran = await send('/visibility/run', 'POST', { pairs: [{ queryId: query.id, engine: 'chatgpt' }] });
      assert.equal(ran.status, 200);
      assert.equal(((await ran.json()) as { data: { checked: number } }).data.checked, 1);
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });
});
