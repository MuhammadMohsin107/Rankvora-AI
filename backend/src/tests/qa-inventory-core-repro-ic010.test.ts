// ─── REPRO IC-010: internal error text reaches the merchant through GET /api/jobs/:id (npm test) ─
// Expected to FAIL until fixed. When the run cannot be started, launchAuditRun (services/job.service.ts:62) writes
// `The analysis could not be started: ${describeError(error)}` into jobs.error, and getJob (job.service.ts:178-183)
// returns the raw jobs row, `error` included, to the caller (controllers/job.controller.ts:11-12). The text is whatever
// the Cloudflare Workflow binding (or any other starter) threw — an internal diagnostic, not merchant wording.
// The starter is a local stand-in that throws; nothing leaves the machine.
import assert from 'node:assert/strict';
import { after, before, it } from 'node:test';
import { desc, eq } from 'drizzle-orm';
import { call, makeTenant, startApp, stopApp } from './helpers/qa-inventory-core.js';

const { db } = await import('../db/client.js');
const { jobs } = await import('../db/schema.js');
const { useAuditRunStarter } = await import('../services/job.service.js');

before(startApp);
after(stopApp);

it('IC-010 a start failure\'s internal detail is not served to the merchant by GET /api/jobs/:id', async () => {
  const t = await makeTenant('ic010');
  useAuditRunStarter(async () => {
    throw new Error('Workflow binding AUDIT_WORKFLOW rejected create(): internal-detail-xyz instance quota');
  });
  const started = await call('/api/audits/run', { method: 'POST', token: t.token() });
  assert.equal(started.status, 503, 'precondition: the start failure is reported');
  const [job] = await db.select().from(jobs).where(eq(jobs.storeId, t.storeId)).orderBy(desc(jobs.id)).limit(1);
  const reply = await call(`/api/jobs/${job.id}`, { token: t.token() });
  assert.equal(reply.status, 200);
  assert.doesNotMatch(String(reply.json?.data?.error), /internal-detail-xyz|AUDIT_WORKFLOW/, `jobs.error served to the client: ${reply.json?.data?.error}`);
});
