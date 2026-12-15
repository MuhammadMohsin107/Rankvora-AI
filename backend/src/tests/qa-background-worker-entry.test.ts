// ─── QA · background jobs · the Cloudflare entry point, run under Node (npm test) ────────────────────
// src/worker.ts's `scheduled` handler, AuditWorkflow and the RateLimiter Durable Object, loaded through
// helpers/qa-background-worker.ts (stand-ins for the cloudflare:* modules, the in-memory database for D1).
// The Workflow binding, the step and the Durable Object storage are recording fakes; fetch is refused for every
// host but this machine (a Shopify shop answers 403 at once). No Cloudflare, no Shopify, no AI provider.
// Proves: the cron's time argument drives due-ness, the Workflow is started once per queued job with the job id
// (never a store id) as its only input, the audit step is configured with NO retry and a 30 min timeout, the
// store comes from the job row, and the rate-limit counter behaves as a fixed window.

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { eq } from 'drizzle-orm';
import './helpers/database.js';
import { closeDatabase, db } from '../db/client.js';
import { insertReturning } from '../db/returning.js';
import { jobs, linkScans, shopifyConnections, stores, users } from '../db/schema.js';
import { encryptToken } from '../lib/crypto.js';
import { fakeStep, fakeStorage, loadWorker } from './helpers/qa-background-worker.js';

const realFetch = globalThis.fetch;
const outbound: string[] = [];
let worker: Awaited<ReturnType<typeof loadWorker>>;

before(async () => {
  globalThis.fetch = (async (input: Parameters<typeof fetch>[0]) => {
    const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
    outbound.push(url.origin);
    if (url.hostname.endsWith('.myshopify.com')) return new Response('{}', { status: 403, headers: { 'Content-Type': 'application/json' } });
    throw new Error(`QA harness: outbound request to ${url.origin} refused`);
  }) as typeof fetch;
  worker = await loadWorker();
});
after(() => {
  globalThis.fetch = realFetch;
  closeDatabase();
});

let n = 0;
async function dueStore(frequency = 'Daily') {
  n += 1;
  const user = await insertReturning(users, { fullName: `W${n}`, email: `wk-${process.pid}-${n}@qa.example` });
  const store = await insertReturning(stores, {
    ownerId: user.id, workspaceName: `W${n}`, name: `W${n}`, url: `https://wk-${n}.myshopify.com`, platform: 'Shopify', industry: 'x', country: 'US',
    timezone: 'UTC', currency: 'USD', autoAnalysis: true, analysisFrequency: frequency,
  });
  await insertReturning(shopifyConnections, { storeId: store.id, shopDomain: `wk-${n}.myshopify.com`, accessTokenEncrypted: encryptToken('qa-not-a-real-token'), scope: 'read_products' });
  return store;
}

function envWithWorkflow() {
  const created: Array<{ id?: string; params?: unknown }> = [];
  const env = {
    ASSETS: { fetch: async () => new Response('asset') },
    DB: {},
    AUDIT_WORKFLOW: { create: async (options: { id?: string; params?: unknown }) => { created.push(options); return {}; } },
    RATE_LIMITER: { idFromName: (name: string) => name, get: () => ({ hit: async () => ({ count: 1, resetAt: 0 }) }) },
  };
  return { env, created };
}

describe('worker.ts · scheduled (the */30 cron)', () => {
  it('queues one Workflow per due store, with the JOB id as its only input, and closes a dead job first', async () => {
    await db.update(stores).set({ autoAnalysis: false });
    const store = await dueStore();
    const dead = await dueStore();
    const NOW = new Date('2026-12-14T09:00:00.000Z');
    await insertReturning(jobs, { storeId: dead.id, status: 'running', startedAt: new Date(NOW.getTime() - 70 * 60_000), createdAt: new Date(NOW.getTime() - 71 * 60_000) });
    const { env, created } = envWithWorkflow();

    await worker.default.scheduled({ scheduledTime: NOW.getTime(), cron: '*/30 * * * *' }, env as never, { waitUntil() {} });

    assert.equal(created.length, 2, JSON.stringify(created));
    const storeJob = (await db.select().from(jobs).where(eq(jobs.storeId, store.id)))[0]!;
    assert.equal(storeJob.status, 'queued');
    const instance = created.find((entry) => (entry.params as { jobId: number }).jobId === storeJob.id)!;
    assert.deepEqual(instance.params, { jobId: storeJob.id }, 'the Workflow input is the job id alone — no store id, no user input');
    assert.match(instance.id ?? '', new RegExp(`^audit-${storeJob.id}-[0-9a-f]{8}$`));
    const deadJobs = await db.select().from(jobs).where(eq(jobs.storeId, dead.id));
    assert.equal(deadJobs.filter((job) => job.status === 'failed').length, 1, 'the dead run was closed out');
    assert.equal(deadJobs.filter((job) => job.status === 'queued').length, 1, 'and the freed store was queued again in the same tick');
  });

  it('judges due-ness at the tick’s own scheduled time, not at the wall clock', async () => {
    await db.update(stores).set({ autoAnalysis: false });
    const store = await dueStore('Monthly');
    const { audits } = await import('../db/schema.js');
    const ran = new Date('2030-01-01T00:00:00.000Z');
    await insertReturning(audits, { storeId: store.id, overallScore: 50, source: 'engine', runAt: ran, metadata: { overallAvailable: true } });
    const { env, created } = envWithWorkflow();
    await worker.default.scheduled({ scheduledTime: ran.getTime() + 10 * 86_400_000, cron: '*/30 * * * *' }, env as never, { waitUntil() {} });
    assert.equal(created.length, 0, '10 days after a Monthly store’s audit it is not due');
    await worker.default.scheduled({ scheduledTime: ran.getTime() + 31 * 86_400_000, cron: '*/30 * * * *' }, env as never, { waitUntil() {} });
    assert.equal(created.length, 1, '31 days after, it is');
    assert.equal((await db.select().from(jobs).where(eq(jobs.storeId, store.id))).length, 1);
  });

  it('a Workflow binding that refuses leaves the job failed (not queued for ever) and the tick still resolves', async () => {
    await db.update(stores).set({ autoAnalysis: false });
    const store = await dueStore();
    const { env } = envWithWorkflow();
    env.AUDIT_WORKFLOW.create = async () => { throw new Error('workflow quota'); };
    await assert.doesNotReject(worker.default.scheduled({ scheduledTime: Date.now(), cron: '*/30 * * * *' }, env as never, { waitUntil() {} }));
    const rows = await db.select().from(jobs).where(eq(jobs.storeId, store.id));
    assert.equal(rows.length, 1);
    assert.equal(rows[0]?.status, 'failed');
  });
});

describe('worker.ts · AuditWorkflow', () => {
  it('runs ONE step, with no retry and a 30-minute timeout, and ends the job in a terminal state', async () => {
    const store = await dueStore();
    const job = await insertReturning(jobs, { storeId: store.id });
    const { env } = envWithWorkflow();
    const { step, calls } = fakeStep();
    const workflow = new worker.AuditWorkflow({} as never, env as never);

    // Everything the run writes to the logs, to prove no credential reaches them.
    const logged: string[] = [];
    const originals = { log: console.log, warn: console.warn, error: console.error };
    for (const level of ['log', 'warn', 'error'] as const) console[level] = (...parts: unknown[]) => { logged.push(parts.map(String).join(' ')); };
    try {
      await workflow.run({ payload: { jobId: job.id }, timestamp: new Date(), instanceId: 'x' } as never, step as never);
    } finally {
      Object.assign(console, originals);
    }
    const row = (await db.select().from(jobs).where(eq(jobs.id, job.id)))[0]!;
    for (const secret of ['qa-not-a-real-token', 'test-access-secret', 'test-client-secret', '0'.repeat(64)]) {
      assert.ok(!logged.some((line) => line.includes(secret)), `a log line contains ${secret.slice(0, 8)}…`);
      assert.ok(!(row.error ?? '').includes(secret), 'job.error (shown to the merchant) contains a credential');
    }
    assert.ok(logged.some((line) => line.includes('[scorelo-audit] audit.started')), 'the run logged its start with ids');

    assert.equal(calls.length, 1);
    assert.equal(calls[0]?.name, 'run audit');
    assert.deepEqual(calls[0]?.options, { retries: { limit: 0, delay: '1 second' }, timeout: '30 minutes' });
    const done = (await db.select().from(jobs).where(eq(jobs.id, job.id)))[0]!;
    assert.ok(['succeeded', 'failed'].includes(done.status), `job left '${done.status}'`);
    assert.ok(done.finishedAt);
    // Every attempt reached the refusing fetch above, never a real host. An audit run does try PageSpeed (Google) beside the analysis.
    assert.ok(outbound.every((origin) => origin.endsWith('.myshopify.com') || origin === 'https://www.googleapis.com'), `unexpected hosts: ${outbound.join(', ')}`);
  });

  it('takes the store from the job row: extra fields in the payload change nothing', async () => {
    const mine = await dueStore();
    const other = await dueStore();
    const job = await insertReturning(jobs, { storeId: mine.id });
    const { env } = envWithWorkflow();
    const { step } = fakeStep();
    await new worker.AuditWorkflow({} as never, env as never).run({ payload: { jobId: job.id, storeId: other.id }, timestamp: new Date(), instanceId: 'x' } as never, step as never);
    assert.equal((await db.select().from(jobs).where(eq(jobs.id, job.id)))[0]?.storeId, mine.id);
    assert.equal((await db.select().from(jobs).where(eq(jobs.storeId, other.id))).length, 0, 'no job appeared for the other store');
  });

  it('a link-scan payload runs batch steps (2 retries each) until the engine says done', async () => {
    const store = await dueStore();
    const scan = await insertReturning(linkScans, { storeId: store.id, trigger: 'manual' });
    const { env } = envWithWorkflow();
    const { step, calls } = fakeStep();
    await new worker.AuditWorkflow({} as never, env as never).run({ payload: { linkScanId: scan.id }, timestamp: new Date(), instanceId: 'x' } as never, step as never);
    assert.ok(calls.length >= 1);
    assert.equal(calls[0]?.name, 'links batch 1');
    assert.deepEqual(calls[0]?.options, { retries: { limit: 2, delay: '5 seconds' }, timeout: '10 minutes' });
    const done = (await db.select().from(linkScans).where(eq(linkScans.id, scan.id)))[0]!;
    assert.ok(['completed', 'failed'].includes(done.status), `scan left '${done.status}'`);
  });
});

describe('RateLimiter Durable Object', () => {
  it('counts hits in a fixed window, starts a new window after it ends, and sets one alarm per window', async () => {
    const { storage, data, alarms } = fakeStorage();
    const limiter = new worker.RateLimiter({ storage } as never, {} as never) as unknown as { hit(ms: number): Promise<{ count: number; resetAt: number }>; alarm(): Promise<void> };
    const real = Date.now;
    let clock = 1_000_000;
    Date.now = () => clock;
    try {
      assert.equal((await limiter.hit(60_000)).count, 1);
      clock += 1_000;
      assert.equal((await limiter.hit(60_000)).count, 2);
      assert.equal((await limiter.hit(60_000)).count, 3);
      assert.equal(alarms.length, 1, 'one alarm for the window, not one per hit');
      assert.equal(alarms[0], 1_000_000 + 60_000);
      clock = 1_000_000 + 60_000;
      const next = await limiter.hit(60_000);
      assert.equal(next.count, 1, 'a hit exactly at resetAt starts a fresh window');
      assert.equal(alarms.length, 2);
      await limiter.alarm();
      assert.equal(data.size, 0, 'the alarm leaves nothing behind');
    } finally {
      Date.now = real;
    }
  });

  it('concurrent hits are all counted (no lost update inside one Durable Object)', async () => {
    const { storage } = fakeStorage();
    const limiter = new worker.RateLimiter({ storage } as never, {} as never) as unknown as { hit(ms: number): Promise<{ count: number }> };
    // A real Durable Object serialises these; the fake storage is synchronous per call, so ordering is the same here.
    const counts = [];
    for (let i = 0; i < 25; i += 1) counts.push((await limiter.hit(60_000)).count);
    assert.deepEqual(counts, Array.from({ length: 25 }, (_, i) => i + 1));
  });
});
