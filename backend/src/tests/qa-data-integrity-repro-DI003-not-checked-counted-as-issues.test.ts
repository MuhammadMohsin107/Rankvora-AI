/**
 * REPRO DI-003 (data-integrity): a "not checked" record ("this could not be read") is counted as a
 * problem found in the store by two merchant-facing messages.
 *
 * audit-engine/types.ts: details.notChecked "is not a problem found in the store: issue counts and
 * issue lists leave it out, and it never moves a score". reports (report.service.ts) and the CSV honour
 * that. But
 *   - the "Store analysis finished ... recorded N findings" notification is built from every finding
 *     of the run (runner.ts allFindings), and
 *   - the weekly summary counts open findings, and names the "one to start with", from every open row
 *     of the latest audit (weekly-summary.service.ts collectWeeklySummaryInput)
 * so a store whose only output is "the agent files could not be read" is told it has an open issue and
 * is told to "Start with" it, while the Reports page says it has none.
 *
 * Expected to FAIL until fixed.
 */
import assert from 'node:assert/strict';
import { after, afterEach, beforeEach, describe, it } from 'node:test';
import { eq } from 'drizzle-orm';
import { closeDatabase, db } from '../db/client.js';
import { insertReturning } from '../db/returning.js';
import { audits, findings, jobs, notifications, stores, users } from '../db/schema.js';
import { runAuditJob } from '../audit-engine/runner.js';
import type { AuditCheck } from '../audit-engine/types.js';
import type { StoreSnapshot } from '../audit-engine/store-data/types.js';
import { collectWeeklySummaryInput, weeklySummaryCopy } from '../services/weekly-summary.service.js';
import { getReportAudits } from '../services/report.service.js';
import './helpers/database.js';

after(() => closeDatabase());
const realFetch = globalThis.fetch;
beforeEach(() => { globalThis.fetch = (async () => { throw new Error('network disabled'); }) as typeof fetch; });
afterEach(() => { globalThis.fetch = realFetch; });

async function fixture(tag: string) {
  const user = await insertReturning(users, { fullName: tag, email: `${tag}-${process.pid}@test.local` });
  const store = await insertReturning(stores, { ownerId: user.id, workspaceName: 'W', name: 'W', url: 'https://w3.myshopify.com', platform: 'Shopify', industry: 'x', country: 'x', timezone: 'UTC', currency: 'USD' });
  return { user, store };
}

const notCheckedFinding = {
  title: 'The agent-readable files could not be checked', severity: 'low' as const, affectedCount: 1, affectedLabel: 'files', scoreLift: 0,
  problem: 'p', why: 'w', recommendation: 'r', evidence: [], details: { issueType: 'Needs Work', notChecked: true },
};

describe('DI-003 "not checked" is not an issue', () => {
  it('weekly summary does not count it as an open issue or tell the merchant to start with it', async () => {
    const { user, store } = await fixture('di003a');
    try {
      const now = new Date('2026-06-08T09:00:00Z'); // Monday
      const audit = await insertReturning(audits, { storeId: store.id, overallScore: 90, source: 'engine', runAt: new Date(now.getTime() - 3600_000), metadata: { overallAvailable: true, shopDomain: 'w3.myshopify.com' } });
      await db.insert(findings).values({ ...notCheckedFinding, auditId: audit.id, pillar: 'ai-discovery', subPillar: 'agents-md' });
      const copy = weeklySummaryCopy(await collectWeeklySummaryInput(store.id, 'UTC', now));
      assert.ok(copy);
      assert.ok(!/\d+ issues? (is|are) open|Start with/.test(copy!.message), `summary: "${copy!.message}"`);
      assert.match(copy!.message, /No issues are open/);
    } finally {
      await db.delete(users).where(eq(users.id, user.id));
    }
  });

  it('"Store analysis finished" does not count it as a finding the audit recorded', async () => {
    const { user, store } = await fixture('di003b');
    try {
      const check: AuditCheck = {
        id: 'ai-discovery.agents-md', pillar: 'ai-discovery', subPillar: 'agents-md',
        execute: () => ({
          subPillar: 'agents-md', status: 'ok', score: 100, analyzedCount: 1, healthyCount: 1,
          details: { status: 'ok', summary: 's', healthChip: 'ok', contextLabel: '', contextValue: '', evidenceRows: [] },
          findings: [notCheckedFinding],
        }),
      };
      const snapshot = {
        storeId: store.id, capturedAt: new Date(),
        shop: { domain: 'w3.myshopify.com', primaryUrl: 'https://w3.myshopify.com', name: 'W', email: null, currency: 'USD', country: 'US', timezone: 'UTC', planName: null },
        products: [], collections: [], pages: [], articles: [], policies: [], policyAccess: { available: true }, theme: null, storefront: null,
        redirects: { available: true, items: [], truncated: false }, crawl: null,
        coverage: { shop: true, products: true, collections: true, pages: true, articles: true, policies: true, metafields: true, theme: false, storefront: false, crawl: false },
        scope: { productLimit: 250, productsAvailable: null, collectionsAvailable: null, productsTruncated: false, collectionsTruncated: false, pagesTruncated: false, articlesTruncated: false },
        warnings: [],
      } as StoreSnapshot;
      const job = await insertReturning(jobs, { storeId: store.id, type: 'audit_run' });
      await runAuditJob(job.id, { resolveProvider: async () => ({ kind: 'test', buildSnapshot: async () => snapshot }), checks: [check] });

      const report = await getReportAudits(user.id, { limit: 5 } as never);
      assert.equal(report.items[0]!.issues, 0, 'control: the Reports page counts no issue');

      const notes = await db.select().from(notifications).where(eq(notifications.storeId, store.id));
      const finished = notes.find((n) => n.type === 'analysis_complete');
      assert.ok(finished);
      assert.ok(!/recorded 1 finding/.test(finished!.message), `notice: "${finished!.message}" (Reports says 0 issues)`);
    } finally {
      await db.delete(users).where(eq(users.id, user.id));
    }
  });
});
