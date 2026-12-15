// ─── REPRO DB-004: the auto-analysis cron tick costs O(opted-in stores) queries, with no cap ──
// services/auto-analysis.service.ts runDueAutoAnalyses(): `select * from stores where auto_analysis = 1`
// (no LIMIT, no ORDER BY, no cursor), then per store hasStoreDataSource + latest audit +
// readOnboardingPreferences = 3 queries — even for a store that is not due. A cron tick is ONE Worker
// invocation and D1 allows 1,000 queries per invocation on Paid (tests/d1-query-budget.test.ts uses the same
// number; the account is on Free today, which allows 50 — see wrangler.jsonc). Past ~330 opted-in stores the
// tick runs out of queries part-way through the list, and because the order never changes, the SAME later
// stores are the ones never reached on every tick.
//
// EXPECTED behaviour: one tick keeps within the invocation's budget however many stores have auto-analysis on
// (a batch limit + rotation, or due-ness decided in SQL). THIS FILE FAILS until then.

import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { describe, it } from 'node:test';

await import('./helpers/database.js');
const { db } = await import('../db/client.js');
const { insertReturning } = await import('../db/returning.js');
const { audits, shopifyConnections, stores, users } = await import('../db/schema.js');
const { runDueAutoAnalyses } = await import('../services/auto-analysis.service.js');
const { useAuditRunStarter } = await import('../services/job.service.js');

const D1_QUERIES_PER_INVOCATION_PAID = 1_000;

let statements = 0;
const originalPrepare = DatabaseSync.prototype.prepare;
DatabaseSync.prototype.prepare = function patched(this: DatabaseSync, ...args: Parameters<DatabaseSync['prepare']>) {
  statements += 1;
  return originalPrepare.apply(this, args);
};

describe('DB-004: one auto-analysis tick stays inside one invocation’s query budget', () => {
  it('400 opted-in stores that are not due do not cost more than 1,000 queries', async () => {
    useAuditRunStarter(async () => undefined);
    const now = new Date('2026-10-26T10:00:00Z');
    for (let index = 0; index < 400; index += 1) {
      const user = await insertReturning(users, { fullName: 'T', email: `db004-${index}@example.com` });
      const store = await insertReturning(stores, {
        ownerId: user.id, workspaceName: 'W', name: `S${index}`, url: 'https://s.example', platform: 'Shopify',
        industry: 'x', country: 'PK', timezone: 'UTC', currency: 'PKR',
      });
      await db.insert(shopifyConnections).values({ storeId: store.id, shopDomain: `db004-${index}.myshopify.com`, accessTokenEncrypted: 'x', scope: 'x' });
      await insertReturning(audits, { storeId: store.id, overallScore: 50, source: 'engine', runAt: new Date(now.getTime() - 60_000) });
    }

    statements = 0;
    const sweep = await runDueAutoAnalyses(now);
    const queries = statements;

    assert.ok(sweep.considered >= 400);
    assert.ok(queries <= D1_QUERIES_PER_INVOCATION_PAID, `${queries} queries in one tick for ${sweep.considered} stores; D1 allows ${D1_QUERIES_PER_INVOCATION_PAID} per invocation`);
  });
});
