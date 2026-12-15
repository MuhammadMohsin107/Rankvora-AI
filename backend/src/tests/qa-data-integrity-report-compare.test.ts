/**
 * QA data-integrity: reports never turn "not measured" into a number, a fix, or a regression.
 *
 * Real runner + real report/dashboard services on the in-memory database; checks are small stand-ins so
 * each audit's content is exactly known. runAt is set explicitly so ordering never depends on the clock.
 */
import assert from 'node:assert/strict';
import { after, describe, it } from 'node:test';
import { eq } from 'drizzle-orm';
import { closeDatabase, db } from '../db/client.js';
import { insertReturning } from '../db/returning.js';
import { audits, jobs, stores, users } from '../db/schema.js';
import { runAuditJob } from '../audit-engine/runner.js';
import { scoreSubPillar } from '../audit-engine/scoring.js';
import type { StoreSnapshot } from '../audit-engine/store-data/types.js';
import { unavailableResult, type AuditCheck, type Severity, type SubPillarFindingResult, type SubPillarResult } from '../audit-engine/types.js';
import { getDashboardSummary } from '../services/dashboard.service.js';
import { getReportAudit, getReportAudits, getReportComparison, getReportCsv, getReportTrend } from '../services/report.service.js';
import './helpers/database.js';

after(() => closeDatabase());

const DAY = 24 * 60 * 60 * 1000;
const BASE = Date.parse('2026-03-01T00:00:00Z');

function issue(title: string, severity: Severity = 'high', affected = 2): SubPillarFindingResult {
  return { title, severity, affectedCount: affected, affectedLabel: 'items', scoreLift: 10, problem: 'p', why: 'w', recommendation: 'r', evidence: [], details: { issueType: 'x' } };
}

function check(pillar: AuditCheck['pillar'], subPillar: string, make: () => SubPillarResult | 'unavailable'): AuditCheck {
  return { id: `${pillar}.${subPillar}`, pillar, subPillar, execute: () => {
    const result = make();
    return result === 'unavailable' ? unavailableResult(subPillar, `${subPillar} could not be measured because the test says so.`) : result;
  } };
}

function measured(subPillar: string, analyzed: number, healthy: number, findings: SubPillarFindingResult[] = []): SubPillarResult {
  return {
    subPillar, status: 'ok', score: scoreSubPillar(analyzed, healthy, findings), analyzedCount: analyzed, healthyCount: healthy, findings,
    details: { status: 'ok', summary: `${subPillar} summary`, healthChip: 'x', contextLabel: '', contextValue: '', evidenceRows: [] },
  };
}

function snapshot(storeId: number, domain: string): StoreSnapshot {
  return {
    storeId, capturedAt: new Date(),
    shop: { domain, primaryUrl: `https://${domain}`, name: domain, email: null, currency: 'USD', country: 'US', timezone: 'UTC', planName: null },
    products: [], collections: [], pages: [], articles: [], policies: [], policyAccess: { available: true }, theme: null, storefront: null,
    redirects: { available: true, items: [], truncated: false }, crawl: null,
    coverage: { shop: true, products: true, collections: true, pages: true, articles: true, policies: true, metafields: true, theme: false, storefront: false, crawl: false },
    scope: { productLimit: 250, productsAvailable: null, collectionsAvailable: null, productsTruncated: false, collectionsTruncated: false, pagesTruncated: false, articlesTruncated: false },
    warnings: [],
  };
}

async function run(storeId: number, domain: string, checks: AuditCheck[], dayOffset: number) {
  const job = await insertReturning(jobs, { storeId, type: 'audit_run' });
  await runAuditJob(job.id, { resolveProvider: async () => ({ kind: 'test', buildSnapshot: async () => snapshot(storeId, domain) }), checks });
  const [done] = await db.select().from(jobs).where(eq(jobs.id, job.id));
  assert.equal(done!.status, 'succeeded', done!.error ?? '');
  await db.update(audits).set({ runAt: new Date(BASE + dayOffset * DAY) }).where(eq(audits.id, done!.auditId!));
  return done!.auditId!;
}

describe('report comparison honesty', () => {
  it('an area that was not measured is neither "fixed" nor "regressed", and has no score delta', async () => {
    const domain = `cmp-${process.pid}.myshopify.com`;
    const user = await insertReturning(users, { fullName: 'cmp', email: `cmp-${process.pid}@test.local` });
    const store = await insertReturning(stores, { ownerId: user.id, workspaceName: 'W', name: 'W', url: `https://${domain}`, platform: 'Shopify', industry: 'x', country: 'x', timezone: 'UTC', currency: 'USD' });
    try {
      const stable = check('content', 'metafields', () => measured('metafields', 10, 10));
      // Audit 1: seo/title-tags has an issue (score 80 cap).
      const a1 = await run(store.id, domain, [check('seo', 'title-tags', () => measured('title-tags', 10, 10, [issue('Titles too long')])), stable], 0);
      // Audit 2: title-tags could not be measured.
      const a2 = await run(store.id, domain, [check('seo', 'title-tags', () => 'unavailable'), stable], 7);
      // Audit 3: title-tags measured again, issue gone.
      const a3 = await run(store.id, domain, [check('seo', 'title-tags', () => measured('title-tags', 10, 10)), stable], 14);

      const first = await getReportComparison(user.id, { currentId: a2, previousId: a1 } as never);
      const titles = first.pillars.find((p) => p.pillar === 'seo')!.areas.find((a) => a.subPillar === 'title-tags')!;
      assert.equal(titles.current, null, 'unmeasured area has no current score (not 0)');
      assert.equal(titles.previous, 80);
      assert.equal(titles.delta, null, 'no delta between a score and nothing');
      assert.equal(first.pillars.find((p) => p.pillar === 'seo')!.delta, null);
      assert.deepEqual(first.issues.gone.map((i) => i.title), [], 'an unread area cannot have fixed anything');
      assert.deepEqual(first.issues.notRechecked.map((i) => i.title), ['Titles too long']);
      assert.equal(first.overall.current, 100, 'overall averages only what was measured (content 100)');

      const second = await getReportComparison(user.id, { currentId: a3, previousId: a1 } as never);
      assert.deepEqual(second.issues.gone.map((i) => i.title), ['Titles too long'], 'measured again and absent = fixed');
      assert.equal(second.pillars.find((p) => p.pillar === 'seo')!.delta, 20);

      // The default comparison for a3 is a2 (newest earlier MEASURED run); a2 measured content so it counts.
      const implicit = await getReportComparison(user.id, { currentId: a3 } as never);
      assert.equal(implicit.previous?.id, a2);
      // New issue in a later area appears as "appeared" with firstCheck = true when the older run never read it.
      assert.deepEqual(implicit.issues.appeared, []);
    } finally {
      await db.delete(users).where(eq(users.id, user.id));
    }
  });

  it('an audit that measured nothing shows "not measured" everywhere and is never a baseline, a trend point or a CSV score', async () => {
    const domain = `nil-${process.pid}.myshopify.com`;
    const user = await insertReturning(users, { fullName: 'nil', email: `nil-${process.pid}@test.local` });
    const store = await insertReturning(stores, { ownerId: user.id, workspaceName: 'W', name: 'Nil', url: `https://${domain}`, platform: 'Shopify', industry: 'x', country: 'x', timezone: 'UTC', currency: 'USD' });
    try {
      const good = await run(store.id, domain, [check('seo', 'title-tags', () => measured('title-tags', 10, 7))], 0);
      const nothing = await run(store.id, domain, [check('seo', 'title-tags', () => 'unavailable'), check('content', 'metafields', () => 'unavailable')], 7);
      const [row] = await db.select().from(audits).where(eq(audits.id, nothing));
      assert.equal(row!.overallScore, 0);
      assert.equal((row!.metadata as { overallAvailable: boolean }).overallAvailable, false);

      const dash = await getDashboardSummary(user.id);
      assert.equal(dash.latest.id, nothing);
      assert.equal((dash.latest.metadata as { overallAvailable: boolean }).overallAvailable, false, 'the dashboard payload carries the flag the UI must honour');
      assert.equal(dash.previous?.id, good, 'the previous run is the measured one');
      for (const pillarRow of dash.scores.filter((s) => s.subPillar === null)) {
        assert.equal((pillarRow.details as { status: string }).status, 'unavailable', `${pillarRow.pillar} pillar row must be flagged, its 0 is a placeholder`);
      }

      const list = await getReportAudits(user.id, { limit: 10 } as never);
      assert.equal(list.items.find((i) => i.id === nothing)!.overallScore, null);
      assert.equal(list.items.find((i) => i.id === good)!.overallScore, 70);

      const detail = await getReportAudit(user.id, nothing, {});
      assert.equal(detail.overallScore, null);
      assert.equal(detail.previous?.id, good);
      assert.ok(detail.pillars.every((p) => p.score === null && p.areas.every((a) => a.score === null && a.unavailableReason)), 'every area says why it is unmeasured');

      const trend = await getReportTrend(user.id, { limit: 12 });
      assert.deepEqual(trend.map((t) => t.id), [good], 'the placeholder 0 is not plotted');

      const cmp = await getReportComparison(user.id, {} as never);
      assert.equal(cmp.current.overallScore, null);
      assert.equal(cmp.overall.delta, null);

      const { csv } = await getReportCsv(user.id, {});
      assert.match(csv, /Overall score,Not measured\r\n/);
      assert.match(csv, /Change,\r\n/);
      assert.ok(!/Pillar performance[\s\S]*SEO,0,/.test(csv), 'no pillar is printed with the placeholder 0');
      assert.match(csv, /Not measured/);
    } finally {
      await db.delete(users).where(eq(users.id, user.id));
    }
  });
});
