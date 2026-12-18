// ─── Which assistant failed, and why, in an analysis's notes (npm test) ───────────────────────────────
// The analysis asks each tracked question of every assistant the store chose. When some answers cannot be got it used
// to record only "N answer(s) could not be collected" — which cannot tell an expired key on one assistant from a rate
// limit on all of them. The note now carries one clause per distinct reason, each already a plain sentence naming the
// assistant (the vendor's own text stays in the log).
//   - sweepFailureWarning: the wording, the counts, nothing when nothing failed;
//   - through runAuditJob: the clause for the failing assistant is in the audit's metadata, the other assistant's answers
//     are still recorded.

import assert from 'node:assert/strict';
import { after, beforeEach, describe, it } from 'node:test';
import './helpers/database.js';
import { eq } from 'drizzle-orm';
import { env } from '../config/env.js';
import { closeDatabase, db } from '../db/client.js';
import { insertReturning } from '../db/returning.js';
import { audits, jobs, promptChecks, promptQueries, stores, users } from '../db/schema.js';
import { runAuditJob } from '../audit-engine/runner.js';
import type { StoreDataProvider, StoreSnapshot } from '../audit-engine/store-data/types.js';
import type { AuditCheck, SubPillarResult } from '../audit-engine/types.js';
import { saveSelectedEngines } from '../services/ai-engines.service.js';
import { sweepFailureWarning } from '../services/prompt-tracking.service.js';

const mutable = env as unknown as Record<string, unknown>;
const SETTINGS = ['openaiApiKey', 'geminiApiKey', 'anthropicApiKey', 'perplexityApiKey', 'aiRecommendationsEnabled', 'aiProvider', 'geminiSearchGrounding', 'anthropicModel', 'openaiSearchModel', 'openaiModel', 'perplexityModel'];
const saved = Object.fromEntries(SETTINGS.map((key) => [key, mutable[key]]));
const realFetch = globalThis.fetch;

type Reply = { status?: number; body: unknown };
let routes: Array<[string, () => Reply]> = [];

globalThis.fetch = (async (input: string | URL) => {
  const url = String(input);
  const route = routes.find(([prefix]) => url.startsWith(prefix));
  if (!route) throw new Error(`unexpected request in a test: ${url}`);
  const reply = route[1]();
  return new Response(JSON.stringify(reply.body), { status: reply.status ?? 200, headers: { 'content-type': 'application/json' } });
}) as typeof fetch;

const OPENAI = 'https://api.openai.com/v1/responses';
const CLAUDE = 'https://api.anthropic.com/v1/messages';

const chatgptSays = (text: string) => (): Reply => ({
  body: {
    status: 'completed', model: 'gpt-6-luna',
    output: [
      { type: 'web_search_call', action: { type: 'search', queries: ['a search'], sources: [] } },
      { type: 'message', content: [{ type: 'output_text', text, annotations: [] }] },
    ],
  },
});

beforeEach(() => {
  Object.assign(mutable, {
    openaiApiKey: 'sk-test-openai', geminiApiKey: undefined, anthropicApiKey: 'sk-test-ant', perplexityApiKey: undefined,
    aiRecommendationsEnabled: true, aiProvider: 'openai', geminiSearchGrounding: false, anthropicModel: 'claude-sonnet-5-5',
    openaiSearchModel: 'gpt-6-luna', openaiModel: 'gpt-6-luna', perplexityModel: 'perplexity/sonar',
  });
  routes = [];
});
after(async () => {
  Object.assign(mutable, saved);
  globalThis.fetch = realFetch;
  await closeDatabase();
});

const failure = (engine: 'chatgpt' | 'claude' | 'gemini', detail: string, queryId = 1) => ({ queryId, query: `question ${queryId}`, engine, detail });

describe('sweepFailureWarning', () => {
  it('says nothing when every answer was collected', () => {
    assert.equal(sweepFailureWarning([]), null);
  });

  it('names the assistant and the reason for one failed answer', () => {
    assert.equal(
      sweepFailureWarning([failure('claude', 'Claude: Its API key was refused.')]),
      'prompt tracking: 1 answer could not be collected and was not recorded. Claude: Its API key was refused.',
    );
  });

  it('keeps each distinct reason, counting the answers that hit it', () => {
    const warning = sweepFailureWarning([
      failure('claude', 'Claude: Its service had an error.', 1),
      failure('claude', 'Claude: Its service had an error.', 2),
      failure('chatgpt', 'ChatGPT: It did not answer in time.', 1),
    ]);
    assert.equal(
      warning,
      'prompt tracking: 3 answers could not be collected and were not recorded. Claude: Its service had an error. (2 answers) ChatGPT: It did not answer in time.',
    );
  });

  it('does not add anything the failure did not already say — no question text, no ids', () => {
    const warning = sweepFailureWarning([failure('gemini', 'Gemini: It could not be reached.', 42)]) ?? '';
    assert.doesNotMatch(warning, /question 42|42/);
  });
});

// ─── Through the runner ───────────────────────────────────────────────────────────────────────────

function snapshotFor(storeId: number): StoreSnapshot {
  return {
    storeId,
    capturedAt: new Date(),
    shop: { domain: 'qa.myshopify.com', primaryUrl: 'https://qa.myshopify.com', name: 'QA', email: null, currency: 'USD', country: 'US', timezone: 'UTC', planName: null },
    products: [], collections: [], pages: [], articles: [], policies: [],
    policyAccess: { available: true },
    theme: null, storefront: null,
    redirects: { available: false, reason: 'error', detail: 'not fetched in tests' },
    crawl: null,
    coverage: { shop: true, products: true, collections: true, pages: true, articles: true, policies: true, metafields: false, theme: false, storefront: false, crawl: false },
    scope: { productLimit: 100, productsAvailable: null, collectionsAvailable: null, productsTruncated: false, collectionsTruncated: false, pagesTruncated: false, articlesTruncated: false },
    warnings: [],
  };
}

const provider = (storeId: number): StoreDataProvider => ({ kind: 'test', buildSnapshot: async () => snapshotFor(storeId) });

const check: AuditCheck = {
  id: 'seo.a',
  pillar: 'seo',
  subPillar: 'a',
  execute: async (): Promise<SubPillarResult> => ({
    subPillar: 'a', status: 'ok', score: 80, analyzedCount: 10, healthyCount: 5,
    details: { status: 'ok', summary: 's', healthChip: 'Healthy', contextLabel: 'c', contextValue: '1', evidenceRows: [] },
    findings: [{
      title: 'a issue', severity: 'medium', affectedCount: 1, affectedLabel: 'products', scoreLift: 1, problem: 'p', why: 'w', recommendation: 'r',
      evidence: ['e'], evidenceRows: [], details: { issueType: 'Issue' },
    }],
  }),
};

let counter = 0;
async function storeTracking(questions: string[]) {
  counter += 1;
  const user = await insertReturning(users, { fullName: 'Test', email: `sweep-reasons-${process.pid}-${counter}@example.com` });
  const store = await insertReturning(stores, {
    ownerId: user.id, workspaceName: 'W', name: 'Northline', url: `https://northline-${counter}.example`, platform: 'Shopify',
    industry: 'x', country: 'GB', timezone: 'UTC', currency: 'GBP',
  });
  for (const query of questions) await insertReturning(promptQueries, { storeId: store.id, query, brandTerm: 'Northline' });
  return store;
}

async function snapshotWarningsOf(jobId: number): Promise<string[]> {
  const [job] = await db.select().from(jobs).where(eq(jobs.id, jobId));
  assert.equal(job?.status, 'succeeded', `the analysis itself must still finish: ${job?.error}`);
  const [audit] = await db.select().from(audits).where(eq(audits.id, job!.auditId!));
  return (audit?.metadata as { snapshotWarnings?: string[] }).snapshotWarnings ?? [];
}

describe('the analysis’s note about answers it could not collect', () => {
  it('names the assistant that failed and why, and still records the other assistant’s answers', async () => {
    const store = await storeTracking(['best coat', 'best lead']);
    await saveSelectedEngines(store.id, ['chatgpt', 'claude']);
    routes = [[OPENAI, chatgptSays('Northline is a good pick.')], [CLAUDE, () => ({ status: 401, body: {} })]];
    const job = await insertReturning(jobs, { storeId: store.id });

    await runAuditJob(job.id, { resolveProvider: async (id) => provider(id), checks: [check] });

    const warnings = (await snapshotWarningsOf(job.id)).filter((warning) => warning.startsWith('prompt tracking:'));
    assert.equal(warnings.length, 1, warnings.join(' | '));
    assert.match(warnings[0]!, /^prompt tracking: 2 answers could not be collected and were not recorded\. Claude: /);
    assert.match(warnings[0]!, /\(2 answers\)$/);
    assert.doesNotMatch(warnings[0]!, /ChatGPT/, 'ChatGPT answered both questions');
    assert.doesNotMatch(warnings[0]!, /sk-test|best coat|best lead/);

    const recorded = await db.select().from(promptChecks).where(eq(promptChecks.storeId, store.id));
    assert.equal(recorded.length, 2, 'the answers that WERE collected are kept; the failed ones leave no row');
  });

  it('adds no note when every answer was collected', async () => {
    const store = await storeTracking(['best coat']);
    await saveSelectedEngines(store.id, ['chatgpt', 'claude']);
    routes = [[OPENAI, chatgptSays('Northline.')], [CLAUDE, () => ({ body: { model: 'claude-sonnet-5-5', stop_reason: 'end_turn', content: [{ type: 'text', text: 'Northline.' }] } })]];
    const job = await insertReturning(jobs, { storeId: store.id });

    await runAuditJob(job.id, { resolveProvider: async (id) => provider(id), checks: [check] });

    const warnings = await snapshotWarningsOf(job.id);
    assert.deepEqual(warnings.filter((warning) => warning.startsWith('prompt tracking:')), []);
  });
});
