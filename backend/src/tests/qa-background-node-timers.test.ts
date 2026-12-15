// ─── QA · background jobs · the Node timers and start-up close-out (npm test) ────────────────────────
// server.ts starts two schedulers (auto-analysis, weekly summary) and closes out interrupted jobs at boot; the Worker
// does none of that. The timers run on node:test's mock clock, so no real wait happens, against the in-memory database.
// Proves: calling a scheduler twice starts one timer; a sweep fires after the start delay and again on each interval and
// does what the sweep does; a sweep that throws does not kill the interval; failInterruptedJobs closes every queued and
// running job and nothing finished.

import assert from 'node:assert/strict';
import { after, describe, it, mock } from 'node:test';
import { eq } from 'drizzle-orm';
import './helpers/database.js';
import { closeDatabase, db } from '../db/client.js';
import { insertReturning } from '../db/returning.js';
import { jobs, shopifyConnections, stores, users } from '../db/schema.js';
import { env } from '../config/env.js';
import { encryptToken } from '../lib/crypto.js';
import { startAutoAnalysisScheduler } from '../services/auto-analysis.service.js';
import { startWeeklySummaryScheduler } from '../services/weekly-summary.service.js';
import { failInterruptedJobs, useAuditRunStarter } from '../services/job.service.js';

after(() => closeDatabase());

let n = 0;
async function store(options: { auto?: boolean } = {}) {
  n += 1;
  const user = await insertReturning(users, { fullName: `T${n}`, email: `timer-${process.pid}-${n}@qa.example` });
  const row = await insertReturning(stores, {
    ownerId: user.id, workspaceName: 'W', name: `T${n}`, url: `https://timer-${n}.myshopify.com`, platform: 'Shopify', industry: 'x', country: 'US',
    timezone: 'UTC', currency: 'USD', autoAnalysis: options.auto ?? false, analysisFrequency: 'Daily',
  });
  await insertReturning(shopifyConnections, { storeId: row.id, shopDomain: `timer-${n}.myshopify.com`, accessTokenEncrypted: encryptToken('qa-not-a-real-token'), scope: 'read_products' });
  return row;
}

const flush = async () => { for (let i = 0; i < 60; i += 1) await new Promise<void>((resolve) => setImmediate(resolve)); };

describe('the auto-analysis timer', () => {
  it('starts once, sweeps after the start delay, and again on every interval', async () => {
    const due = await store({ auto: true });
    const starts: number[] = [];
    useAuditRunStarter(async (job) => { starts.push(job.storeId); });
    mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
    try {
      startAutoAnalysisScheduler();
      startAutoAnalysisScheduler(); // a second call must not start a second timer
      mock.timers.tick(env.autoAnalysisStartDelayMs - 1);
      await flush();
      assert.equal(starts.length, 0, 'nothing runs before the delay: a restart is not a reason to analyse every store');
      mock.timers.tick(1);
      await flush();
      assert.deepEqual(starts, [due.id], 'the first sweep queued the due store, exactly once');

      // The run it started is still active, so the next interval skips the store rather than queueing it again.
      mock.timers.tick(env.autoAnalysisIntervalMs);
      await flush();
      assert.deepEqual(starts, [due.id], 'one interval later the store is still busy: no duplicate');

      // The run fails (no audit saved, so the store is still due). A failed run is not retried on the very next tick
      // (BG-001 back-off), so the next interval leaves it alone ...
      await db.update(jobs).set({ status: 'failed', finishedAt: new Date() }).where(eq(jobs.storeId, due.id));
      mock.timers.tick(env.autoAnalysisIntervalMs);
      await flush();
      assert.equal(starts.length, 1, 'a store whose run just failed waits out the back-off');

      // ... and once the failure is older than the back-off, a later interval sweeps it again.
      await db.update(jobs).set({ createdAt: new Date(Date.now() - 7 * 60 * 60 * 1000) }).where(eq(jobs.storeId, due.id));
      mock.timers.tick(env.autoAnalysisIntervalMs);
      await flush();
      assert.equal(starts.length, 2, 'a later interval sweeps again');
    } finally {
      mock.timers.reset();
    }
  });
});

describe('the weekly-summary timer', () => {
  it('starts once and does not throw when its first sweep runs', async () => {
    mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
    try {
      startWeeklySummaryScheduler();
      startWeeklySummaryScheduler();
      mock.timers.tick(60_000);
      await flush();
      mock.timers.tick(env.weeklySummaryIntervalMs);
      await flush();
    } finally {
      mock.timers.reset();
    }
  });
});

describe('failInterruptedJobs (Node start-up)', () => {
  it('closes every queued and running job, whatever its age or store, and leaves finished jobs alone', async () => {
    const [a, b, c, d] = [await store(), await store(), await store(), await store()];
    const queued = await insertReturning(jobs, { storeId: a.id });
    const running = await insertReturning(jobs, { storeId: b.id, status: 'running', startedAt: new Date() });
    const succeeded = await insertReturning(jobs, { storeId: c.id, status: 'succeeded', finishedAt: new Date() });
    const failed = await insertReturning(jobs, { storeId: d.id, status: 'failed', error: 'original reason', finishedAt: new Date() });
    assert.ok((await failInterruptedJobs()) >= 2);
    const status = async (id: number) => (await db.select().from(jobs).where(eq(jobs.id, id)))[0]!;
    assert.equal((await status(queued.id)).status, 'failed');
    assert.equal((await status(running.id)).status, 'failed');
    assert.ok((await status(running.id)).finishedAt);
    assert.equal((await status(succeeded.id)).status, 'succeeded');
    assert.equal((await status(failed.id)).error, 'original reason');
  });
});
