// ─── Keyword research (npm test) ───
// Real services against a real (in-memory SQLite) database, and a Search Console and an AI service
// that exist only in this file. Every request is recorded, so a test can say exactly what Google was
// asked for.

import assert from 'node:assert/strict';
import { after, beforeEach, describe, it } from 'node:test';
import jwt from 'jsonwebtoken';

await import('./helpers/database.js');
const { db } = await import('../db/client.js');
const { insertReturning } = await import('../db/returning.js');
const { googleConnections, onboardingState, shopifyConnections, stores, users } = await import('../db/schema.js');
const { env } = await import('../config/env.js');
const { encryptToken } = await import('../lib/crypto.js');
const research = await import('../services/keyword-research.service.js');

const mutableEnv = env as unknown as {
  openaiApiKey?: string; aiRecommendationsEnabled: boolean; aiProvider: string;
  googleClientId?: string; googleClientSecret?: string;
};

// ─── A Search Console and an AI service of our own ───────────────────

interface Row { keys: string[]; clicks: number; impressions: number; ctr: number; position: number }
interface Asked { site: string; startDate: string; endDate: string; dimensions: string[]; pattern: string | null; rowLimit: number }

let asked: Asked[] = [];
let answerFor: (request: Asked) => Row[] = () => [];
let googleStatus = 200;
let aiReply: unknown = null;
let aiPrompts: string[] = [];

const row = (keys: string[], clicks: number, impressions: number, position: number): Row =>
  ({ keys, clicks, impressions, ctr: impressions ? clicks / impressions : 0, position });

const realFetch = globalThis.fetch;
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = String(input instanceof Request ? input.url : input);
  if (url.startsWith('https://api.openai.com/')) {
    const body = JSON.parse(String(init?.body)) as { messages: Array<{ content: string }> };
    aiPrompts.push(body.messages.map((message) => message.content).join('\n=====\n'));
    return json({ choices: [{ message: { content: JSON.stringify(aiReply) } }] });
  }
  if (url.includes('.myshopify.com/admin/api/')) {
    return json({ data: { products: { nodes: [{ title: 'Blue Mug', productType: 'Mugs' }] }, collections: { nodes: [{ title: 'Mugs' }] } } });
  }
  const match = /^https:\/\/www\.googleapis\.com\/webmasters\/v3\/sites\/([^/]+)\/searchAnalytics\/query$/.exec(url);
  if (!match) throw new Error(`No test may call ${url}`);

  const body = JSON.parse(String(init?.body));
  const request: Asked = {
    site: decodeURIComponent(match[1]!),
    startDate: body.startDate,
    endDate: body.endDate,
    dimensions: body.dimensions,
    pattern: body.dimensionFilterGroups?.[0]?.filters[0].expression ?? null,
    rowLimit: body.rowLimit,
  };
  asked.push(request);
  if (googleStatus !== 200) return json({ error: { message: 'secret detail about the account' } }, googleStatus);
  return json({ rows: answerFor(request) });
}) as typeof fetch;

after(() => { globalThis.fetch = realFetch; });
beforeEach(() => {
  asked = [];
  answerFor = () => [];
  googleStatus = 200;
  aiReply = null;
  aiPrompts = [];
  mutableEnv.openaiApiKey = 'sk-test-not-a-real-key';
  mutableEnv.aiRecommendationsEnabled = true;
  mutableEnv.aiProvider = 'openai';
  mutableEnv.googleClientId = 'test-google-client';
  mutableEnv.googleClientSecret = 'test-google-secret';
});

// ─── Fixtures ────────────────────────────────────────────────────────

let counter = 0;

async function fixture(options: { google?: 'ready' | 'no-property' | 'none'; keywords?: string[]; shopify?: boolean } = {}) {
  counter += 1;
  const user = await insertReturning(users, { fullName: 'Test', email: `keywords${counter}@example.com` });
  const store = await insertReturning(stores, {
    ownerId: user.id, workspaceName: 'W', name: `Keyword Store ${counter}`, url: 'https://s.example', platform: 'Shopify',
    industry: 'x', country: 'PK', timezone: 'UTC', currency: 'PKR',
  });
  const domain = `keywords-${process.pid}-${counter}.myshopify.com`;
  if (options.shopify !== false) {
    await db.insert(shopifyConnections).values({ storeId: store.id, shopDomain: domain, accessTokenEncrypted: encryptToken('token'), scope: 'write_products,read_content' });
  }
  const google = options.google ?? 'ready';
  if (google !== 'none') {
    await db.insert(googleConnections).values({
      storeId: store.id, siteUrl: google === 'ready' ? 'sc-domain:mugs.example' : null, scope: 'webmasters.readonly',
      accessTokenEncrypted: encryptToken('google-token'), accessTokenExpiresAt: new Date(Date.now() + 3_600_000),
    });
  }
  if (options.keywords) await db.insert(onboardingState).values({ storeId: store.id, targetKeywords: options.keywords });
  return { user, store, storeId: store.id, domain };
}

const refusedWith = (code: string) => (error: unknown) => (error as { code?: string }).code === code;
const names = (items: Array<{ keyword: string }>) => items.map((item) => item.keyword);

// ─── Connection states ───────────────────────────────────────────────

describe('a store without search data', () => {
  it('says which step is missing and asks Google for nothing', async () => {
    mutableEnv.googleClientId = undefined;
    const unconfigured = await research.getQueryReport((await fixture({ google: 'none' })).storeId, 28);
    assert.equal(unconfigured.console.state, 'not_configured');

    mutableEnv.googleClientId = 'test-google-client';
    assert.equal((await research.getQueryReport((await fixture({ google: 'none' })).storeId, 28)).console.state, 'not_connected');
    const waiting = await research.getQueryReport((await fixture({ google: 'no-property' })).storeId, 28);
    assert.deepEqual([waiting.console.state, waiting.rows], ['no_property', []]);
    assert.equal(asked.length, 0);
  });

  it('reports a refusal from Google as a state, without repeating what Google said', async () => {
    const { storeId } = await fixture({ keywords: ['blue mug'] });
    googleStatus = 403;
    const report = await research.getQueryReport(storeId, 28);
    assert.equal(report.console.state, 'access_denied');
    assert.doesNotMatch(report.console.message!, /secret detail/);
    const tracked = await research.getTrackedReport(storeId, 28);
    assert.deepEqual([tracked.console.state, names(tracked.keywords)], ['access_denied', ['blue mug']]);
  });

  it('still fails loudly when Google is simply unreachable', async () => {
    const { storeId } = await fixture();
    googleStatus = 500;
    await assert.rejects(research.getQueryReport(storeId, 28), refusedWith('GOOGLE_UNAVAILABLE'));
  });
});

// ─── Queries and opportunities ───────────────────────────────────────

describe('search queries', () => {
  it('shows Google’s own figures beside the equally long period before', async () => {
    const { storeId } = await fixture();
    answerFor = (request) => (request.startDate === asked[0]!.startDate
      ? [row(['blue mug'], 12, 300, 6.4), row(['new phrase'], 1, 20, 14)]
      : [row(['blue mug'], 4, 100, 9.1)]);
    const report = await research.getQueryReport(storeId, 28);

    assert.equal(report.console.state, 'ready');
    assert.deepEqual(report.rows.map((entry) => [entry.query, entry.clicks, entry.impressions, entry.position, entry.previousPosition]), [
      ['blue mug', 12, 300, 6.4, 9.1],
      ['new phrase', 1, 20, 14, null],
    ]);
    assert.equal(report.truncated, false);

    const [current, before] = asked;
    assert.equal(current!.site, 'sc-domain:mugs.example');
    assert.deepEqual([current!.dimensions, current!.rowLimit], [['query'], research.REPORT_ROW_LIMIT]);
    const days = (from: string, to: string) => (Date.parse(to) - Date.parse(from)) / 86_400_000;
    assert.equal(days(current!.startDate, current!.endDate), 27);
    assert.equal(days(before!.startDate, before!.endDate), 27);
    assert.equal(days(before!.endDate, current!.startDate), 1, 'the two periods touch and never overlap');
    assert.deepEqual([report.console.startDate, report.console.endDate], [current!.startDate, current!.endDate]);
  });

  it('sorts out opportunities against the store’s own click rate, never a published average', () => {
    const metrics = (clicks: number, impressions: number, position: number) => ({ clicks, impressions, ctr: clicks / impressions, position });
    const [strong, weak, striking, buried, quiet, top] = research.classifyOpportunities([
      metrics(100, 1000, 2),   // sets the usual rate for positions 1-3
      metrics(2, 400, 2.5),    // far below it
      metrics(3, 100, 12),
      metrics(0, 40, 35),
      metrics(0, 9, 12),       // too little to say anything about
      metrics(50, 400, 1.2),
    ]);
    assert.equal(strong!.opportunity, null);
    assert.equal(weak!.opportunity, 'low-ctr');
    assert.ok(Math.abs(weak!.usualCtr! - 152 / 1800) < 1e-9);
    assert.equal(striking!.opportunity, 'striking');
    assert.equal(buried!.opportunity, 'buried');
    assert.equal(quiet!.opportunity, null);
    assert.equal(top!.opportunity, null);
  });

  it('does not call a rate low when there is too little to compare with', () => {
    const [only] = research.classifyOpportunities([{ clicks: 0, impressions: 150, ctr: 0, position: 2 }]);
    assert.deepEqual([only!.opportunity, only!.usualCtr], [null, null]);
  });
});

// ─── The tracked list ────────────────────────────────────────────────

describe('tracked keywords', () => {
  it('start as the keywords given in setup, and stay as the merchant leaves them', async () => {
    const { storeId } = await fixture({ google: 'none', keywords: ['Blue Mug', 'clay cups'] });
    const first = await research.getTrackedReport(storeId, 28);
    assert.deepEqual(first.keywords.map((entry) => [entry.keyword, entry.source, entry.current]), [['blue mug', 'setup', null], ['clay cups', 'setup', null]]);

    await research.addTrackedKeywords(storeId, ['  Hand   MADE mugs ', 'hand made mugs', 'BLUE MUG'], 'manual');
    assert.deepEqual(names((await research.getTrackedReport(storeId, 28)).keywords), ['blue mug', 'clay cups', 'hand made mugs']);

    for (const keyword of ['Blue Mug', 'clay cups', 'hand made mugs']) await research.removeTrackedKeyword(storeId, keyword);
    const emptied = await research.getTrackedReport(storeId, 28);
    assert.deepEqual([emptied.keywords, emptied.suggestions], [[], ['blue mug', 'clay cups']]);
  });

  it('keep to the limit, and one store’s list is not another’s', async () => {
    const { storeId } = await fixture({ google: 'none' });
    const { storeId: other } = await fixture({ google: 'none' });
    await research.addTrackedKeywords(storeId, Array.from({ length: research.MAX_TRACKED }, (_, index) => `keyword ${index}`), 'manual');
    await assert.rejects(research.addTrackedKeywords(storeId, ['one more'], 'manual'), refusedWith('KEYWORD_LIMIT'));
    // Adding something already there is not "one more".
    assert.equal((await research.addTrackedKeywords(storeId, ['keyword 3'], 'manual')).length, research.MAX_TRACKED);
    assert.deepEqual((await research.getTrackedReport(other, 28)).keywords, []);
  });

  it('asks Google for exactly these phrases, with punctuation taken literally', () => {
    const [pattern] = research.queryPatterns(['mug (large)', 'a+b?', 'c.d|e']);
    assert.equal(pattern, '(?i)^(?:mug \\(large\\)|a\\+b\\?|c\\.d\\|e)$');
    const many = research.queryPatterns(Array.from({ length: 50 }, (_, index) => `${index} ${'x'.repeat(100)}`));
    assert.equal(many.length, 2);
    assert.ok(many.every((entry) => entry.length <= 4096));
  });

  it('show each keyword’s position day by day, with unseen days left out', async () => {
    const { storeId } = await fixture({ keywords: ['blue mug', 'never seen'] });
    answerFor = (request) => {
      if (request.dimensions.length === 2) {
        return [row(['blue mug', '2026-11-03'], 1, 10, 8), row(['blue mug', '2026-11-01'], 0, 30, 4), row(['Blue Mug', '2026-11-01'], 2, 10, 8)];
      }
      const current = asked[0]!.startDate === request.startDate;
      return current ? [row(['blue mug'], 1, 40, 5), row(['Blue Mug'], 2, 10, 10)] : [row(['blue mug'], 0, 5, 11)];
    };
    const report = await research.getTrackedReport(storeId, 90);
    const [mug, unseen] = report.keywords;

    assert.deepEqual(mug!.history.map((day) => [day.date, day.impressions, day.position]), [['2026-11-01', 40, 5], ['2026-11-03', 10, 8]]);
    assert.deepEqual([mug!.current!.clicks, mug!.current!.impressions, mug!.current!.position, mug!.previousPosition], [3, 50, 6, 11]);
    assert.deepEqual([unseen!.current, unseen!.previousPosition, unseen!.history], [null, null, []]);
    assert.ok(asked.every((request) => request.pattern === '(?i)^(?:blue mug|never seen)$'));
  });

  it('asks nothing when the list is empty', async () => {
    const { storeId } = await fixture();
    await research.getTrackedReport(storeId, 28);
    assert.equal(asked.length, 0);
  });
});

// ─── Ideas ───────────────────────────────────────────────────────────

describe('keyword ideas', () => {
  it('carry no volume, skip what is tracked, and mark what the store is already seen for', async () => {
    const { storeId } = await fixture({ keywords: ['blue mug'] });
    answerFor = () => [row(['stoneware mug'], 2, 90, 7)];
    aiReply = {
      ideas: [
        { keyword: 'Blue Mug', intent: 'commercial', reason: 'Already tracked.' },
        { keyword: 'Stoneware Mug', intent: 'commercial', reason: 'You sell them.' },
        { keyword: 'mug care guide', intent: 'nonsense', reason: 'Gets 5,000 searches a month.' },
        { keyword: 'mug care guide', intent: 'informational', reason: 'Again.' },
        { keyword: 'x'.repeat(200), intent: 'commercial', reason: '' },
        { reason: 'no keyword' },
      ],
    };
    const { ideas } = await research.keywordIdeas(storeId, 'care');

    assert.deepEqual(ideas, [
      { keyword: 'stoneware mug', intent: 'commercial', reason: 'You sell them.', seen: { impressions: 90, position: 7 } },
      { keyword: 'mug care guide', intent: 'informational', reason: '', seen: null },
    ]);
    const prompt = aiPrompts[0]!;
    for (const fact of ['Topic to explore: care', 'Blue Mug', 'stoneware mug', 'do not repeat: blue mug']) assert.ok(prompt.includes(fact), `missing ${fact}`);
    assert.match(prompt, /Never state or imply search volume/);
  });

  it('works from the topic alone when nothing is connected', async () => {
    const { storeId } = await fixture({ google: 'none', shopify: false });
    aiReply = { ideas: [{ keyword: 'tea cups', intent: 'commercial', reason: 'Matches the topic.' }] };
    assert.deepEqual(names((await research.keywordIdeas(storeId, 'tea')).ideas), ['tea cups']);
    await assert.rejects(research.keywordIdeas(storeId, undefined), refusedWith('TOPIC_REQUIRED'));
    assert.equal(asked.length, 0);
  });

  it('says so when there is no AI service', async () => {
    const { storeId } = await fixture();
    mutableEnv.openaiApiKey = undefined;
    await assert.rejects(research.keywordIdeas(storeId, 'tea'), refusedWith('AI_NOT_CONFIGURED'));
    assert.equal(aiPrompts.length, 0);
  });
});

// ─── Over HTTP ───────────────────────────────────────────────────────

describe('/api/research/keywords', () => {
  it('needs a sign-in, validates what it is given, and keeps to the caller’s store', async () => {
    const made = await fixture({ google: 'none' });
    const other = await fixture({ google: 'none' });
    const now = Math.floor(Date.now() / 1000);
    const idToken = jwt.sign(
      { iss: `https://${made.domain}/admin`, dest: `https://${made.domain}`, aud: env.shopifyApiKey, sub: '1', exp: now + 60, nbf: now - 5, iat: now - 5, jti: 'keywords' },
      env.shopifyApiSecret!,
      { algorithm: 'HS256' },
    );
    const headers = { Authorization: `Bearer ${idToken}`, 'Content-Type': 'application/json' };

    const { app } = await import('../app.js');
    const server = app.listen(0, '127.0.0.1');
    await new Promise<void>((resolve) => server.once('listening', resolve));
    try {
      const base = `http://127.0.0.1:${(server.address() as { port: number }).port}/api/research/keywords`;
      const call = (path: string, method = 'GET', body?: unknown) =>
        realFetch(`${base}${path}`, { method, headers, ...(body ? { body: JSON.stringify(body) } : {}) });

      assert.equal((await realFetch(`${base}/tracked`)).status, 401);
      assert.equal((await call('/queries?days=3')).status, 400);
      assert.equal((await call(`/tracked?storeId=${other.storeId}`)).status, 404);
      assert.equal((await call('/tracked', 'POST', { keywords: [] })).status, 400);
      assert.equal((await call('/tracked', 'POST', { keywords: ['x'.repeat(81)] })).status, 400);

      assert.equal((await call('/tracked', 'POST', { keywords: ['Blue Mug', 'cups & saucers'], source: 'idea' })).status, 200);
      const listed = await (await call('/tracked')).json() as { data: { keywords: Array<{ keyword: string }>; aiConfigured: boolean; console: { state: string } } };
      assert.deepEqual([names(listed.data.keywords), listed.data.aiConfigured, listed.data.console.state], [['blue mug', 'cups & saucers'], true, 'not_connected']);

      const removed = await (await call(`/tracked?keyword=${encodeURIComponent('cups & saucers')}`, 'DELETE')).json() as { data: Array<{ keyword: string }> };
      assert.deepEqual(names(removed.data), ['blue mug']);

      const queries = await (await call('/queries')).json() as { data: { rows: unknown[] } };
      assert.deepEqual(queries.data.rows, []);
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });
});
