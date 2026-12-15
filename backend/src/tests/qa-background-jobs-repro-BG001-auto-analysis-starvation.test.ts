// ─── REPRO BG-001: scheduled re-analysis retries the same stores forever and starves the rest (npm test) ─────
// Expected to FAIL until fixed.
// runDueAutoAnalyses (services/auto-analysis.service.ts:77-151) reads every auto-analysis store with NO ORDER BY and
// takes the first AUTO_ANALYSIS_MAX_PER_SWEEP (3) that are "due". Due-ness is derived only from the newest SAVED
// engine audit (:106-113). A store whose audit keeps FAILING (revoked scope, an unreadable catalogue, a crash)
// never gets a saved audit, so it stays "due" on every 30-minute tick, is picked again in the same row order, and
// uses one of the 3 slots each time. With 3 such stores, every store after them is never analysed.
// Fix direction: order candidates by least-recently-attempted (latest job createdAt), and/or treat a store whose newest
// job failed less than its back-off ago as not due.
import assert from 'node:assert/strict';
import { after, describe, it } from 'node:test';
import { eq } from 'drizzle-orm';
import './helpers/database.js';
import { closeDatabase, db } from '../db/client.js';
import { insertReturning } from '../db/returning.js';
import { jobs, shopifyConnections, stores, users } from '../db/schema.js';
import { encryptToken } from '../lib/crypto.js';
import { runDueAutoAnalyses } from '../services/auto-analysis.service.js';
import { useAuditRunStarter } from '../services/job.service.js';

after(() => closeDatabase());

async function dueStore(n: number) {
  const user = await insertReturning(users, { fullName: `S${n}`, email: `bg001-${process.pid}-${n}@qa.example` });
  const store = await insertReturning(stores, {
    ownerId: user.id, workspaceName: `W${n}`, name: `S${n}`, url: `https://bg001-${n}.myshopify.com`, platform: 'Shopify',
    industry: 'x', country: 'US', timezone: 'UTC', currency: 'USD', autoAnalysis: true, analysisFrequency: 'Daily',
  });
  await insertReturning(shopifyConnections, { storeId: store.id, shopDomain: `bg001-${n}.myshopify.com`, accessTokenEncrypted: encryptToken('x'), scope: 'read_products' });
  return store.id;
}

describe('BG-001 auto-analysis fairness when runs keep failing', () => {
  it('stores 4 and 5 are reached once stores 1-3 have run and failed', async () => {
    const ids: number[] = [];
    for (let n = 1; n <= 5; n += 1) ids.push(await dueStore(n));

    // Every started run "dies": its job is closed as failed and no audit is saved (what a persistent failure looks like).
    useAuditRunStarter(async (job) => {
      await db.update(jobs).set({ status: 'failed', error: 'MISSING_SCOPES', finishedAt: new Date() }).where(eq(jobs.id, job.id));
    });

    const now = new Date();
    await runDueAutoAnalyses(now); // sweep 1: the cap lets 3 through
    await runDueAutoAnalyses(new Date(now.getTime() + 30 * 60_000)); // sweep 2, one cron tick later

    const attempted = new Set((await db.select({ storeId: jobs.storeId }).from(jobs)).map((row) => row.storeId).filter((id) => ids.includes(id)));
    assert.equal(attempted.size, 5, `only stores ${[...attempted].map((id) => ids.indexOf(id) + 1).sort().join(', ')} were ever attempted after two sweeps`);
  });

  it('a store whose run just failed is not queued again on the very next tick', async () => {
    await db.update(stores).set({ autoAnalysis: false }); // only this store takes part, so the 3-per-sweep cap is not what is measured
    const id = await dueStore(99);
    useAuditRunStarter(async (job) => {
      await db.update(jobs).set({ status: 'failed', error: 'x', finishedAt: new Date() }).where(eq(jobs.id, job.id));
    });
    const now = new Date();
    await runDueAutoAnalyses(now);
    await runDueAutoAnalyses(new Date(now.getTime() + 30 * 60_000));
    await runDueAutoAnalyses(new Date(now.getTime() + 60 * 60_000));
    const attempts = (await db.select().from(jobs).where(eq(jobs.storeId, id))).length;
    assert.ok(attempts <= 1, `a Daily store with a failing audit was started ${attempts} times in 1 hour (every 30-minute tick)`);
  });
});
