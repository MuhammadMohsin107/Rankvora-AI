// ─── QA · background jobs · the scheduled sweeps (npm test) ──────────────────────────────────────────
// What the */30 cron runs (services/scheduled-work.service.ts) against the in-memory database, with a recording
// stand-in for the thing that starts a run. No Cloudflare, no Shopify, no network, no AI.
// Proves: stuck-job thresholds at their exact edges, bulk close-out, ordering (a freed store is queued in the same
// tick), auto-analysis tenancy / caps / overlap safety / per-store fault isolation, and the weekly summary's
// once-per-Monday claim under overlapping ticks, including the hand-back when the notice cannot be written.

import assert from 'node:assert/strict';
import { after, describe, it } from 'node:test';
import { and, eq, inArray, sql } from 'drizzle-orm';
import './helpers/database.js';
import { closeDatabase, db } from '../db/client.js';
import { insertReturning } from '../db/returning.js';
import { audits, findings, jobs, notifications, shopifyConnections, stores, users } from '../db/schema.js';
import { env } from '../config/env.js';
import { encryptToken } from '../lib/crypto.js';
import { runDueAutoAnalyses } from '../services/auto-analysis.service.js';
import { failStuckJobs, useAuditRunStarter } from '../services/job.service.js';
import { runScheduledWork } from '../services/scheduled-work.service.js';
import { runWeeklySummaries } from '../services/weekly-summary.service.js';
import { recordStatements } from './helpers/qa-database-d1.js';

after(() => closeDatabase());

const NOW = new Date('2026-12-14T09:00:00.000Z'); // a Monday, 09:00 UTC
const minutesBefore = (minutes: number, at = NOW) => new Date(at.getTime() - minutes * 60_000);

let n = 0;
async function makeStore(options: { connected?: boolean; autoAnalysis?: boolean; frequency?: string; timezone?: string; notifyWeekly?: boolean; tag?: string } = {}) {
  n += 1;
  const user = await insertReturning(users, {
    fullName: `Sweep ${n}`, email: `sweep-${options.tag ?? 's'}-${process.pid}-${n}@qa.example`, notifyWeeklySummary: options.notifyWeekly ?? true,
  });
  const store = await insertReturning(stores, {
    ownerId: user.id, workspaceName: `W${n}`, name: `S${n}`, url: `https://sweep-${n}.myshopify.com`, platform: 'Shopify', industry: 'x', country: 'US',
    timezone: options.timezone ?? 'UTC', currency: 'USD', autoAnalysis: options.autoAnalysis ?? true, analysisFrequency: options.frequency ?? 'Daily',
  });
  if (options.connected ?? true) {
    await insertReturning(shopifyConnections, { storeId: store.id, shopDomain: `sweep-${n}.myshopify.com`, accessTokenEncrypted: encryptToken('qa-not-a-real-token'), scope: 'read_products' });
  }
  return { user, store, shop: `sweep-${n}.myshopify.com` };
}

async function seedAudit(storeId: number, shop: string, runAt: Date, score = 70) {
  return insertReturning(audits, { storeId, overallScore: score, source: 'engine', runAt, metadata: { overallAvailable: true, shopDomain: shop } });
}

const jobsOf = (storeId: number) => db.select().from(jobs).where(eq(jobs.storeId, storeId));

// Every run the scheduler starts, in order.
const started: Array<{ id: number; storeId: number }> = [];
useAuditRunStarter(async (job) => { started.push(job); });

/** Auto-analysis considers every store in the shared database, so each test switches the others off first. */
async function isolate(...keep: number[]) {
  await db.update(stores).set({ autoAnalysis: false }).where(sql`${stores.id} NOT IN (${sql.join(keep.map((id) => sql`${id}`), sql`, `)})`);
}

describe('failStuckJobs · thresholds at their edges', () => {
  it('running is closed only STRICTLY past 40 min, queued only STRICTLY past 15 min', async () => {
    const mk = async (state: { status: string; startedAt?: Date; createdAt: Date }) => {
      const { store } = await makeStore({ tag: 'edge', autoAnalysis: false });
      return (await insertReturning(jobs, { storeId: store.id, ...state })).id;
    };
    const ids = {
      run40: await mk({ status: 'running', startedAt: minutesBefore(40), createdAt: minutesBefore(41) }),
      run40plus: await mk({ status: 'running', startedAt: new Date(minutesBefore(40).getTime() - 1), createdAt: minutesBefore(41) }),
      queue15: await mk({ status: 'queued', createdAt: minutesBefore(15) }),
      queue15plus: await mk({ status: 'queued', createdAt: new Date(minutesBefore(15).getTime() - 1) }),
    };
    assert.equal(await failStuckJobs(NOW), 2);
    const status = Object.fromEntries((await db.select().from(jobs).where(inArray(jobs.id, Object.values(ids)))).map((row) => [row.id, row.status]));
    assert.equal(status[ids.run40], 'running');
    assert.equal(status[ids.run40plus], 'failed');
    assert.equal(status[ids.queue15], 'queued');
    assert.equal(status[ids.queue15plus], 'failed');
  });

  it('the thresholds sit outside the Workflow step timeout (30 min) and the cron interval, so a live run is never swept', () => {
    assert.ok(env.stuckJobRunningMs > 30 * 60_000, 'running cut-off must exceed the 30-minute Workflow step timeout in worker.ts');
    assert.ok(env.stuckJobQueuedMs >= 5 * 60_000);
  });

  it('closes 250 stuck jobs in one statement (no bound-value or batch limit)', async () => {
    const ids: number[] = [];
    for (let i = 0; i < 250; i += 1) {
      const { store } = await makeStore({ tag: 'bulk', autoAnalysis: false });
      ids.push(store.id);
    }
    for (let start = 0; start < ids.length; start += 10) {
      await db.insert(jobs).values(ids.slice(start, start + 10).map((storeId) => ({ storeId, status: 'running', startedAt: minutesBefore(90), createdAt: minutesBefore(91) })));
    }
    const statements = await recordStatements(async () => { assert.equal(await failStuckJobs(NOW), 250); });
    assert.equal(statements.length, 1, `${statements.length} statements for 250 stuck jobs`);
    const closed = await db.select({ id: jobs.id }).from(jobs).where(and(eq(jobs.status, 'failed'), eq(jobs.finishedAt, NOW), sql`${jobs.storeId} >= ${Math.min(...ids)}`));
    assert.equal(closed.length, 250);
  });

  it('frees the store: a new run can be created straight after the sweep', async () => {
    const { store } = await makeStore({ tag: 'free', autoAnalysis: false });
    await insertReturning(jobs, { storeId: store.id, status: 'running', startedAt: minutesBefore(60), createdAt: minutesBefore(61) });
    await assert.rejects(insertReturning(jobs, { storeId: store.id }), (error: Error & { cause?: Error }) => /UNIQUE/i.test(error.cause?.message ?? error.message));
    await failStuckJobs(NOW);
    assert.ok((await insertReturning(jobs, { storeId: store.id })).id);
  });
});

describe('runScheduledWork · against the real sweeps', () => {
  it('closes a dead run first, so the same tick can queue that store’s re-analysis', async () => {
    const { store } = await makeStore({ tag: 'order' });
    await isolate(store.id);
    await insertReturning(jobs, { storeId: store.id, status: 'running', startedAt: minutesBefore(70), createdAt: minutesBefore(71) });
    started.length = 0;
    const result = await runScheduledWork(NOW);
    assert.ok((result.stuckJobsClosed ?? 0) >= 1);
    assert.equal(result.autoAnalysis?.started, 1, JSON.stringify(result));
    assert.deepEqual(result.failures, []);
    assert.equal(started.length, 1);
    assert.equal(started[0]?.storeId, store.id);
  });

  it('honours the operator switches: AUTO_ANALYSIS_ENABLED=false and WEEKLY_SUMMARY_ENABLED=false stop their part', async () => {
    const { store } = await makeStore({ tag: 'switch' });
    await isolate(store.id);
    started.length = 0;
    const was = { auto: env.autoAnalysisEnabled, weekly: env.weeklySummaryEnabled };
    (env as { autoAnalysisEnabled: boolean }).autoAnalysisEnabled = false;
    (env as { weeklySummaryEnabled: boolean }).weeklySummaryEnabled = false;
    try {
      const result = await runScheduledWork(NOW);
      assert.equal(result.autoAnalysis, null);
      assert.equal(result.weeklySummary, null);
      assert.equal(started.length, 0);
      assert.equal(result.stuckJobsClosed, 0, 'stuck-job close-out is not switchable: it must always run');
    } finally {
      (env as { autoAnalysisEnabled: boolean }).autoAnalysisEnabled = was.auto;
      (env as { weeklySummaryEnabled: boolean }).weeklySummaryEnabled = was.weekly;
    }
  });
});

describe('runDueAutoAnalyses', () => {
  it('queues a run for the store’s own row — the job is created for the store the DB row names, with its owner as the actor', async () => {
    const a = await makeStore({ tag: 'own-a' });
    const b = await makeStore({ tag: 'own-b', autoAnalysis: false });
    await isolate(a.store.id, b.store.id);
    started.length = 0;
    const sweep = await runDueAutoAnalyses(NOW);
    assert.deepEqual(sweep, { considered: 1, started: 1, skipped: 0 });
    assert.equal((await jobsOf(a.store.id)).length, 1);
    assert.equal((await jobsOf(b.store.id)).length, 0, 'a store with auto-analysis off is never touched');
  });

  it('does not queue a store analysed more recently than its interval, a disconnected store, or one with an unknown frequency', async () => {
    const fresh = await makeStore({ tag: 'fresh', frequency: 'Weekly' });
    await seedAudit(fresh.store.id, fresh.shop, minutesBefore(60));
    const off = await makeStore({ tag: 'noconn', connected: false });
    const odd = await makeStore({ tag: 'odd', frequency: 'Hourly' });
    await isolate(fresh.store.id, off.store.id, odd.store.id);
    const sweep = await runDueAutoAnalyses(NOW);
    assert.equal(sweep.started, 0);
    assert.equal(sweep.considered, 3);
    for (const id of [fresh.store.id, off.store.id, odd.store.id]) assert.equal((await jobsOf(id)).length, 0);
  });

  it('a store that has an uninstalled connection is treated as disconnected', async () => {
    const { store } = await makeStore({ tag: 'uninstalled' });
    await db.update(shopifyConnections).set({ uninstalledAt: NOW }).where(eq(shopifyConnections.storeId, store.id));
    await isolate(store.id);
    assert.equal((await runDueAutoAnalyses(NOW)).started, 0);
  });

  it('two overlapping cron ticks start ONE run per store', async () => {
    const { store } = await makeStore({ tag: 'overlap' });
    await isolate(store.id);
    started.length = 0;
    const [x, y] = await Promise.all([runDueAutoAnalyses(NOW), runDueAutoAnalyses(NOW)]);
    assert.equal(x.started + y.started, 1, JSON.stringify([x, y]));
    assert.equal((await jobsOf(store.id)).length, 1);
    assert.equal(started.length, 1);
  });

  it('a run already in flight is skipped quietly, not queued twice', async () => {
    const { store } = await makeStore({ tag: 'inflight' });
    await isolate(store.id);
    await insertReturning(jobs, { storeId: store.id, status: 'running', startedAt: minutesBefore(5), createdAt: minutesBefore(6) });
    const sweep = await runDueAutoAnalyses(NOW);
    assert.equal(sweep.started, 0);
    assert.equal(sweep.skipped, 1);
    assert.equal((await jobsOf(store.id)).length, 1);
  });

  it('the per-sweep cap holds, and what it defers is picked up by the next sweep', async () => {
    const made = [];
    for (let i = 0; i < 5; i += 1) made.push(await makeStore({ tag: 'cap' }));
    const ids = made.map((entry) => entry.store.id);
    await isolate(...ids);
    const first = await runDueAutoAnalyses(NOW);
    assert.equal(first.started, env.autoAnalysisMaxPerSweep);
    assert.equal(first.skipped, 5 - env.autoAnalysisMaxPerSweep);
    // The three runs are now active; finish them as a real run would, with a saved audit.
    for (const job of await db.select().from(jobs).where(inArray(jobs.storeId, ids))) {
      await db.update(jobs).set({ status: 'succeeded', finishedAt: NOW }).where(eq(jobs.id, job.id));
      const owner = made.find((entry) => entry.store.id === job.storeId)!;
      await seedAudit(job.storeId, owner.shop, NOW);
    }
    const second = await runDueAutoAnalyses(new Date(NOW.getTime() + 60_000));
    assert.equal(second.started, 5 - env.autoAnalysisMaxPerSweep, 'the deferred stores run next');
  });

  it('one store failing to start does not stop the others, and the failure is not thrown', async () => {
    const bad = await makeStore({ tag: 'bad' });
    const good = await makeStore({ tag: 'good' });
    await isolate(bad.store.id, good.store.id);
    useAuditRunStarter(async (job) => {
      if (job.storeId === bad.store.id) throw new Error('workflow refused');
      started.push(job);
    });
    started.length = 0;
    try {
      await assert.doesNotReject(runDueAutoAnalyses(NOW));
    } finally {
      useAuditRunStarter(async (job) => { started.push(job); });
    }
    assert.equal((await jobsOf(good.store.id)).length, 1);
    assert.equal((await jobsOf(bad.store.id))[0]?.status, 'failed', 'the refused start is closed out, so the store is not blocked');
  });

  it('measured cost: the queries one cron tick spends per store that is NOT due (D1 allows 1,000 per invocation on Paid, 50 on Free)', async () => {
    const stores_: number[] = [];
    for (let i = 0; i < 20; i += 1) {
      const entry = await makeStore({ tag: 'cost', frequency: 'Monthly' });
      await seedAudit(entry.store.id, entry.shop, minutesBefore(60));
      stores_.push(entry.store.id);
    }
    await isolate(...stores_);
    const statements = await recordStatements(async () => { assert.equal((await runDueAutoAnalyses(NOW)).started, 0); });
    const perStore = (statements.length - 1) / stores_.length;
    console.log(`[qa-background] auto-analysis sweep: ${statements.length} statements for ${stores_.length} not-due stores = ${perStore} per store`);
    assert.ok(perStore <= 4, `${perStore} queries per idle store`);
  });
});

describe('runWeeklySummaries', () => {
  const summariesOf = (storeId: number) => db.select().from(notifications).where(and(eq(notifications.storeId, storeId), eq(notifications.type, 'weekly_summary')));

  async function analysedStore(tag: string, options: Parameters<typeof makeStore>[0] = {}) {
    const entry = await makeStore({ tag, autoAnalysis: false, ...options });
    const audit = await seedAudit(entry.store.id, entry.shop, minutesBefore(60 * 24 * 2), 64);
    await insertReturning(findings, { auditId: audit.id, pillar: 'seo', subPillar: 'titles', title: 'Titles are short', severity: 'high', affectedCount: 4, affectedLabel: 'products', why: 'w', recommendation: 'r' });
    return entry;
  }

  it('writes one notice for the right store on a Monday, and not a second on the next tick', async () => {
    const a = await analysedStore('wk-a');
    const b = await analysedStore('wk-b');
    const first = await runWeeklySummaries(NOW);
    assert.ok(first.written >= 2);
    assert.equal((await summariesOf(a.store.id)).length, 1);
    assert.equal((await summariesOf(b.store.id)).length, 1);
    const again = await runWeeklySummaries(new Date(NOW.getTime() + 30 * 60_000));
    assert.equal(again.written, 0);
    assert.equal((await summariesOf(a.store.id)).length, 1);
    const notice = (await summariesOf(a.store.id))[0]!;
    assert.ok(notice.message.includes('Titles are short'), 'the summary reads the store’s own latest findings');
    assert.ok(!(await summariesOf(b.store.id))[0]!.message.includes('undefined'));
  });

  it('two overlapping ticks write ONE notice (the week is claimed before it is written)', async () => {
    const entry = await analysedStore('wk-overlap');
    const [x, y, z] = await Promise.all([runWeeklySummaries(NOW), runWeeklySummaries(NOW), runWeeklySummaries(NOW)]);
    void [x, y, z];
    assert.equal((await summariesOf(entry.store.id)).length, 1);
  });

  it('writes nothing on any other day, for an owner who switched it off, for a never-analysed store, or for a disconnected store', async () => {
    const tuesday = new Date(NOW.getTime() + 24 * 60 * 60_000);
    const off = await analysedStore('wk-off', { notifyWeekly: false });
    const never = await makeStore({ tag: 'wk-never', autoAnalysis: false });
    const gone = await analysedStore('wk-gone', { connected: false });
    const day = await analysedStore('wk-tue');
    await runWeeklySummaries(tuesday);
    await runWeeklySummaries(NOW);
    assert.equal((await summariesOf(off.store.id)).length, 0);
    assert.equal((await summariesOf(never.store.id)).length, 0);
    assert.equal((await summariesOf(gone.store.id)).length, 0);
    assert.equal((await summariesOf(day.store.id)).length, 1, 'only the Monday tick wrote it');
  });

  it('hands the claim back when the notice cannot be written, so a later tick the same day retries', async () => {
    const entry = await analysedStore('wk-retry');
    await db.run(sql.raw(`CREATE TRIGGER qa_bg_refuse_notice BEFORE INSERT ON notifications WHEN NEW.store_id = ${entry.store.id} BEGIN SELECT RAISE(ABORT, 'qa: notice refused'); END`));
    try {
      const failed = await runWeeklySummaries(NOW);
      assert.ok(failed.skipped >= 1);
      assert.equal((await summariesOf(entry.store.id)).length, 0);
      const [row] = await db.select({ at: stores.weeklySummaryAt }).from(stores).where(eq(stores.id, entry.store.id));
      assert.equal(row?.at, null, 'the stamp was restored, not left claiming a summary that does not exist');
    } finally {
      await db.run(sql.raw('DROP TRIGGER qa_bg_refuse_notice'));
    }
    await runWeeklySummaries(new Date(NOW.getTime() + 30 * 60_000));
    assert.equal((await summariesOf(entry.store.id)).length, 1);
  });

  it('uses each store’s own timezone for “Monday”', async () => {
    // 2026-12-13 20:00 UTC is Monday 09:00 in Pacific/Auckland (UTC+13) and still Sunday in UTC.
    const sundayEvening = new Date('2026-12-13T20:00:00.000Z');
    const nz = await analysedStore('wk-nz', { timezone: 'Pacific/Auckland' });
    const utc = await analysedStore('wk-utc', { timezone: 'UTC' });
    await runWeeklySummaries(sundayEvening);
    assert.equal((await summariesOf(nz.store.id)).length, 1);
    assert.equal((await summariesOf(utc.store.id)).length, 0);
  });

  it('measured cost: the queries one Monday tick spends per store whose summary is written (D1 allows 1,000 per invocation on Paid, 50 on Free)', async () => {
    const made = [];
    for (let i = 0; i < 6; i += 1) made.push(await analysedStore('wk-cost'));
    await db.update(stores).set({ weeklySummaryAt: NOW }).where(sql`${stores.id} NOT IN (${sql.join(made.map((entry) => sql`${entry.store.id}`), sql`, `)})`);
    const statements = await recordStatements(async () => { assert.equal((await runWeeklySummaries(NOW)).written, 6); });
    const perStore = (statements.length - 1) / 6;
    console.log(`[qa-background] weekly summary sweep: ${statements.length} statements for 6 written summaries = ${perStore} per store`);
    assert.ok(perStore <= 20, `${perStore} queries per written summary`);
  });
});
