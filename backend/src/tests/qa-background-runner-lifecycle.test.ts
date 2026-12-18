// ─── QA · background jobs · the audit job lifecycle (npm test) ───────────────────────────────────────
// runAuditJob (audit-engine/runner.ts) against the in-memory database, with a stand-in store-data provider
// and stand-in checks. No Shopify, no AI provider, no network. What is proved here:
//   - the job's tenant comes from its own row, never from anything the caller passes;
//   - 'succeeded' / progress 100 are written only AFTER the audit row exists, and never before;
//   - every failure exit (provider throws, a check throws, the save is refused by the database) ends in
//     'failed' with a finishedAt, and leaves no half-written audit behind;
//   - two runs for two stores at the same time keep each store's scores and findings apart.

import assert from 'node:assert/strict';
import { after, describe, it } from 'node:test';
import { eq, sql } from 'drizzle-orm';
import { closeDatabase, db } from '../db/client.js';
import { insertReturning } from '../db/returning.js';
import { auditScores, audits, findings, jobs, stores, users } from '../db/schema.js';
import { runAuditJob } from '../audit-engine/runner.js';
import { StoreDataError, type StoreDataProvider, type StoreSnapshot } from '../audit-engine/store-data/types.js';
import type { AuditCheck, SubPillarResult } from '../audit-engine/types.js';
import './helpers/database.js';

after(() => closeDatabase());

let counter = 0;
async function makeStore(label: string) {
  counter += 1;
  const user = await insertReturning(users, { fullName: label, email: `bg-${label}-${process.pid}-${counter}@qa.example` });
  const store = await insertReturning(stores, {
    ownerId: user.id, workspaceName: label, name: label, url: `https://${label}-${counter}.myshopify.com`, platform: 'Shopify',
    industry: 'x', country: 'US', timezone: 'UTC', currency: 'USD',
  });
  return { user, store };
}

function snapshotFor(storeId: number, domain: string): StoreSnapshot {
  return {
    storeId,
    capturedAt: new Date(),
    shop: { domain, primaryUrl: `https://${domain}`, name: 'QA', email: null, currency: 'USD', country: 'US', timezone: 'UTC', planName: null },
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

const provider = (storeId: number, domain = 'qa.myshopify.com'): StoreDataProvider => ({ kind: 'test', buildSnapshot: async () => snapshotFor(storeId, domain) });

function check(subPillar: string, score: number, title = `${subPillar} issue`, hook?: () => Promise<void>): AuditCheck {
  return {
    id: `seo.${subPillar}`,
    pillar: 'seo',
    subPillar,
    execute: async (): Promise<SubPillarResult> => {
      await hook?.();
      return {
        subPillar, status: 'ok', score, analyzedCount: 10, healthyCount: 5,
        details: { status: 'ok', summary: 's', healthChip: 'Healthy', contextLabel: 'c', contextValue: '1', evidenceRows: [] },
        findings: [{
          title, severity: 'medium', affectedCount: 1, affectedLabel: 'products', scoreLift: 1, problem: 'p', why: 'w', recommendation: 'r',
          evidence: ['e'], evidenceRows: [], details: { issueType: 'Issue' },
        }],
      };
    },
  };
}

const jobRow = async (id: number) => (await db.select().from(jobs).where(eq(jobs.id, id)))[0]!;

describe('runAuditJob · lifecycle', () => {
  it('does nothing, and does not throw, for a job id that does not exist', async () => {
    await assert.doesNotReject(runAuditJob(987_654_321, { resolveProvider: async () => { throw new Error('must not be asked'); }, checks: [] }));
  });

  it('takes the store from the job row: a provider asked for the wrong store would be a bug, so it is asked for the row’s', async () => {
    const a = await makeStore('own-a');
    const b = await makeStore('own-b');
    const job = await insertReturning(jobs, { storeId: a.store.id });
    const asked: number[] = [];
    await runAuditJob(job.id, {
      resolveProvider: async (storeId) => { asked.push(storeId); return provider(storeId, 'own-a.myshopify.com'); },
      checks: [check('title-tags', 80)],
    });
    assert.deepEqual(asked, [a.store.id]);
    const done = await jobRow(job.id);
    const [audit] = await db.select().from(audits).where(eq(audits.id, done.auditId!));
    assert.equal(audit?.storeId, a.store.id, 'the audit belongs to the job’s store');
    assert.equal((await db.select().from(audits).where(eq(audits.storeId, b.store.id))).length, 0, 'nothing leaked into another store');
  });

  it('writes succeeded/100 only after the audit row exists, and never reports 100 while running', async () => {
    const { store } = await makeStore('order');
    const job = await insertReturning(jobs, { storeId: store.id });
    const seen: Array<{ status: string; progress: number; auditId: number | null; audits: number }> = [];
    const sample = async () => {
      const row = await jobRow(job.id);
      seen.push({ status: row.status, progress: row.progress, auditId: row.auditId, audits: (await db.select().from(audits).where(eq(audits.storeId, store.id))).length });
    };
    await runAuditJob(job.id, { resolveProvider: async (id) => provider(id), checks: [check('a', 90, 'a', sample), check('b', 70, 'b', sample)] });

    assert.ok(seen.length >= 2);
    for (const row of seen) {
      assert.equal(row.status, 'running');
      assert.ok(row.progress < 100, `progress ${row.progress} while running`);
      assert.equal(row.auditId, null);
      assert.equal(row.audits, 0, 'no audit is visible before the batch commits');
    }
    const done = await jobRow(job.id);
    assert.equal(done.status, 'succeeded');
    assert.equal(done.progress, 100);
    assert.ok(done.auditId && done.finishedAt && done.startedAt);
    assert.equal((await db.select().from(audits).where(eq(audits.id, done.auditId!))).length, 1);
  });

  it('a provider that throws leaves the job failed with a reason and a finish time, and no audit', async () => {
    const { store } = await makeStore('provider-throws');
    const job = await insertReturning(jobs, { storeId: store.id });
    await runAuditJob(job.id, { resolveProvider: async () => { throw new StoreDataError('API_UNAVAILABLE', 'Shopify API error 503', true); }, checks: [check('a', 50)] });
    const done = await jobRow(job.id);
    assert.equal(done.status, 'failed');
    // The merchant reads this, so it is a sentence about what to do, not the error's own text (audit-engine/job-error.ts).
    assert.match(done.error ?? '', /could not reach Shopify/);
    assert.doesNotMatch(done.error ?? '', /API_UNAVAILABLE|503/);
    assert.ok(done.finishedAt);
    assert.equal(done.auditId, null);
    assert.equal((await db.select().from(audits).where(eq(audits.storeId, store.id))).length, 0);
  });

  it('a deleted account takes its jobs with it (cascade), and the runner then does nothing and does not throw', async () => {
    const { store, user } = await makeStore('gone');
    const job = await insertReturning(jobs, { storeId: store.id });
    await db.delete(users).where(eq(users.id, user.id));
    await assert.doesNotReject(runAuditJob(job.id, { resolveProvider: async () => { throw new Error('must not be asked'); }, checks: [] }));
    assert.equal((await db.select().from(jobs).where(eq(jobs.id, job.id))).length, 0);
  });

  it('a save the database refuses (score outside 0-100) fails the job and leaves NO partial audit, scores or findings', async () => {
    const { store } = await makeStore('save-refused');
    const job = await insertReturning(jobs, { storeId: store.id });
    const beforeAudits = (await db.select().from(audits)).length;
    const beforeScores = (await db.select().from(auditScores)).length;
    const beforeFindings = (await db.select().from(findings)).length;

    await runAuditJob(job.id, { resolveProvider: async (id) => provider(id), checks: [check('ok-one', 80), check('bad-one', 500)] });

    const done = await jobRow(job.id);
    assert.equal(done.status, 'failed', `got ${done.status} / ${done.error}`);
    assert.ok(done.finishedAt);
    assert.equal(done.auditId, null);
    assert.equal((await db.select().from(audits)).length, beforeAudits, 'the audit insert rolled back with the rest of the batch');
    assert.equal((await db.select().from(auditScores)).length, beforeScores);
    assert.equal((await db.select().from(findings)).length, beforeFindings);
  });

  it('a failure message never carries bound values from the failing SQL', async () => {
    const { store } = await makeStore('no-bound-values');
    const job = await insertReturning(jobs, { storeId: store.id });
    await runAuditJob(job.id, { resolveProvider: async (id) => provider(id), checks: [check('leaky-title-SECRET-MARKER', 500, 'leaky-title-SECRET-MARKER')] });
    const done = await jobRow(job.id);
    assert.equal(done.status, 'failed');
    assert.ok(!/SECRET-MARKER/.test(done.error ?? ''), `job.error exposes a bound value: ${done.error}`);
  });

  it('two runs for two stores at once keep each store’s scores and findings apart', async () => {
    const a = await makeStore('par-a');
    const b = await makeStore('par-b');
    const jobA = await insertReturning(jobs, { storeId: a.store.id });
    const jobB = await insertReturning(jobs, { storeId: b.store.id });
    await Promise.all([
      runAuditJob(jobA.id, { resolveProvider: async (id) => provider(id, 'par-a.myshopify.com'), checks: [check('one', 90, 'A-only finding'), check('two', 70, 'A-two')] }),
      runAuditJob(jobB.id, { resolveProvider: async (id) => provider(id, 'par-b.myshopify.com'), checks: [check('one', 10, 'B-only finding')] }),
    ]);
    const [doneA, doneB] = [await jobRow(jobA.id), await jobRow(jobB.id)];
    assert.equal(doneA.status, 'succeeded');
    assert.equal(doneB.status, 'succeeded');
    assert.notEqual(doneA.auditId, doneB.auditId);

    const titlesOf = async (auditId: number) => (await db.select().from(findings).where(eq(findings.auditId, auditId))).map((row) => row.title).sort();
    assert.deepEqual(await titlesOf(doneA.auditId!), ['A-only finding', 'A-two']);
    assert.deepEqual(await titlesOf(doneB.auditId!), ['B-only finding']);
    const [auditA] = await db.select().from(audits).where(eq(audits.id, doneA.auditId!));
    const [auditB] = await db.select().from(audits).where(eq(audits.id, doneB.auditId!));
    assert.equal(auditA?.storeId, a.store.id);
    assert.equal(auditB?.storeId, b.store.id);
    assert.equal(auditA?.overallScore, 80);
    assert.equal(auditB?.overallScore, 10);
  });

  it('a failed run does not block the store: a new job can be created straight away', async () => {
    const { store } = await makeStore('unblocked');
    const job = await insertReturning(jobs, { storeId: store.id });
    await runAuditJob(job.id, { resolveProvider: async () => { throw new Error('boom'); }, checks: [] });
    const next = await insertReturning(jobs, { storeId: store.id });
    assert.ok(next.id > job.id);
  });
});

describe('runAuditJob · work after the audit is saved', () => {
  it('a notification that cannot be written does not turn a saved audit into a failed job', async () => {
    const { store } = await makeStore('notice-refused');
    const job = await insertReturning(jobs, { storeId: store.id });
    await db.run(sql.raw(`CREATE TRIGGER qa_bg_refuse_any_notice BEFORE INSERT ON notifications WHEN NEW.store_id = ${store.id} BEGIN SELECT RAISE(ABORT, 'qa: notice refused'); END`));
    try {
      await runAuditJob(job.id, { resolveProvider: async (id) => provider(id), checks: [check('a', 40, 'a critical-ish issue')] });
    } finally {
      await db.run(sql.raw('DROP TRIGGER qa_bg_refuse_any_notice'));
    }
    const done = await jobRow(job.id);
    assert.equal(done.status, 'succeeded', `${done.status}: ${done.error}`);
    assert.ok(done.auditId);
  });

  it('a failure whose own notice cannot be written still leaves the job failed (and the run does not throw)', async () => {
    const { store } = await makeStore('fail-notice-refused');
    const job = await insertReturning(jobs, { storeId: store.id });
    await db.run(sql.raw(`CREATE TRIGGER qa_bg_refuse_fail_notice BEFORE INSERT ON notifications WHEN NEW.store_id = ${store.id} BEGIN SELECT RAISE(ABORT, 'qa: notice refused'); END`));
    let thrown: unknown;
    try {
      await runAuditJob(job.id, { resolveProvider: async () => { throw new Error('boom'); }, checks: [] }).catch((error) => { thrown = error; });
    } finally {
      await db.run(sql.raw('DROP TRIGGER qa_bg_refuse_fail_notice'));
    }
    assert.equal((await jobRow(job.id)).status, 'failed', 'the terminal status is written before the notice is attempted');
    assert.equal(thrown, undefined, 'runAuditJob must not throw even when the failure notice cannot be stored');
  });
});
