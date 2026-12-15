/**
 * REPRO DI-001 (data-integrity): after a store is re-connected to a DIFFERENT Shopify shop, the
 * Fix Center / findings API keeps serving the previous shop's issues as if they were the new shop's.
 *
 * The dashboard, the pillar pages and the reports all refuse in this situation with
 * AUDIT_STALE_STORE (audit.service.ts assertAuditOfConnectedShop). The findings reads
 * (finding.service.ts listFindings / listPriorityFindings / getFinding) and the audit list never call it,
 * so the merchant sees shop A's titles, counts and recommendations under shop B's name until B's
 * first audit finishes.
 *
 * EXPECTED (after fix): the findings reads return nothing / refuse for audits of another shop.
 * ACTUAL: they return shop A's findings. This file is expected to FAIL until the bug is fixed.
 */
import assert from 'node:assert/strict';
import { after, afterEach, beforeEach, describe, it } from 'node:test';
import { eq } from 'drizzle-orm';
import { closeDatabase, db } from '../db/client.js';
import { insertReturning } from '../db/returning.js';
import { audits, findings, shopifyConnections, stores, users } from '../db/schema.js';
import { getDashboardSummary } from '../services/dashboard.service.js';
import { listFindings, listPriorityFindings } from '../services/finding.service.js';
import { getSubPillarAnalysis } from '../services/audit.service.js';
import './helpers/database.js';

after(() => closeDatabase());
const realFetch = globalThis.fetch;
beforeEach(() => { globalThis.fetch = (async () => { throw new Error('network disabled'); }) as typeof fetch; });
afterEach(() => { globalThis.fetch = realFetch; });

describe('DI-001 stale shop findings', () => {
  it('findings reads do not describe shop A once the store is connected to shop B', async () => {
    const user = await insertReturning(users, { fullName: 'DI1', email: `di001-${process.pid}@test.local` });
    const store = await insertReturning(stores, { ownerId: user.id, workspaceName: 'W', name: 'W', url: 'https://a.myshopify.com', platform: 'Shopify', industry: 'x', country: 'x', timezone: 'UTC', currency: 'USD' });
    try {
      // An audit of shop A, written the way the runner writes it.
      const audit = await insertReturning(audits, { storeId: store.id, overallScore: 40, source: 'engine', metadata: { overallAvailable: true, shopDomain: 'shop-a.myshopify.com' } });
      await db.insert(findings).values({
        auditId: audit.id, pillar: 'seo', subPillar: 'title-tags', title: 'Shop A only issue', severity: 'critical', affectedCount: 9,
        affectedLabel: 'products', scoreLift: 10, why: 'w', recommendation: 'r', problem: 'p', evidence: [], details: { issueType: 'x' },
      });
      // The merchant disconnected A and connected B to the same workspace.
      await db.insert(shopifyConnections).values({ storeId: store.id, shopDomain: 'shop-b.myshopify.com', accessTokenEncrypted: 'x', scope: 'read_products' });

      // Control: the dashboard already refuses.
      await assert.rejects(() => getDashboardSummary(user.id), (e: { code?: string }) => e.code === 'AUDIT_STALE_STORE');
      await assert.rejects(() => getSubPillarAnalysis(user.id, 'seo', 'title-tags'), (e: { code?: string }) => e.code === 'AUDIT_STALE_STORE');

      // The findings reads should be equally strict.
      const listed = await listFindings(user.id, { page: 1, limit: 50 } as never).catch((e: { code?: string }) => ({ refused: e.code }));
      if ('refused' in listed) assert.equal(listed.refused, 'AUDIT_STALE_STORE');
      else assert.equal(listed.pagination.total, 0, `Fix Center lists ${listed.pagination.total} finding(s) of shop A under shop B: ${listed.items.map((f) => f.title).join(', ')}`);

      const priority = await listPriorityFindings(user.id).catch((e: { code?: string }) => ({ refused: e.code }));
      if (!Array.isArray(priority)) assert.equal(priority.refused, 'AUDIT_STALE_STORE');
      else assert.equal(priority.length, 0, `priority findings include shop A's issues: ${priority.map((f) => f.title).join(', ')}`);
    } finally {
      await db.delete(users).where(eq(users.id, user.id));
    }
  });
});
