// ─── REPRO BG-004: one cron tick spends D1 queries per store, so it cannot serve a large store list (npm test) ─────
// Expected to FAIL until fixed.
// runDueAutoAnalyses (services/auto-analysis.service.ts:65-113) selects every auto-analysis store with no LIMIT and decides
// due-ness in JS with ~3 round trips per store (hasStoreDataSource, newest engine audit, onboarding preferences). One Worker
// cron invocation may make 1,000 D1 queries on Paid (50 on Free; link-scan-budget.test.ts uses the same 1,000 figure), so past
// ~330 stores the invocation runs out, the per-store catch swallows the errors and the stores after that point are never reached.
// Only the statement COUNT is measured here (no D1 is contacted): 400 stores that need nothing must cost fewer than 1,000.
// Fix direction: decide due-ness in ONE SQL statement (join newest audit / newest job, filter and LIMIT in SQL).
import assert from 'node:assert/strict';
import { after, describe, it } from 'node:test';
import './helpers/database.js';
import { closeDatabase, db } from '../db/client.js';
import { insertReturning } from '../db/returning.js';
import { audits, shopifyConnections, stores, users } from '../db/schema.js';
import { encryptToken } from '../lib/crypto.js';
import { runDueAutoAnalyses } from '../services/auto-analysis.service.js';
import { useAuditRunStarter } from '../services/job.service.js';
import { recordStatements } from './helpers/qa-database-d1.js';

after(() => closeDatabase());

const NOW = new Date('2026-12-14T09:00:00.000Z');
const D1_QUERIES_PER_INVOCATION_PAID = 1_000;

describe('BG-004 query cost of one auto-analysis sweep', () => {
  it('400 stores that are not due fit inside one invocation’s query budget', async () => {
    useAuditRunStarter(async () => undefined);
    await db.update(stores).set({ autoAnalysis: false });
    for (let i = 1; i <= 400; i += 1) {
      const user = await insertReturning(users, { fullName: `C${i}`, email: `bg004-${process.pid}-${i}@qa.example` });
      const store = await insertReturning(stores, {
        ownerId: user.id, workspaceName: `W${i}`, name: `S${i}`, url: `https://bg004-${i}.myshopify.com`, platform: 'Shopify', industry: 'x', country: 'US',
        timezone: 'UTC', currency: 'USD', autoAnalysis: true, analysisFrequency: 'Monthly',
      });
      await insertReturning(shopifyConnections, { storeId: store.id, shopDomain: `bg004-${i}.myshopify.com`, accessTokenEncrypted: encryptToken('x'), scope: 'read_products' });
      await insertReturning(audits, { storeId: store.id, overallScore: 70, source: 'engine', runAt: new Date(NOW.getTime() - 60 * 60_000), metadata: { overallAvailable: true } });
    }
    const statements = await recordStatements(async () => { assert.equal((await runDueAutoAnalyses(NOW)).started, 0); });
    assert.ok(
      statements.length <= D1_QUERIES_PER_INVOCATION_PAID,
      `${statements.length} statements for 400 idle stores (${(statements.length / 400).toFixed(1)} per store) — over D1's ${D1_QUERIES_PER_INVOCATION_PAID} per invocation`,
    );
  });
});
