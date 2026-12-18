// ─── What a merchant is told when an analysis fails (npm test) ─────────────────────────────────────
// `jobs.error` is served as it is by GET /api/jobs/:id and the app prints it in the red banner on the Audit page.
// It used to hold describeError() text — "API_UNAVAILABLE: Shopify API error 503 …", or the SQL of a failed query
// and the driver's reason — which is for whoever runs the server. Now the job row holds a plain sentence chosen by
// the kind of failure, and the detail goes to the `audit.failed` log line.
//   - every kind of store-data failure has its own sentence, and none of them shows the error's own text;
//   - anything else (a database error, a bug) gets one generic sentence;
//   - through runAuditJob: the row has the sentence, the log line still has the detail.

import assert from 'node:assert/strict';
import { after, describe, it } from 'node:test';
import { eq } from 'drizzle-orm';
import { closeDatabase, db } from '../db/client.js';
import { insertReturning } from '../db/returning.js';
import { jobs, stores, users } from '../db/schema.js';
import { GENERIC_JOB_FAILURE, jobFailureMessage } from '../audit-engine/job-error.js';
import { runAuditJob } from '../audit-engine/runner.js';
import { StoreDataError, type StoreDataErrorCode, type StoreDataProvider, type StoreSnapshot } from '../audit-engine/store-data/types.js';
import type { AuditCheck, SubPillarResult } from '../audit-engine/types.js';
import './helpers/database.js';

after(() => closeDatabase());

const CODES: StoreDataErrorCode[] = ['NOT_CONNECTED', 'TOKEN_REVOKED', 'MISSING_SCOPES', 'RATE_LIMITED', 'API_UNAVAILABLE', 'MALFORMED_RESPONSE'];

/** The kind of text a store-data failure carries: an address, a token, an HTTP status. */
const INTERNAL_TEXT = 'Shopify API error 503 from https://secret-shop.myshopify.com/admin/api/2025-01/graphql.json (token shpat_0123456789abcdef)';

describe('jobFailureMessage', () => {
  it('gives every kind of store-data failure its own sentence', () => {
    const sentences = CODES.map((code) => jobFailureMessage(new StoreDataError(code, INTERNAL_TEXT, true)));
    assert.equal(new Set(sentences).size, CODES.length, 'two kinds of failure share a sentence');
    for (const sentence of sentences) assert.notEqual(sentence, GENERIC_JOB_FAILURE);
  });

  it('never shows the error’s own text, its code, a token or an address', () => {
    for (const code of CODES) {
      const sentence = jobFailureMessage(new StoreDataError(code, INTERNAL_TEXT, true));
      assert.doesNotMatch(sentence, /shpat_|graphql|secret-shop|myshopify|503|Shopify API error/, `${code}: ${sentence}`);
      assert.doesNotMatch(sentence, /\b[A-Z]+_[A-Z_]+\b/, `${code} shows an error code: ${sentence}`);
    }
  });

  it('tells the merchant what to do: reconnect when the connection is the problem, wait when Shopify is', () => {
    for (const code of ['NOT_CONNECTED', 'TOKEN_REVOKED', 'MISSING_SCOPES'] as const) {
      assert.match(jobFailureMessage(new StoreDataError(code, 'x')), /Integrations page/, code);
    }
    for (const code of ['RATE_LIMITED', 'API_UNAVAILABLE', 'MALFORMED_RESPONSE'] as const) {
      assert.match(jobFailureMessage(new StoreDataError(code, 'x', true)), /Wait a few minutes/, code);
    }
  });

  it('gives anything that is not a store-data failure the one generic sentence, whatever the error says', () => {
    const databaseError = Object.assign(new Error('Failed query: insert into `audits` (`store_id`, `overall_score`) values (?, ?)', { cause: new Error('SQLITE_CONSTRAINT: CHECK constraint failed: audits_overall_score_range') }), { code: 'SQLITE_CONSTRAINT' });
    for (const error of [databaseError, new Error('internal-detail-xyz'), new TypeError("Cannot read properties of undefined (reading 'handle')"), 'a thrown string', undefined, null, { message: 'a plain object' }]) {
      const sentence = jobFailureMessage(error);
      assert.equal(sentence, GENERIC_JOB_FAILURE);
    }
    assert.doesNotMatch(GENERIC_JOB_FAILURE, /query|insert|SQLITE|constraint|undefined/i);
  });

  it('says that the previous results still stand where a failed run left them alone', () => {
    // A failed run saves nothing (the audit is written in one batch), so this is true of the failures a run can end in.
    assert.match(GENERIC_JOB_FAILURE, /previous results still stand/);
    assert.match(jobFailureMessage(new StoreDataError('API_UNAVAILABLE', 'x', true)), /previous results still stand/);
  });
});

// ─── Through the runner ───────────────────────────────────────────────────────────────────────────

let counter = 0;
async function makeStore(label: string) {
  counter += 1;
  const user = await insertReturning(users, { fullName: label, email: `jfm-${label}-${process.pid}-${counter}@qa.example` });
  const store = await insertReturning(stores, {
    ownerId: user.id, workspaceName: label, name: label, url: `https://${label}-${counter}.myshopify.com`, platform: 'Shopify',
    industry: 'x', country: 'US', timezone: 'UTC', currency: 'USD',
  });
  return { user, store };
}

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

function check(subPillar: string, score: number): AuditCheck {
  return {
    id: `seo.${subPillar}`,
    pillar: 'seo',
    subPillar,
    execute: async (): Promise<SubPillarResult> => ({
      subPillar, status: 'ok', score, analyzedCount: 10, healthyCount: 5,
      details: { status: 'ok', summary: 's', healthChip: 'Healthy', contextLabel: 'c', contextValue: '1', evidenceRows: [] },
      findings: [{
        title: `${subPillar} issue`, severity: 'medium', affectedCount: 1, affectedLabel: 'products', scoreLift: 1, problem: 'p', why: 'w', recommendation: 'r',
        evidence: ['e'], evidenceRows: [], details: { issueType: 'Issue' },
      }],
    }),
  };
}

const jobRow = async (id: number) => (await db.select().from(jobs).where(eq(jobs.id, id)))[0]!;

/** Everything the run writes to the console, joined, so a test can look for what the OPERATOR is told. */
async function loggedDuring(work: () => Promise<void>): Promise<string> {
  const lines: string[] = [];
  const originals = { log: console.log, warn: console.warn, error: console.error };
  for (const level of ['log', 'warn', 'error'] as const) console[level] = (...parts: unknown[]) => { lines.push(parts.map(String).join(' ')); };
  try {
    await work();
  } finally {
    Object.assign(console, originals);
  }
  return lines.join('\n');
}

describe('runAuditJob · the failure a merchant reads', () => {
  it('a store-data failure leaves its sentence on the job and its detail in the log', async () => {
    const { store } = await makeStore('store-data');
    const job = await insertReturning(jobs, { storeId: store.id });
    const logged = await loggedDuring(() => runAuditJob(job.id, {
      resolveProvider: async () => { throw new StoreDataError('API_UNAVAILABLE', INTERNAL_TEXT, true); },
      checks: [check('a', 50)],
    }));

    const done = await jobRow(job.id);
    assert.equal(done.status, 'failed');
    assert.equal(done.error, jobFailureMessage(new StoreDataError('API_UNAVAILABLE', 'x', true)));
    assert.doesNotMatch(done.error ?? '', /503|graphql|secret-shop|shpat_|API_UNAVAILABLE/);

    // What the operator needs is still there, with the token taken out by describeError.
    assert.match(logged, /audit\.failed/);
    assert.match(logged, new RegExp(`"jobId":${job.id}`));
    assert.match(logged, /API_UNAVAILABLE/);
    assert.match(logged, /secret-shop\.myshopify\.com/);
    assert.doesNotMatch(logged, /shpat_0123456789abcdef/);
  });

  it('a revoked connection tells the merchant to reconnect', async () => {
    const { store } = await makeStore('revoked');
    const job = await insertReturning(jobs, { storeId: store.id });
    await loggedDuring(() => runAuditJob(job.id, {
      resolveProvider: async () => { throw new StoreDataError('TOKEN_REVOKED', 'token revoked', false); },
      checks: [check('a', 50)],
    }));
    const done = await jobRow(job.id);
    assert.equal(done.status, 'failed');
    assert.match(done.error ?? '', /Reconnect it on the Integrations page/);
    assert.ok(done.finishedAt, 'a failed job must never be left stuck in running');
  });

  it('a bug, or a database failure, leaves the generic sentence on the job and the whole story in the log', async () => {
    const { store } = await makeStore('bug');
    const job = await insertReturning(jobs, { storeId: store.id });
    const logged = await loggedDuring(() => runAuditJob(job.id, {
      resolveProvider: async () => { throw new Error('internal-detail-xyz: table audits has no column named nope'); },
      checks: [check('a', 50)],
    }));

    const done = await jobRow(job.id);
    assert.equal(done.status, 'failed');
    assert.equal(done.error, GENERIC_JOB_FAILURE);
    assert.match(logged, /internal-detail-xyz/);
  });

  it('a save the database refuses leaves the generic sentence, never the SQL', async () => {
    const { store } = await makeStore('save-refused');
    const job = await insertReturning(jobs, { storeId: store.id });
    await loggedDuring(() => runAuditJob(job.id, { resolveProvider: async (id) => provider(id), checks: [check('ok-one', 80), check('bad-one', 500)] }));

    const done = await jobRow(job.id);
    assert.equal(done.status, 'failed');
    assert.equal(done.error, GENERIC_JOB_FAILURE);
    assert.doesNotMatch(done.error ?? '', /insert|audit_scores|constraint|sqlite/i);
  });
});
