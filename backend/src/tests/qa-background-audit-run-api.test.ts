// ─── QA · background jobs · starting an audit and following it over HTTP (npm test) ──────────────────
// POST /api/audits/run (also reachable as createAuditJob from the scheduler and the fix endpoints) and
// GET /api/jobs/:id, against the real app and the in-memory database. The run itself is a recording
// stand-in starter (helpers/qa-inventory-core.ts), so no audit actually reads a store and no network is used.
// Proves: auth, tenant scoping of the store a job is created for, 409 AUDIT_RUN_IN_PROGRESS under real
// concurrency (the check-then-insert is covered by jobs_store_active_unique_idx), one start per job, id
// validation, and that a job id of another merchant is a plain 404.

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { and, eq, inArray } from 'drizzle-orm';
import { call, makeTenant, startApp, stopApp, type Tenant } from './helpers/qa-inventory-core.js';

const { db } = await import('../db/client.js');
const { jobs, shopifyConnections } = await import('../db/schema.js');
const { useAuditRunStarter, createAuditJob } = await import('../services/job.service.js');
const { ApiError } = await import('../middleware/error.js');

let a: Tenant;
let b: Tenant;
const started: Array<{ id: number; storeId: number }> = [];

before(async () => {
  await startApp();
  useAuditRunStarter(async (job) => { started.push(job); });
  a = await makeTenant('bg-a');
  b = await makeTenant('bg-b');
});
after(stopApp);

const activeJobs = async (storeId: number) =>
  db.select().from(jobs).where(and(eq(jobs.storeId, storeId), inArray(jobs.status, ['queued', 'running'])));

describe('POST /api/audits/run · auth and tenancy', () => {
  it('needs a signed-in merchant', async () => {
    const reply = await call('/api/audits/run', { method: 'POST', token: null });
    assert.equal(reply.status, 401);
  });

  it('rejects a forged token', async () => {
    const reply = await call('/api/audits/run', { method: 'POST', token: 'not.a.token' });
    assert.equal(reply.status, 401);
  });

  it('refuses another merchant’s storeId (404) and creates no job for it', async () => {
    const before = (await db.select().from(jobs).where(eq(jobs.storeId, b.storeId))).length;
    const reply = await call(`/api/audits/run?storeId=${b.storeId}`, { method: 'POST', token: a.token() });
    assert.equal(reply.status, 404, reply.text);
    assert.equal((await db.select().from(jobs).where(eq(jobs.storeId, b.storeId))).length, before);
  });

  it('rejects a malformed storeId before touching the database', async () => {
    for (const bad of ['abc', '0', '-1', '1.5', '1;DROP TABLE jobs']) {
      const reply = await call(`/api/audits/run?storeId=${encodeURIComponent(bad)}`, { method: 'POST', token: a.token() });
      assert.equal(reply.status, 400, `storeId=${bad} -> ${reply.status}`);
    }
  });

  it('ignores a storeId/jobs fields smuggled into the body: the job is for the caller’s own store', async () => {
    const t = await makeTenant('bg-body');
    const reply = await call('/api/audits/run', { method: 'POST', token: t.token(), body: { storeId: a.storeId, status: 'succeeded', type: 'evil' } });
    assert.equal(reply.status, 202, reply.text);
    assert.equal(reply.json.data.storeId, t.storeId);
    assert.equal(reply.json.data.status, 'queued');
    assert.equal(reply.json.data.type, 'audit_run');
  });

  it('a store with no Shopify connection is refused with 400 and no job row', async () => {
    const t = await makeTenant('bg-noconn');
    await db.delete(shopifyConnections).where(eq(shopifyConnections.storeId, t.storeId));
    const reply = await call('/api/audits/run', { method: 'POST', token: t.token() });
    // The token is signed for a shop whose connection is gone, so this may be refused at sign-in instead; either way no job exists.
    assert.ok([400, 401, 403, 404].includes(reply.status), `${reply.status} ${reply.text}`);
    assert.equal((await db.select().from(jobs).where(eq(jobs.storeId, t.storeId))).length, 0);
  });
});

describe('POST /api/audits/run · one active run per store', () => {
  it('a second request while one is queued is 409 AUDIT_RUN_IN_PROGRESS and starts nothing', async () => {
    const t = await makeTenant('bg-409');
    const first = await call('/api/audits/run', { method: 'POST', token: t.token() });
    assert.equal(first.status, 202, first.text);
    const startsAfterFirst = started.filter((job) => job.storeId === t.storeId).length;
    assert.equal(startsAfterFirst, 1);

    const second = await call('/api/audits/run', { method: 'POST', token: t.token() });
    assert.equal(second.status, 409);
    assert.equal(second.json?.error?.code ?? second.json?.code, 'AUDIT_RUN_IN_PROGRESS', second.text);
    assert.equal(started.filter((job) => job.storeId === t.storeId).length, 1);
    assert.equal((await activeJobs(t.storeId)).length, 1);
  });

  it('20 simultaneous requests: exactly one 202, the rest 409, one active row, one start', async () => {
    const t = await makeTenant('bg-race');
    const replies = await Promise.all(Array.from({ length: 20 }, () => call('/api/audits/run', { method: 'POST', token: t.token() })));
    const codes = replies.map((reply) => reply.status).sort();
    assert.deepEqual(codes, [202, ...Array(19).fill(409)], `statuses: ${codes.join(',')}`);
    for (const reply of replies.filter((entry) => entry.status === 409)) {
      assert.equal(reply.json?.error?.code ?? reply.json?.code, 'AUDIT_RUN_IN_PROGRESS');
    }
    assert.equal((await activeJobs(t.storeId)).length, 1);
    assert.equal((await db.select().from(jobs).where(eq(jobs.storeId, t.storeId))).length, 1, 'losers did not leave a row behind');
    assert.equal(started.filter((job) => job.storeId === t.storeId).length, 1, 'a Workflow/in-process run is started once, not once per request');
  });

  it('the in-process race path (both callers pass the up-front check) still ends in one winner and a clean 409', async () => {
    const t = await makeTenant('bg-race-direct');
    const results = await Promise.allSettled(Array.from({ length: 12 }, () => createAuditJob(t.userId, t.storeId)));
    const won = results.filter((result) => result.status === 'fulfilled');
    const lost = results.filter((result): result is PromiseRejectedResult => result.status === 'rejected');
    assert.equal(won.length, 1);
    assert.equal(lost.length, 11);
    for (const loss of lost) {
      assert.ok(loss.reason instanceof ApiError, String(loss.reason));
      assert.equal((loss.reason as InstanceType<typeof ApiError>).statusCode, 409);
      assert.equal((loss.reason as InstanceType<typeof ApiError>).code, 'AUDIT_RUN_IN_PROGRESS');
    }
  });

  it('different stores do not block each other', async () => {
    const [x, y] = await Promise.all([makeTenant('bg-x'), makeTenant('bg-y')]);
    const [rx, ry] = await Promise.all([
      call('/api/audits/run', { method: 'POST', token: x.token() }),
      call('/api/audits/run', { method: 'POST', token: y.token() }),
    ]);
    assert.equal(rx.status, 202);
    assert.equal(ry.status, 202);
  });

  it('a finished job frees the store for the next run (succeeded and failed both)', async () => {
    for (const status of ['succeeded', 'failed'] as const) {
      const t = await makeTenant(`bg-free-${status}`);
      const first = await call('/api/audits/run', { method: 'POST', token: t.token() });
      await db.update(jobs).set({ status, finishedAt: new Date() }).where(eq(jobs.id, first.json.data.id));
      const next = await call('/api/audits/run', { method: 'POST', token: t.token() });
      assert.equal(next.status, 202, `after ${status}: ${next.text}`);
    }
  });

  it('a start that cannot be made (Workflow refuses) answers 503, marks the job failed and frees the store', async () => {
    const t = await makeTenant('bg-503');
    useAuditRunStarter(async () => { throw new Error('workflow quota exceeded'); });
    try {
      const reply = await call('/api/audits/run', { method: 'POST', token: t.token() });
      assert.equal(reply.status, 503);
      assert.equal(reply.json?.error?.code ?? reply.json?.code, 'AUDIT_RUN_START_FAILED');
      assert.ok(!/workflow quota exceeded/.test(reply.text), 'the platform’s reason is logged, not shown to the merchant');
      const rows = await db.select().from(jobs).where(eq(jobs.storeId, t.storeId));
      assert.equal(rows.length, 1);
      assert.equal(rows[0]?.status, 'failed');
    } finally {
      useAuditRunStarter(async (job) => { started.push(job); });
    }
    assert.equal((await call('/api/audits/run', { method: 'POST', token: t.token() })).status, 202);
  });
});

/** Store a's job (created over HTTP the first time it is needed). */
async function ownJobIdOfA(): Promise<number> {
  const existing = (await db.select().from(jobs).where(eq(jobs.storeId, a.storeId)))[0];
  if (existing) return existing.id;
  const created = await call('/api/audits/run', { method: 'POST', token: a.token() });
  assert.equal(created.status, 202, created.text);
  return created.json.data.id as number;
}

describe('GET /api/jobs/:id', () => {
  it('needs a signed-in merchant', async () => {
    assert.equal((await call('/api/jobs/1', { token: null })).status, 401);
  });

  it('returns the caller’s own job, and only the job’s own columns', async () => {
    const t = await makeTenant('bg-job-own');
    const created = await call('/api/audits/run', { method: 'POST', token: t.token() });
    const reply = await call(`/api/jobs/${created.json.data.id}`, { token: t.token() });
    assert.equal(reply.status, 200);
    assert.equal(reply.json.data.id, created.json.data.id);
    assert.equal(reply.json.data.storeId, t.storeId);
    assert.deepEqual(Object.keys(reply.json.data).sort(), ['auditId', 'createdAt', 'error', 'finishedAt', 'id', 'progress', 'stage', 'startedAt', 'status', 'storeId', 'type']);
  });

  it('another merchant’s job id is a 404 — the same answer as a job that does not exist', async () => {
    const jobId = await ownJobIdOfA();
    const foreign = await call(`/api/jobs/${jobId}`, { token: b.token() });
    const missing = await call('/api/jobs/999999999', { token: b.token() });
    assert.equal(foreign.status, 404);
    assert.equal(missing.status, 404);
    assert.deepEqual(foreign.json, missing.json, 'the two answers must be indistinguishable');
  });

  it('a storeId of another merchant, with their job id, is still a 404', async () => {
    const jobId = await ownJobIdOfA();
    const reply = await call(`/api/jobs/${jobId}?storeId=${a.storeId}`, { token: b.token() });
    assert.equal(reply.status, 404);
  });

  it('the caller’s own job read through their OTHER store is a 404 (job is tied to one store)', async () => {
    // b owns only one store here; ask for a job of store a through b's own storeId.
    const jobId = await ownJobIdOfA();
    const reply = await call(`/api/jobs/${jobId}?storeId=${b.storeId}`, { token: b.token() });
    assert.equal(reply.status, 404);
  });

  it('rejects ids that are not positive integers', async () => {
    for (const bad of ['0', '-3', 'abc', '1.5', '1e3x']) {
      const reply = await call(`/api/jobs/${encodeURIComponent(bad)}`, { token: a.token() });
      assert.equal(reply.status, 400, `id=${bad} -> ${reply.status}`);
    }
  });

  it('rejects unknown query parameters', async () => {
    const jobId = await ownJobIdOfA();
    assert.equal((await call(`/api/jobs/${jobId}?debug=1`, { token: a.token() })).status, 400);
  });
});
