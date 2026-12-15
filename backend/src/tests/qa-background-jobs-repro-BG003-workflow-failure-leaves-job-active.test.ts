// ─── REPRO BG-003: a Workflow step that dies leaves the job active until the sweep, up to ~70 minutes (npm test) ─────
// Expected to FAIL until fixed.
// worker.ts:137-143 runs the audit in ONE step (30-minute timeout, no retry) and does not catch a step failure. When the
// step times out, or the Workflow engine fails it before/while runAuditJob runs, run() rejects and nothing writes the job:
// it stays 'queued'/'running', which keeps jobs_store_active_unique_idx held, so every POST /api/audits/run answers 409
// AUDIT_RUN_IN_PROGRESS for the store. Only failStuckJobs closes it — after 40 min running / 15 min queued, and then only
// at the next */30 cron tick, i.e. 40-70 min after the start for a run that actually died at minute 30.
// Fix direction: wrap the step.do in try/catch inside AuditWorkflow.run and, on error, UPDATE jobs SET status='failed',
// error=..., finishedAt=now WHERE id=? AND status IN ('queued','running') (the same guard failStuckJobs uses), then rethrow.
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { eq } from 'drizzle-orm';
import './helpers/database.js';
import { closeDatabase, db } from '../db/client.js';
import { insertReturning } from '../db/returning.js';
import { jobs, linkScans, stores, users } from '../db/schema.js';
import { loadWorker } from './helpers/qa-background-worker.js';

let worker: Awaited<ReturnType<typeof loadWorker>>;
before(async () => { worker = await loadWorker(); });
after(() => closeDatabase());

let seq = 0;
async function jobFor(status: 'queued' | 'running') {
  seq += 1;
  const user = await insertReturning(users, { fullName: 'W', email: `bg003-${process.pid}-${status}-${seq}@qa.example` });
  const store = await insertReturning(stores, {
    ownerId: user.id, workspaceName: 'W', name: 'W', url: `https://bg003-${status}-${seq}.myshopify.com`, platform: 'Shopify', industry: 'x', country: 'US', timezone: 'UTC', currency: 'USD',
  });
  return insertReturning(jobs, { storeId: store.id, status, startedAt: status === 'running' ? new Date() : null });
}

const failingStep = (message: string) => ({
  do: async () => { throw new Error(message); },
});

describe('BG-003 a failed Workflow step closes its job', () => {
  for (const status of ['queued', 'running'] as const) {
    it(`step timeout while the job is '${status}' ends the job 'failed' at once`, async () => {
      const job = await jobFor(status);
      const workflow = new worker.AuditWorkflow({} as never, { DB: {} } as never);
      await workflow.run({ payload: { jobId: job.id }, timestamp: new Date(), instanceId: 'x' } as never, failingStep('Execution timed out after 1800000ms') as never).catch(() => undefined);
      const row = (await db.select().from(jobs).where(eq(jobs.id, job.id)))[0]!;
      assert.equal(row.status, 'failed', `the job is still '${row.status}' and the store is locked out of new runs`);
    });
  }
});

describe('BG-003 (link scans) a batch step that exhausts its retries closes its scan', () => {
  it('after the step fails for good the scan is not left active until the 30-minute heartbeat sweep', async () => {
    const job = await jobFor('queued'); // only to get a store
    const scan = await insertReturning(linkScans, { storeId: job.storeId, trigger: 'manual', status: 'running', startedAt: new Date() });
    const workflow = new worker.AuditWorkflow({} as never, { DB: {} } as never);
    await workflow.run({ payload: { linkScanId: scan.id }, timestamp: new Date(), instanceId: 'x' } as never, failingStep('batch failed after 2 retries') as never).catch(() => undefined);
    const row = (await db.select().from(linkScans).where(eq(linkScans.id, scan.id)))[0]!;
    assert.equal(row.status, 'failed', `the scan is still '${row.status}'; the store cannot start another until failStuckLinkScans (30 min of silence)`);
  });
});
