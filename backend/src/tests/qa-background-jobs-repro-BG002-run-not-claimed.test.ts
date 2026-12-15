// ─── REPRO BG-002: runAuditJob does not claim its job, so a second execution runs it again (npm test) ─────
// Expected to FAIL until fixed.
// audit-engine/runner.ts:339-340 flips the row to 'running' with `UPDATE jobs SET status='running' WHERE id=?` — no
// `AND status='queued'`, and the result is not checked. So:
//   (a) two executions of the SAME job id (a duplicated Workflow instance, a manual re-run of the instance, or the
//       Node in-process starter plus a retry) both run to the end and save TWO audits for one job — worker.ts:137-140
//       itself documents that "runAuditJob is not safe to repeat".
//   (b) a job the stuck-sweep already closed as 'failed' (queued > 15 min because Workflows were backed up) is resurrected
//       by the late execution, overwriting the 'failed' state merchants and the sweep were told about.
// Fix direction: claim with `UPDATE ... SET status='running' ... WHERE id=? AND status='queued' RETURNING id`, and return
// when no row came back; make the final 'succeeded'/'failed' writes conditional on status='running'.
import assert from 'node:assert/strict';
import { after, describe, it } from 'node:test';
import { eq } from 'drizzle-orm';
import './helpers/database.js';
import { closeDatabase, db } from '../db/client.js';
import { insertReturning } from '../db/returning.js';
import { audits, jobs, stores, users } from '../db/schema.js';
import { runAuditJob } from '../audit-engine/runner.js';
import type { StoreDataProvider, StoreSnapshot } from '../audit-engine/store-data/types.js';
import { failStuckJobs } from '../services/job.service.js';

after(() => closeDatabase());

async function makeStore(n: number) {
  const user = await insertReturning(users, { fullName: `S${n}`, email: `bg002-${process.pid}-${n}@qa.example` });
  return insertReturning(stores, {
    ownerId: user.id, workspaceName: `W${n}`, name: `S${n}`, url: `https://bg002-${n}.myshopify.com`, platform: 'Shopify',
    industry: 'x', country: 'US', timezone: 'UTC', currency: 'USD',
  });
}

const snapshot = (storeId: number): StoreSnapshot => ({
  storeId, capturedAt: new Date(),
  shop: { domain: 'bg002.myshopify.com', primaryUrl: 'https://bg002.myshopify.com', name: 'QA', email: null, currency: 'USD', country: 'US', timezone: 'UTC', planName: null },
  products: [], collections: [], pages: [], articles: [], policies: [], policyAccess: { available: true }, theme: null, storefront: null,
  redirects: { available: false, reason: 'error', detail: 'x' }, crawl: null,
  coverage: { shop: true, products: true, collections: true, pages: true, articles: true, policies: true, metafields: false, theme: false, storefront: false, crawl: false },
  scope: { productLimit: 100, productsAvailable: null, collectionsAvailable: null, productsTruncated: false, collectionsTruncated: false, pagesTruncated: false, articlesTruncated: false },
  warnings: [],
});
const provider = (storeId: number): StoreDataProvider => ({ kind: 'test', buildSnapshot: async () => snapshot(storeId) });

describe('BG-002 a job is claimed once', () => {
  it('(a) running the same job twice saves one audit, not two', async () => {
    const store = await makeStore(1);
    const job = await insertReturning(jobs, { storeId: store.id });
    await Promise.all([
      runAuditJob(job.id, { resolveProvider: async (id) => provider(id), checks: [] }),
      runAuditJob(job.id, { resolveProvider: async (id) => provider(id), checks: [] }),
    ]);
    const saved = await db.select().from(audits).where(eq(audits.storeId, store.id));
    assert.equal(saved.length, 1, `${saved.length} audits were saved for one job`);
  });

  it('(b) a job the stuck-sweep closed as failed stays failed when its late execution starts', async () => {
    const store = await makeStore(2);
    const created = new Date(Date.now() - 20 * 60_000);
    const job = await insertReturning(jobs, { storeId: store.id, createdAt: created });
    assert.equal(await failStuckJobs(new Date()), 1);
    assert.equal((await db.select().from(jobs).where(eq(jobs.id, job.id)))[0]?.status, 'failed');

    await runAuditJob(job.id, { resolveProvider: async (id) => provider(id), checks: [] });

    const after = (await db.select().from(jobs).where(eq(jobs.id, job.id)))[0]!;
    assert.equal(after.status, 'failed', `the closed-out job was resurrected and ended '${after.status}'`);
  });
});
