// ─── REPRO BG-007: POST /api/audits/run has no rate limit (npm test) ─────
// Expected to FAIL until fixed.
// routes/audits.ts:15 mounts the route with authenticate + validation only (POST /api/link-scans has a rateLimit). Each run reads
// the whole catalogue from Shopify, crawls the storefront, calls PageSpeed and up to PROMPT_SWEEP_MAX_CALLS AI calls; the only
// bound is "one active run per store", so run -> finish -> run is accepted back to back. Here one merchant starts 20 runs in a
// row (finishing each, as a fast audit would) and not one is ever answered 429.
// Fix direction: a per-user rateLimit (e.g. 6/hour) or a minimum gap since the last job's finish. The exact limit is a product
// decision; the test only requires that SOME limit applies inside 20 starts.
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { eq } from 'drizzle-orm';
import { call, makeTenant, startApp, stopApp, type Tenant } from './helpers/qa-inventory-core.js';

const { db } = await import('../db/client.js');
const { jobs } = await import('../db/schema.js');

let t: Tenant;
before(async () => { await startApp(); t = await makeTenant('bg007'); });
after(stopApp);

describe('BG-007 starting audits is rate limited', () => {
  it('20 run-finish-run cycles by one merchant meet a 429 somewhere', async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 20; i += 1) {
      const reply = await call('/api/audits/run', { method: 'POST', token: t.token() });
      statuses.push(reply.status);
      if (reply.status === 202) await db.update(jobs).set({ status: 'succeeded', finishedAt: new Date() }).where(eq(jobs.id, reply.json.data.id));
    }
    assert.ok(statuses.includes(429), `20 audit runs were all accepted: ${statuses.join(',')}`);
  });
});
