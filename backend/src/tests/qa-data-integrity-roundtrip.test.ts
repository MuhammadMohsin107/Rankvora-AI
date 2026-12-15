/**
 * QA data-integrity: audit -> persisted rows -> findings -> dashboard -> report, per store.
 *
 * The REAL runner, REAL checks and REAL services run against the in-memory SQLite database. Only the
 * store-data provider is a stand-in (a typed snapshot) and fetch refuses every request, so no real
 * store, Google or AI provider is contacted.
 *
 * Proves that what an audit produced is what every merchant-facing read returns afterwards, that the
 * numbers agree with each other (dashboard = sub-pillar rows = report = CSV), that a second merchant
 * sees none of it, and that a repeated read returns the same answer.
 */
import assert from 'node:assert/strict';
import { after, afterEach, beforeEach, describe, it } from 'node:test';
import { eq } from 'drizzle-orm';
import { closeDatabase, db } from '../db/client.js';
import { insertReturning } from '../db/returning.js';
import { auditScores, audits, findings, jobs, stores, users } from '../db/schema.js';
import { runAuditJob } from '../audit-engine/runner.js';
import { scoreOverall, scorePillar } from '../audit-engine/scoring.js';
import type { SnapshotProduct, StoreSnapshot } from '../audit-engine/store-data/types.js';
import { getDashboardSummary } from '../services/dashboard.service.js';
import { getLatestAudit, getSubPillarAnalysis, getAuditScores, listAudits } from '../services/audit.service.js';
import { getFinding, listFindings, listPriorityFindings } from '../services/finding.service.js';
import { getReportAudit, getReportAudits, getReportComparison, getReportCsv, getReportTrend } from '../services/report.service.js';
import './helpers/database.js';

const realFetch = globalThis.fetch;
beforeEach(() => { globalThis.fetch = (async () => { throw new Error('network disabled by qa-data-integrity'); }) as typeof fetch; });
afterEach(() => { globalThis.fetch = realFetch; });
after(() => closeDatabase());

let counter = 0;
async function merchant(domain: string) {
  counter += 1;
  const user = await insertReturning(users, { fullName: `QA ${counter}`, email: `qa-di-${process.pid}-${counter}@test.local` });
  const store = await insertReturning(stores, {
    ownerId: user.id, workspaceName: `QA ${counter}`, name: `QA store ${counter}`, url: `https://${domain}`,
    platform: 'Shopify', industry: 'x', country: 'x', timezone: 'UTC', currency: 'USD',
  });
  return { user, store, domain };
}

function product(domain: string, index: number, over: Partial<SnapshotProduct> = {}): SnapshotProduct {
  return {
    id: `gid://shopify/Product/${index}`, title: `Item ${index}`, handle: `item-${index}`, url: `https://${domain}/products/item-${index}`,
    bodyHtml: '', productType: '', vendor: '', tags: [], status: 'active', publishedAt: '2026-01-01T00:00:00Z', updatedAt: '2026-02-01T00:00:00Z',
    images: [{ id: `i${index}`, src: `https://cdn.shopify.com/${index}.jpg`, alt: null, width: 800, height: 800 }],
    variantCount: 1, options: [{ name: 'Title', values: ['Default Title'] }],
    variants: [{ id: `v${index}`, sku: null, barcode: null, price: 10, availableForSale: true }], variantsTruncated: false,
    sellingPlanGroupCount: 0, metafields: [], metafieldsAvailable: true, seoTitle: null, seoDescription: null,
    ...over,
  };
}

function snapshot(storeId: number, domain: string, products: SnapshotProduct[]): StoreSnapshot {
  return {
    storeId, capturedAt: new Date(),
    shop: { domain, primaryUrl: `https://${domain}`, name: domain, email: null, currency: 'USD', country: 'US', timezone: 'UTC', planName: null },
    products, collections: [], pages: [], articles: [], policies: [],
    policyAccess: { available: true }, theme: null, storefront: null,
    redirects: { available: true, items: [], truncated: false }, crawl: null,
    coverage: { shop: true, products: true, collections: true, pages: true, articles: true, policies: true, metafields: true, theme: false, storefront: false, crawl: false },
    scope: { productLimit: 250, productsAvailable: { count: products.length, exact: true }, collectionsAvailable: { count: 0, exact: true }, productsTruncated: false, collectionsTruncated: false, pagesTruncated: false, articlesTruncated: false },
    warnings: [],
  };
}

async function audit(m: Awaited<ReturnType<typeof merchant>>, products: SnapshotProduct[]) {
  const job = await insertReturning(jobs, { storeId: m.store.id, type: 'audit_run' });
  await runAuditJob(job.id, { resolveProvider: async () => ({ kind: 'test', buildSnapshot: async () => snapshot(m.store.id, m.domain, products) }) });
  const [done] = await db.select().from(jobs).where(eq(jobs.id, job.id));
  assert.equal(done!.status, 'succeeded', `audit failed: ${done!.error}`);
  return done!.auditId!;
}

describe('audit -> dashboard -> findings -> report round trip', () => {
  it('every merchant-facing read agrees with the rows the audit wrote', async () => {
    const a = await merchant(`rt-a-${process.pid}.myshopify.com`);
    const b = await merchant(`rt-b-${process.pid}.myshopify.com`);
    try {
      const products = [
        product(a.domain, 1),
        product(a.domain, 2, { bodyHtml: '<p>' + 'a descriptive sentence about this item. '.repeat(20) + '</p>', seoTitle: 'Item 2 | Shop', seoDescription: 'x'.repeat(120) }),
        product(a.domain, 3, { images: [] }),
      ];
      const auditId = await audit(a, products);

      // ── what was persisted ──
      const [row] = await db.select().from(audits).where(eq(audits.id, auditId));
      const scores = await db.select().from(auditScores).where(eq(auditScores.auditId, auditId));
      const stored = await db.select().from(findings).where(eq(findings.auditId, auditId));
      assert.equal(row!.storeId, a.store.id);
      assert.equal(row!.source, 'engine');
      assert.ok(stored.length > 0, 'a catalogue with obvious defects must produce findings');
      assert.ok(stored.every((f) => f.auditId === auditId));
      const meta = row!.metadata as { resourceCounts: { products: number }; shopDomain: string; coverageDetail: { products: { analyzed: number; available: number | null } } };
      assert.equal(meta.resourceCounts.products, 3, 'product count is the snapshot length, not a constant');
      assert.equal(meta.coverageDetail.products.analyzed, 3);
      assert.equal(meta.coverageDetail.products.available, 3);
      assert.equal(meta.shopDomain, a.domain);

      // ── the stored scores are derivable from the stored sub-pillar rows (no free-floating numbers) ──
      const subRows = scores.filter((s) => s.subPillar !== null);
      const pillars = [...new Set(subRows.map((s) => s.pillar))];
      const recomputed: Array<number | null> = [];
      for (const pillar of pillars) {
        const parts = subRows.filter((s) => s.pillar === pillar);
        const expected = scorePillar(parts.map((s) => ({ status: (s.details as { status: 'ok' | 'unavailable' }).status, score: s.score }) as never));
        const pillarRow = scores.find((s) => s.pillar === pillar && s.subPillar === null)!;
        const status = (pillarRow.details as { status: string }).status;
        if (expected === null) assert.equal(status, 'unavailable', `${pillar} has no measured area, so its pillar row must say so`);
        else {
          assert.equal(status, 'ok');
          assert.equal(pillarRow.score, expected, `${pillar} pillar score must be the mean of its measured areas`);
          assert.equal(pillarRow.checksTotal, parts.filter((s) => (s.details as { status: string }).status === 'ok').reduce((n, s) => n + (s.analyzedCount ?? 0), 0));
        }
        recomputed.push(expected);
      }
      assert.equal(row!.overallScore, scoreOverall(recomputed) ?? 0);

      // ── dashboard ──
      const dash = await getDashboardSummary(a.user.id);
      assert.equal(dash.latest.id, auditId);
      assert.equal(dash.latest.overallScore, row!.overallScore);
      assert.equal(dash.scores.length, scores.length);
      const outstanding = stored.filter((f) => ['open', 'reviewed'].includes(f.status));
      assert.equal(dash.priorityFindings.length, Math.min(10, outstanding.length));
      assert.ok(dash.priorityFindings.every((f) => f.auditId === auditId));

      // ── latest audit and per-sub-pillar analysis ──
      const latest = await getLatestAudit(a.user.id, {});
      assert.equal(latest.audit.id, auditId);
      assert.equal(latest.scores.length, scores.length);
      for (const sub of subRows) {
        const analysis = await getSubPillarAnalysis(a.user.id, sub.pillar, sub.subPillar!);
        const mine = stored.filter((f) => f.pillar === sub.pillar && f.subPillar === sub.subPillar);
        assert.equal(analysis.findings.length, mine.length, `${sub.pillar}/${sub.subPillar} findings`);
        assert.equal(analysis.totals.score, sub.score);
        assert.equal(analysis.totals.analyzed, sub.analyzedCount ?? 0);
        assert.equal(analysis.totals.healthy, sub.healthyCount ?? 0);
        assert.equal(analysis.status, (sub.details as { status: string }).status);
        if (analysis.status === 'unavailable') assert.ok(analysis.unavailableReason, `${sub.subPillar}: unavailable without a reason`);
      }

      // ── Fix Center list = stored findings of the latest audit, one row each ──
      const listed = await listFindings(a.user.id, { page: 1, limit: 100 } as never);
      assert.equal(listed.pagination.total, stored.length);
      assert.deepEqual(listed.items.map((f) => f.id).sort((x, y) => x - y), stored.map((f) => f.id).sort((x, y) => x - y));
      const one = await getFinding(a.user.id, stored[0]!.id);
      assert.deepEqual(JSON.parse(JSON.stringify(one)), JSON.parse(JSON.stringify(stored[0])), 'a finding is fetched back unchanged');

      // ── report ──
      const reportAudit = await getReportAudit(a.user.id, auditId, {});
      assert.equal(reportAudit.overallScore, row!.overallScore);
      const real = stored.filter((f) => !(f.details as { notChecked?: boolean } | null)?.notChecked);
      assert.equal(reportAudit.issues.length, real.length);
      const listedReports = await getReportAudits(a.user.id, { limit: 10 } as never);
      assert.equal(listedReports.items[0]!.issues, real.length);
      assert.equal(listedReports.items[0]!.critical, real.filter((f) => f.severity === 'critical').length);
      const trend = await getReportTrend(a.user.id, { limit: 12 });
      assert.deepEqual(trend.map((t) => t.id), [auditId]);
      assert.equal(trend[0]!.overallScore, row!.overallScore);
      for (const p of trend[0]!.pillars ? Object.entries(trend[0]!.pillars) : []) {
        const pillarRow = scores.find((s) => s.pillar === p[0] && s.subPillar === null)!;
        assert.equal(p[1].score, (pillarRow.details as { status: string }).status === 'ok' ? pillarRow.score : null);
      }

      // ── CSV ──
      const { csv } = await getReportCsv(a.user.id, {});
      assert.match(csv, new RegExp(`Overall score,${row!.overallScore}\\r\\n`));
      assert.match(csv, new RegExp(`Issues found,${real.length}\\r\\n`));
      for (const f of real.slice(0, 5)) assert.ok(csv.includes(f.title.includes(',') ? `"${f.title}"` : f.title), `CSV is missing "${f.title}"`);

      // ── a repeated read is identical ──
      const again = await getDashboardSummary(a.user.id);
      assert.deepEqual(JSON.parse(JSON.stringify(again)), JSON.parse(JSON.stringify(dash)));

      // ── merchant B sees none of it ──
      await assert.rejects(() => getDashboardSummary(b.user.id), (e: { code?: string }) => e.code === 'AUDITS_NOT_FOUND');
      assert.equal((await listFindings(b.user.id, { page: 1, limit: 100 } as never)).pagination.total, 0);
      assert.deepEqual(await listPriorityFindings(b.user.id), []);
      assert.equal((await listAudits(b.user.id, { page: 1, limit: 10 } as never)).pagination.total, 0);
      await assert.rejects(() => getFinding(b.user.id, stored[0]!.id), (e: { code?: string }) => e.code === 'FINDING_NOT_FOUND');
      await assert.rejects(() => getAuditScores(b.user.id, auditId), (e: { code?: string }) => e.code === 'AUDIT_NOT_FOUND');
      await assert.rejects(() => getReportAudit(b.user.id, auditId, {}), (e: { code?: string }) => e.code === 'REPORT_NOT_FOUND');
      await assert.rejects(() => getReportComparison(b.user.id, { currentId: auditId } as never), (e: { code?: string }) => e.code === 'REPORT_NOT_FOUND');
      await assert.rejects(() => getReportCsv(b.user.id, { auditId }), (e: { code?: string }) => e.code === 'REPORT_NOT_FOUND' || e.code === 'AUDITS_NOT_FOUND');
      assert.deepEqual(await getReportTrend(b.user.id, { limit: 12 }), []);
      // ...and A cannot reach B's store by naming its id.
      await assert.rejects(() => getDashboardSummary(a.user.id, b.store.id), (e: { code?: string }) => e.code === 'STORE_NOT_FOUND');
    } finally {
      await db.delete(users).where(eq(users.id, a.user.id));
      await db.delete(users).where(eq(users.id, b.user.id));
    }
  });

  it('two audits of different catalogues do not bleed into each other (counts follow the store, not a constant)', async () => {
    const a = await merchant(`rt-c-${process.pid}.myshopify.com`);
    const b = await merchant(`rt-d-${process.pid}.myshopify.com`);
    try {
      const idA = await audit(a, [product(a.domain, 1)]);
      const idB = await audit(b, Array.from({ length: 7 }, (_, i) => product(b.domain, i + 1)));
      const [ra] = await db.select().from(audits).where(eq(audits.id, idA));
      const [rb] = await db.select().from(audits).where(eq(audits.id, idB));
      assert.equal((ra!.metadata as { resourceCounts: { products: number } }).resourceCounts.products, 1);
      assert.equal((rb!.metadata as { resourceCounts: { products: number } }).resourceCounts.products, 7);
      assert.equal((await getDashboardSummary(a.user.id)).latest.id, idA);
      assert.equal((await getDashboardSummary(b.user.id)).latest.id, idB);
      const fa = (await listFindings(a.user.id, { page: 1, limit: 100 } as never)).items;
      const fb = (await listFindings(b.user.id, { page: 1, limit: 100 } as never)).items;
      assert.ok(fa.every((f) => f.auditId === idA) && fb.every((f) => f.auditId === idB));
      // Affected counts can never exceed the merchant's own catalogue size.
      const titleTags = fa.filter((f) => f.pillar === 'seo' && f.subPillar === 'title-tags');
      for (const f of titleTags) assert.ok(f.affectedCount <= 1, `store A has 1 product but finding "${f.title}" affects ${f.affectedCount}`);
    } finally {
      await db.delete(users).where(eq(users.id, a.user.id));
      await db.delete(users).where(eq(users.id, b.user.id));
    }
  });
});
