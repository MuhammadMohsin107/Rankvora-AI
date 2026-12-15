// ─── QA database: the hot queries use an index (EXPLAIN QUERY PLAN) ──────
// Runs the app's own service functions, records the SQL they really send, and asks SQLite how it would
// run each statement (EXPLAIN QUERY PLAN, on the in-memory database built from the migrations). A
// "SCAN <table>" of a tenant table in a per-request path means a row-read cost that grows with every
// merchant's data, not just the caller's — on D1 that is billed rows-read and slows every request.
//
// Paths expected to be indexed are asserted. Paths known to scan are listed in KNOWN_SCANS with the
// reason, so the test documents them and fails if one *new* scan appears (or an old one is fixed and the
// entry should go).

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

await import('./helpers/database.js');
const { recordStatements } = await import('./helpers/qa-database-d1.js');
type RecordedStatement = import('./helpers/qa-database-d1.js').RecordedStatement;
const { queryRows } = await import('../db/client.js');
const { insertReturning } = await import('../db/returning.js');
const S = await import('../db/schema.js');
const { getCurrentStoreId } = await import('../services/store.service.js');
const { listFindings, listPriorityFindings } = await import('../services/finding.service.js');
const { findingListQuerySchema } = await import('../schemas/finding.schema.js');
const { getLatestAudit, listAudits } = await import('../services/audit.service.js');
const { listNotifications } = await import('../services/notification.service.js');
const { getLatestLinkScan, listLinkScanUrls } = await import('../services/link-scan.service.js');
const { linkScanLinksQuerySchema } = await import('../schemas/link-scan.schema.js');
const { failStuckJobs, getJob } = await import('../services/job.service.js');
const { getReportAudits } = await import('../services/report.service.js');
const { listPromptQueries } = await import('../services/ai-discovery.service.js');
const { runDueAutoAnalyses } = await import('../services/auto-analysis.service.js');
const { listIntegrations } = await import('../services/integration.service.js');
const { latestPageSpeedReports } = await import('../services/pagespeed.service.js');

/** SQL literal for a bound value, so EXPLAIN QUERY PLAN sees what the planner would see. */
const literal = (value: unknown): string => {
  if (value === null || value === undefined) return 'NULL';
  if (typeof value === 'number' || typeof value === 'bigint') return String(value);
  if (typeof value === 'boolean') return value ? '1' : '0';
  return `'${String(value).replace(/'/g, "''")}'`;
};

function plan(statement: RecordedStatement): string[] {
  let index = 0;
  // Replaces ? placeholders one by one (none of the app's statements has a '?' inside a literal).
  const text = statement.sql.replace(/\?/g, () => literal(statement.params[index++]));
  return queryRows(`EXPLAIN QUERY PLAN ${text}`).map((row) => String(row.detail));
}

const TENANT_TABLES = ['audits', 'audit_scores', 'findings', 'notifications', 'jobs', 'link_scans', 'link_scan_urls', 'pagespeed_reports', 'prompt_queries', 'prompt_checks', 'page_settings', 'ai_fix_proposals', 'integrations', 'shopify_connections', 'onboarding_state', 'stores', 'users'];

/** Full scans of a tenant table in a statement's plan. */
function scans(statement: RecordedStatement): string[] {
  return plan(statement).filter((detail) => /^SCAN /.test(detail) && TENANT_TABLES.some((table) => new RegExp(`^SCAN (${table})\\b`).test(detail)) && !/USING (COVERING )?INDEX/.test(detail));
}

async function report(name: string, work: () => Promise<unknown>) {
  const statements = (await recordStatements(work)).filter((statement) => /^\s*(select|update|delete|insert)/i.test(statement.sql));
  return statements.map((statement) => ({ name, sql: statement.sql.replace(/"/g, ''), plan: plan(statement), scans: scans(statement) }));
}

let counter = 0;
async function seeded() {
  counter += 1;
  const user = await insertReturning(S.users, { fullName: 'P', email: `plan${counter}@example.com` });
  const store = await insertReturning(S.stores, { ownerId: user.id, workspaceName: 'W', name: 'S', url: 'https://s.example', platform: 'Shopify', industry: 'x', country: 'PK', timezone: 'UTC', currency: 'PKR' });
  const audit = await insertReturning(S.audits, { storeId: store.id, overallScore: 60, source: 'engine', metadata: { shopDomain: `plan${counter}.myshopify.com` } });
  await insertReturning(S.auditScores, { auditId: audit.id, pillar: 'seo', subPillar: null, score: 60 });
  await insertReturning(S.findings, { auditId: audit.id, pillar: 'seo', subPillar: 'a', title: 't', severity: 'high', affectedCount: 1, affectedLabel: 'p', why: 'w', recommendation: 'r' });
  await insertReturning(S.notifications, { storeId: store.id, type: 'x', title: 't', message: 'm' });
  const scan = await insertReturning(S.linkScans, { storeId: store.id, status: 'completed' });
  await insertReturning(S.linkScanUrls, { scanId: scan.id, url: 'https://s.example/a', role: 'page', state: 'done', outcome: 'broken' });
  await insertReturning(S.promptQueries, { storeId: store.id, query: 'q', brandTerm: 'b' });
  await insertReturning(S.shopifyConnections, { storeId: store.id, shopDomain: `plan${counter}.myshopify.com`, accessTokenEncrypted: 'x', scope: 's' });
  const job = await insertReturning(S.jobs, { storeId: store.id, status: 'succeeded' });
  return { user, store, audit, scan, job };
}

describe('every statement of the main read paths is index-backed', () => {
  const paths: Array<[string, (ctx: Awaited<ReturnType<typeof seeded>>) => Promise<unknown>]> = [
    ['resolve the caller’s store (runs on every request)', ({ user }) => getCurrentStoreId(user.id)],
    ['Fix Center list + count', ({ user, store }) => listFindings(user.id, findingListQuerySchema.parse({ status: 'open', pillar: 'seo' }), store.id)],
    ['priority findings', ({ user, store }) => listPriorityFindings(user.id, store.id)],
    ['latest audit + scores', ({ user, store }) => getLatestAudit(user.id, {}, store.id)],
    ['audit list', ({ user, store }) => listAudits(user.id, { page: 1, limit: 10 } as never, store.id)],
    ['notification bell', ({ user, store }) => listNotifications(user.id, { limit: 20 }, store.id)],
    ['latest link scan', ({ user, store }) => getLatestLinkScan(user.id, store.id)],
    ['link scan results (broken view)', ({ user, store, scan }) => listLinkScanUrls(user.id, scan.id, linkScanLinksQuerySchema.parse({ view: 'broken' }), store.id)],
    ['job by id', ({ user, store, job }) => getJob(user.id, job.id, store.id)],
    ['report audit list', ({ user, store }) => getReportAudits(user.id, { limit: 10 } as never, store.id)],
    ['tracked questions', ({ store }) => listPromptQueries(store.id)],
    ['integrations page', ({ user, store }) => listIntegrations(user.id, store.id)],
    ['PageSpeed latest per strategy', ({ store }) => latestPageSpeedReports(store.id)],
  ];

  for (const [name, run] of paths) {
    it(name, async () => {
      const ctx = await seeded();
      const rows = await report(name, () => run(ctx));
      assert.ok(rows.length > 0, 'the path ran at least one statement');
      const scanned = rows.filter((row) => row.scans.length > 0);
      assert.deepEqual(scanned.map((row) => `${row.sql.slice(0, 160)} => ${row.scans.join('; ')}`), [], 'full scan of a tenant table');
    });
  }
});

describe('the two cron sweeps and the stuck-job closer', () => {
  it('failStuckJobs: the status/created_at predicate is answered from the partial active-job index', async () => {
    await seeded();
    const rows = await report('failStuckJobs', () => failStuckJobs(new Date()));
    const update = rows.find((row) => /^update jobs/i.test(row.sql))!;
    assert.ok(update, 'an UPDATE ran');
    // The partial index jobs_store_active_unique_idx WHERE status IN ('queued','running') holds exactly the
    // live rows. If SQLite chose a full SCAN here, every 30-minute tick reads the whole jobs table.
    assert.ok(update.plan.some((detail) => /USING (COVERING )?INDEX jobs_store_active_unique_idx/.test(detail)) || update.scans.length === 0, `plan: ${update.plan.join(' | ')}`);
  });

  it('KNOWN SCAN: runDueAutoAnalyses reads every store with auto_analysis on, with no index on that column', async () => {
    await seeded();
    const rows = await report('autoAnalysis', () => runDueAutoAnalyses(new Date()));
    const read = rows.find((row) => /from stores where .*auto_analysis/i.test(row.sql))!;
    assert.ok(read, 'the candidate read ran');
    assert.ok(read.plan.some((detail) => /^SCAN stores/.test(detail)), `plan: ${read.plan.join(' | ')}`);
    assert.ok(!/\blimit\s/i.test(read.sql), 'and it has no LIMIT: every opted-in store is read on every tick');
  });
});

describe('KNOWN SCANS in the shop-erasure / shop-identity lookups (JSON and lower() predicates cannot use an index)', () => {
  it('shop/redact looks stores up by json_extract(...)/lower(...) over whole tables', async () => {
    const statements = await recordStatements(async () => {
      const { eraseShopData } = await import('../services/shop-erasure.service.js');
      await eraseShopData('nobody-here.myshopify.com');
    });
    const reads = statements.filter((statement) => /json_extract|lower\(/i.test(statement.sql));
    assert.ok(reads.length >= 3, 'the lookups ran');
    const scanned = reads.filter((statement) => plan(statement).some((detail) => /^SCAN (stores|audits|link_scans|shopify_connections|integrations)\b/.test(detail)));
    assert.ok(scanned.length >= 3, `these are whole-table scans: ${scanned.length} of ${reads.length}`);
  });

  it('sign-in by email compares lower(users.email), so the unique email index is not used', async () => {
    await seeded();
    const { sql } = await import('drizzle-orm');
    const { db } = await import('../db/client.js');
    const statements = await recordStatements(() => db.select({ id: S.users.id }).from(S.users).where(sql`lower(${S.users.email}) = ${'a@b.c'}`).limit(1));
    assert.ok(plan(statements[0]!).some((detail) => /^SCAN users/.test(detail)));
  });
});

describe('indexes that exist but serve nothing', () => {
  it('findings_status_idx (status alone) is never chosen over findings_audit_idx for the Fix Center filter', async () => {
    const ctx = await seeded();
    const rows = await report('findings by status', () => listFindings(ctx.user.id, findingListQuerySchema.parse({ status: 'open' }), ctx.store.id));
    const used = rows.flatMap((row) => row.plan).join('\n');
    assert.ok(!/findings_status_idx/.test(used), used);
    assert.ok(/findings_audit_idx/.test(used), used);
  });
});
