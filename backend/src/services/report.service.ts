import { and, count, desc, eq, inArray, lt, notInArray, sql, type SQL } from 'drizzle-orm';
import { db } from '../db/client.js';
import { chunkForD1 } from '../db/limits.js';
import { auditScores, audits, findings, stores } from '../db/schema.js';
import { ApiError } from '../middleware/error.js';
import { getCurrentStoreId } from './store.service.js';
import { assertAuditOfConnectedShop, auditedShopOf, auditsOfShop, connectedShopOf, engineAuditsOf, isMeasuredAudit } from './audit.service.js';
import { criticalFindingKey } from './notification.service.js';
import { PILLAR_ORDER, pillarLabel, pillarRank, scoreStatus, severityRank, subPillarLabel } from '../lib/report-labels.js';
import { csvCell } from '../lib/csv.js';
import type { ReportAuditListQuery, ReportComparisonQuery, ReportExportQuery, ReportTrendQuery } from '../schemas/report.schema.js';

/**
 * The overall score over the store's recent audits, oldest first — the dashboard's trend line.
 *
 * Only points that ARE scores of this store:
 *   · engine audits — a 'seed' fixture never is;
 *   · measured audits — one that measured nothing stores a placeholder 0 (runner.ts), which the
 *     chart would plot as a real collapse to zero;
 *   · the shop the newest audit read — after a different shop is connected to the same store, the
 *     older audits describe another store and must not be drawn on the same line.
 *
 * Filtered after the read because the flags live in the JSON metadata column; the read is widened
 * so a run that measured nothing does not cost the chart a point.
 */
export async function getReportTrend(userId: number, { limit }: ReportTrendQuery, storeId?: number) {
  const resolvedStoreId = await getCurrentStoreId(userId, storeId);
  const candidates = await db
    .select()
    .from(audits)
    .where(engineAuditsOf(resolvedStoreId))
    .orderBy(desc(audits.runAt), desc(audits.id))
    .limit(limit * 3);
  const newestShop = candidates[0] ? auditedShopOf(candidates[0]) : null;
  const points = candidates
    .filter((audit) => isMeasuredAudit(audit) && (newestShop === null || auditedShopOf(audit) === newestShop))
    .slice(0, limit);
  const oldestFirst = points.reverse();
  const pillars = await pillarsByAudit(oldestFirst.map((audit) => audit.id));
  return oldestFirst.map((audit) => ({
    id: audit.id,
    runAt: audit.runAt,
    overallScore: audit.overallScore,
    pillars: pillars.get(audit.id) ?? {},
  }));
}

/** One pillar at one point of the trend. `score` is null when that run measured nothing in it. */
export interface TrendPillar {
  score: number | null;
  /** How many of the pillar's areas that run could measure. */
  areasMeasured: number;
}

/**
 * The pillar scores behind each trend point, and how many areas each run measured.
 *
 * Only the columns needed are read: a score row's `details` carries evidence rows that can be large,
 * so the one flag wanted from it is picked out in SQL.
 */
async function pillarsByAudit(auditIds: number[]): Promise<Map<number, Record<string, TrendPillar>>> {
  const byAudit = new Map<number, Record<string, TrendPillar>>();
  for (const ids of chunkForD1(auditIds)) {
    const rows = await db
      .select({
        auditId: auditScores.auditId,
        pillar: auditScores.pillar,
        subPillar: auditScores.subPillar,
        score: auditScores.score,
        status: sql<string | null>`json_extract(${auditScores.details}, '$.status')`,
      })
      .from(auditScores)
      .where(inArray(auditScores.auditId, ids));

    for (const row of rows) {
      const pillars = byAudit.get(row.auditId) ?? {};
      const entry = pillars[row.pillar] ?? { score: null, areasMeasured: 0 };
      const measured = row.status !== 'unavailable';
      if (row.subPillar === null) entry.score = measured ? row.score : null;
      else if (measured) entry.areasMeasured += 1;
      pillars[row.pillar] = entry;
      byAudit.set(row.auditId, pillars);
    }
  }
  return byAudit;
}

// ─── Which analyses a report may read ────────────────────────────────
//
// THE SHOP RULE (assertAuditOfConnectedShop in audit.service.ts). A store keeps its history across
// Disconnect, and a different shop can then be connected to it. Nothing a report reads, lists or
// compares may be of a shop other than the connected one, and a change is only ever measured
// between two analyses of the same shop.

type ScoreRow = typeof auditScores.$inferSelect;
type AuditRow = typeof audits.$inferSelect;

/** The shop an analysis read, from its metadata, lower-cased. NULL for rows that predate the field. */
const shopInMetadata = sql`lower(json_extract(${audits.metadata}, '$.shopDomain'))`;

/** Leaves out analyses of a shop other than `connected`. With no live connection, nothing is left out. */
function notAnotherShop(connected: string | null): SQL | undefined {
  return connected ? sql`COALESCE(${shopInMetadata}, '') IN ('', ${connected})` : undefined;
}

/** The newest analysis, refused when it is of a different shop than the one connected now. */
async function latestReportAudit(storeId: number): Promise<AuditRow> {
  const [latest] = await db.select().from(audits).where(engineAuditsOf(storeId)).orderBy(desc(audits.runAt), desc(audits.id)).limit(1);
  if (!latest) throw new ApiError(404, 'No completed audits found', 'AUDITS_NOT_FOUND');
  await assertAuditOfConnectedShop(storeId, latest);
  return latest;
}

/**
 * One of the store's analyses by id. Another merchant's id and a missing one are the same 404 — the
 * store filter is what makes them unreachable, not a later check.
 */
async function findReportAudit(storeId: number, auditId: number, connected: string | null): Promise<AuditRow> {
  const [audit] = await db.select().from(audits).where(and(engineAuditsOf(storeId), eq(audits.id, auditId))).limit(1);
  if (!audit) throw new ApiError(404, 'Report not found', 'REPORT_NOT_FOUND');
  const shop = auditedShopOf(audit);
  if (shop && connected && shop !== connected) {
    throw new ApiError(404, `That analysis was of a different Shopify store than the one connected now (${connected}).`, 'AUDIT_STALE_STORE');
  }
  return audit;
}

/**
 * The MEASURED analysis of the SAME SHOP before this one, or null.
 *
 * Measured: one that measured nothing stores a placeholder 0 as its score, which would be printed
 * as "previous overall" with a "Change" computed against it. Same shop: the rule the dashboard's
 * own "previous" follows (dashboard.service.ts), so the two never report different changes.
 */
async function previousMeasuredAudit(storeId: number, current: AuditRow): Promise<AuditRow | null> {
  const shop = auditedShopOf(current);
  const [previous] = await db
    .select()
    .from(audits)
    .where(and(
      engineAuditsOf(storeId),
      lt(audits.runAt, current.runAt),
      sql`COALESCE(json_extract(${audits.metadata}, '$.overallAvailable'), 1) != 0`,
      auditsOfShop(shop),
    ))
    .orderBy(desc(audits.runAt), desc(audits.id))
    .limit(1);
  return previous ?? null;
}

/** The pillars named in `exclude`. Only real pillar keys count, which also bounds the bound values. */
function hiddenPillars(exclude: string | undefined): string[] {
  const named = new Set((exclude ?? '').split(',').map((entry) => entry.trim()));
  return PILLAR_ORDER.filter((pillar) => named.has(pillar));
}

// ─── Reading one analysis ────────────────────────────────────────────

/** An analysis as a report names it. `overallScore` is null when that run measured nothing. */
export interface ReportAuditRef {
  id: number;
  runAt: Date;
  overallScore: number | null;
}

function auditRef(audit: AuditRow): ReportAuditRef {
  return { id: audit.id, runAt: audit.runAt, overallScore: isMeasuredAudit(audit) ? audit.overallScore : null };
}

export interface ReportArea {
  subPillar: string;
  score: number | null;
  analyzed: number | null;
  healthy: number | null;
  /** Why the area could not be measured, when it could not. */
  unavailableReason: string | null;
}

export interface ReportPillar {
  pillar: string;
  score: number | null;
  checksPassed: number | null;
  checksTotal: number | null;
  areas: ReportArea[];
}

export interface ReportIssue {
  id: number;
  pillar: string;
  subPillar: string;
  title: string;
  severity: string;
  status: string;
  affectedCount: number;
  affectedLabel: string;
}

const areaKey = (row: { pillar: string; subPillar: string | null }) => `${row.pillar}/${row.subPillar ?? ''}`;

/** Most severe first, then the app's pillar order, then the widest reach. */
function byPriority(a: ReportIssue, b: ReportIssue): number {
  return severityRank(a.severity) - severityRank(b.severity)
    || pillarRank(a.pillar) - pillarRank(b.pillar)
    || b.affectedCount - a.affectedCount
    || a.title.localeCompare(b.title);
}

/**
 * One analysis's scores and issues. Only the columns a report shows are read: `details` and the
 * evidence rows can be large, so the two flags wanted from them are picked out in SQL.
 */
async function readAnalysis(auditId: number, hidden: string[]) {
  const [scoreRows, findingRows] = await Promise.all([
    db
      .select({
        pillar: auditScores.pillar,
        subPillar: auditScores.subPillar,
        score: auditScores.score,
        checksTotal: auditScores.checksTotal,
        checksPassed: auditScores.checksPassed,
        analyzedCount: auditScores.analyzedCount,
        healthyCount: auditScores.healthyCount,
        status: sql<string | null>`json_extract(${auditScores.details}, '$.status')`,
        reason: sql<string | null>`json_extract(${auditScores.details}, '$.unavailableReason')`,
      })
      .from(auditScores)
      .where(and(eq(auditScores.auditId, auditId), hidden.length > 0 ? notInArray(auditScores.pillar, hidden) : undefined)),
    db
      .select({
        id: findings.id,
        pillar: findings.pillar,
        subPillar: findings.subPillar,
        title: findings.title,
        severity: findings.severity,
        status: findings.status,
        affectedCount: findings.affectedCount,
        affectedLabel: findings.affectedLabel,
        notChecked: sql<number | null>`json_extract(${findings.details}, '$.notChecked')`,
      })
      .from(findings)
      .where(and(eq(findings.auditId, auditId), hidden.length > 0 ? notInArray(findings.pillar, hidden) : undefined)),
  ]);

  const measuredAreas = new Set<string>();
  const byPillar = new Map<string, ReportPillar>();
  for (const row of scoreRows) {
    const measured = row.status !== 'unavailable';
    const entry = byPillar.get(row.pillar) ?? { pillar: row.pillar, score: null, checksPassed: null, checksTotal: null, areas: [] };
    if (row.subPillar === null) {
      entry.score = measured ? row.score : null;
      entry.checksPassed = measured ? row.checksPassed : null;
      entry.checksTotal = measured ? row.checksTotal : null;
    } else {
      if (measured) measuredAreas.add(areaKey(row));
      entry.areas.push({
        subPillar: row.subPillar,
        score: measured ? row.score : null,
        analyzed: measured ? row.analyzedCount : null,
        healthy: measured ? row.healthyCount : null,
        unavailableReason: measured ? null : row.reason,
      });
    }
    byPillar.set(row.pillar, entry);
  }
  const pillars = [...byPillar.values()].sort((a, b) => pillarRank(a.pillar) - pillarRank(b.pillar));
  for (const pillar of pillars) pillar.areas.sort((a, b) => subPillarLabel(a.subPillar).localeCompare(subPillarLabel(b.subPillar)));

  // A "not checked" row records that something could not be read. It is not a problem found in the
  // store (audit-engine/types.ts), so it is in no list or count — but its area was not fully read.
  const issues: ReportIssue[] = [];
  const partlyUnread = new Set<string>();
  for (const { notChecked, ...issue } of findingRows) {
    if (notChecked) partlyUnread.add(areaKey(issue));
    else issues.push(issue);
  }
  issues.sort(byPriority);

  return { pillars, issues, measuredAreas, partlyUnread };
}

// ─── The analyses to choose from ─────────────────────────────────────

export interface ReportAuditListItem extends ReportAuditRef {
  issues: number;
  critical: number;
}

async function issueCounts(auditIds: number[], hidden: string[]): Promise<Map<number, { issues: number; critical: number }>> {
  const counts = new Map<number, { issues: number; critical: number }>();
  for (const ids of chunkForD1(auditIds)) {
    const rows = await db
      .select({ auditId: findings.auditId, severity: findings.severity, value: count() })
      .from(findings)
      .where(and(
        inArray(findings.auditId, ids),
        sql`COALESCE(json_extract(${findings.details}, '$.notChecked'), 0) != 1`,
        hidden.length > 0 ? notInArray(findings.pillar, hidden) : undefined,
      ))
      .groupBy(findings.auditId, findings.severity);
    for (const row of rows) {
      const entry = counts.get(row.auditId) ?? { issues: 0, critical: 0 };
      entry.issues += row.value;
      if (row.severity === 'critical') entry.critical += row.value;
      counts.set(row.auditId, entry);
    }
  }
  return counts;
}

/** The analyses of the connected shop, newest first, with what each one found. */
export async function getReportAudits(userId: number, { limit, exclude }: ReportAuditListQuery, storeId?: number) {
  const resolvedStoreId = await getCurrentStoreId(userId, storeId);
  const where = and(engineAuditsOf(resolvedStoreId), notAnotherShop(await connectedShopOf(resolvedStoreId)));
  const [rows, [total]] = await Promise.all([
    db
      .select({
        id: audits.id,
        runAt: audits.runAt,
        overallScore: audits.overallScore,
        available: sql<number | null>`json_extract(${audits.metadata}, '$.overallAvailable')`,
      })
      .from(audits)
      .where(where)
      .orderBy(desc(audits.runAt), desc(audits.id))
      .limit(limit),
    db.select({ value: count() }).from(audits).where(where),
  ]);

  const counts = await issueCounts(rows.map((audit) => audit.id), hiddenPillars(exclude));
  const items: ReportAuditListItem[] = rows.map((audit) => ({
    id: audit.id,
    runAt: audit.runAt,
    // json_extract reads a stored `false` as 0.
    overallScore: audit.available === 0 ? null : audit.overallScore,
    ...(counts.get(audit.id) ?? { issues: 0, critical: 0 }),
  }));
  return { items, total: total?.value ?? 0 };
}

/** One past analysis: its scores, its issues, and the one its change is measured against. */
export async function getReportAudit(userId: number, auditId: number, { exclude }: { exclude?: string }, storeId?: number) {
  const resolvedStoreId = await getCurrentStoreId(userId, storeId);
  const audit = await findReportAudit(resolvedStoreId, auditId, await connectedShopOf(resolvedStoreId));
  const [{ pillars, issues }, previous] = await Promise.all([
    readAnalysis(audit.id, hiddenPillars(exclude)),
    previousMeasuredAudit(resolvedStoreId, audit),
  ]);
  return { ...auditRef(audit), previous: previous ? auditRef(previous) : null, pillars, issues };
}

// ─── Two analyses side by side ───────────────────────────────────────

export interface ScoreChange {
  current: number | null;
  previous: number | null;
  /** Null unless both runs measured it. */
  delta: number | null;
}

function scoreChange(current: number | null | undefined, previous: number | null | undefined): ScoreChange {
  const now = current ?? null;
  const before = previous ?? null;
  return { current: now, previous: before, delta: now === null || before === null ? null : now - before };
}

/** The keys of two lists, once each, in the newer list's order. */
function unionKeys<T>(newer: T[], older: T[], keyOf: (item: T) => string): string[] {
  return [...new Set([...newer.map(keyOf), ...older.map(keyOf)])];
}

type Analysis = Awaited<ReturnType<typeof readAnalysis>>;

function comparePillars(current: Analysis, previous: Analysis | null) {
  const older = previous?.pillars ?? [];
  return unionKeys(current.pillars, older, (pillar) => pillar.pillar)
    .sort((a, b) => pillarRank(a) - pillarRank(b))
    .map((key) => {
      const now = current.pillars.find((pillar) => pillar.pillar === key);
      const before = older.find((pillar) => pillar.pillar === key);
      return {
        pillar: key,
        ...scoreChange(now?.score, before?.score),
        areas: unionKeys(now?.areas ?? [], before?.areas ?? [], (area) => area.subPillar).map((subPillar) => ({
          subPillar,
          ...scoreChange(
            now?.areas.find((area) => area.subPillar === subPillar)?.score,
            before?.areas.find((area) => area.subPillar === subPillar)?.score,
          ),
        })),
      };
    });
}

/**
 * Which issues are new, which are gone, and which nobody can say about. The same issue is the same
 * pillar, area and title (titles name the problem, not a count — see criticalFindingKey).
 *
 * An issue missing from the newer run is only "gone" when that run read its area. If it could not,
 * calling it fixed would report an improvement nobody observed.
 */
function compareIssues(current: Analysis, previous: Analysis) {
  const now = new Map(current.issues.map((issue) => [criticalFindingKey(issue), issue]));
  const before = new Map(previous.issues.map((issue) => [criticalFindingKey(issue), issue]));

  const appeared = [...now]
    .filter(([key]) => !before.has(key))
    // `firstCheck`: the older run did not measure this area, so the issue may not be new at all.
    .map(([, issue]) => ({ ...issue, firstCheck: !previous.measuredAreas.has(areaKey(issue)) }));
  const missing = [...before].filter(([key]) => !now.has(key)).map(([, issue]) => issue);
  const wasReread = (issue: ReportIssue) => current.measuredAreas.has(areaKey(issue)) && !current.partlyUnread.has(areaKey(issue));

  return {
    appeared,
    gone: missing.filter(wasReread),
    notRechecked: missing.filter((issue) => !wasReread(issue)),
    continuing: now.size - appeared.length,
  };
}

/** True when `a` ran after `b`. */
function ranAfter(a: AuditRow, b: AuditRow): boolean {
  const difference = a.runAt.getTime() - b.runAt.getTime();
  return difference > 0 || (difference === 0 && a.id > b.id);
}

export async function getReportComparison(userId: number, { currentId, previousId, exclude }: ReportComparisonQuery = {}, storeId?: number) {
  const resolvedStoreId = await getCurrentStoreId(userId, storeId);
  const connected = await connectedShopOf(resolvedStoreId);

  let current = currentId
    ? await findReportAudit(resolvedStoreId, currentId, connected)
    : await latestReportAudit(resolvedStoreId);
  let previous: AuditRow | null;

  if (previousId) {
    if (previousId === current.id) throw new ApiError(400, 'Pick two different analyses to compare.', 'SAME_ANALYSIS');
    previous = await findReportAudit(resolvedStoreId, previousId, connected);
    const shops = [auditedShopOf(current), auditedShopOf(previous)];
    if (shops[0] && shops[1] && shops[0] !== shops[1]) {
      throw new ApiError(400, 'Those two analyses are of different Shopify stores, so they cannot be compared.', 'DIFFERENT_STORES');
    }
    // Always older to newer, whichever way round they were picked.
    if (ranAfter(previous, current)) [current, previous] = [previous, current];
  } else {
    previous = await previousMeasuredAudit(resolvedStoreId, current);
  }

  const hidden = hiddenPillars(exclude);
  const [now, before] = await Promise.all([
    readAnalysis(current.id, hidden),
    previous ? readAnalysis(previous.id, hidden) : Promise.resolve(null),
  ]);
  const ref = auditRef(current);
  const previousRef = previous ? auditRef(previous) : null;

  return {
    current: ref,
    previous: previousRef,
    overall: scoreChange(ref.overallScore, previousRef?.overallScore),
    pillars: comparePillars(now, before),
    issues: before ? compareIssues(now, before) : { appeared: [], gone: [], notRechecked: [], continuing: 0 },
  };
}

export function escapeCsv(value: string | number | Date | null) {
  // csvCell also defuses a text cell a spreadsheet would run as a formula (=, +, -, @): the store name
  // and page addresses come from outside.
  // A plain signed number ("+15" for a score change) is read by a spreadsheet as a number, never as a formula.
  if (typeof value === 'string' && /^[+-]?\d+(\.\d+)?$/.test(value)) return value;
  return csvCell(value);
}

// ─── CSV export ───────────────────────────────────────────────────────
//
// The old export was five columns of `audit_scores` in whatever order the database returned them, with
// sub-pillar rows and pillar rows interleaved and no way to tell which was which. What follows is
// a report: a summary of the run, the pillar comparison the Reports page shows, the sub-pillar
// breakdown behind it, and the prioritised issue list — each a clean table, in the order a person
// reads an audit.

/** `details.status === 'unavailable'` means the stored score is a placeholder, not a result. */
function isMeasured(score: ScoreRow): boolean {
  const details = (score.details ?? {}) as { status?: string };
  return details.status !== 'unavailable';
}

function scoreCell(score: ScoreRow): string {
  return isMeasured(score) ? String(score.score) : 'Not measured';
}

/** UTC, spelled out. A bare ISO string in a spreadsheet cell is read as text and sorts wrong. */
function reportDate(value: Date | string): string {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toISOString().replace('T', ' ').slice(0, 16) + ' UTC';
}

function signed(value: number): string {
  return value > 0 ? `+${value}` : String(value);
}

/** 'critical' / 'open' are storage values. A column a person reads says "Critical" and "Open". */
function sentence(value: string): string {
  return value ? value.charAt(0).toUpperCase() + value.slice(1) : '';
}

function row(cells: (string | number | null)[]): string {
  return cells.map(escapeCsv).join(',');
}

async function resolveExportAudit(storeId: number, auditId?: number, previousId?: number): Promise<{ current: AuditRow; previous: AuditRow | null }> {
  const connected = await connectedShopOf(storeId);
  const current = auditId ? await findReportAudit(storeId, auditId, connected) : await latestReportAudit(storeId);
  if (!previousId || previousId === current.id) {
    return { current, previous: await previousMeasuredAudit(storeId, current) };
  }

  const previous = await findReportAudit(storeId, previousId, connected);
  const shops = [auditedShopOf(current), auditedShopOf(previous)];
  if (shops[0] && shops[1] && shops[0] !== shops[1]) {
    throw new ApiError(400, 'Those two analyses are of different Shopify stores, so they cannot be compared.', 'DIFFERENT_STORES');
  }
  return { current, previous };
}

export interface ReportCsvResult {
  csv: string;
  filename: string;
}

export async function getReportCsv(userId: number, query: ReportExportQuery = {}): Promise<ReportCsvResult> {
  const resolvedStoreId = await getCurrentStoreId(userId, query.storeId);
  const [store] = await db.select().from(stores).where(eq(stores.id, resolvedStoreId)).limit(1);
  const { current, previous } = await resolveExportAudit(resolvedStoreId, query.auditId, query.previousId);

  const [allScores, allPreviousScores, allIssues] = await Promise.all([
    db.select().from(auditScores).where(eq(auditScores.auditId, current.id)),
    previous ? db.select().from(auditScores).where(eq(auditScores.auditId, previous.id)) : Promise.resolve([] as ScoreRow[]),
    db.select().from(findings).where(eq(findings.auditId, current.id)),
  ]);

  // Pillars the app does not show this customer are left out of the file too, rows and issues alike.
  const hidden = new Set((query.exclude ?? '').split(',').map((entry) => entry.trim()).filter(Boolean));
  const shown = <T extends { pillar: string }>(rows: T[]) => rows.filter((entry) => !hidden.has(entry.pillar));
  const currentScores = shown(allScores);
  const previousScores = shown(allPreviousScores);
  // "Not checked" rows are not problems found in the store (audit-engine/types.ts).
  const issueRows = shown(allIssues).filter((finding) => !(finding.details as { notChecked?: boolean } | null)?.notChecked);

  const previousByKey = new Map(previousScores.map((score) => [`${score.pillar}:${score.subPillar ?? ''}`, score]));
  const overallMeasured = (current.metadata as { overallAvailable?: boolean } | null)?.overallAvailable !== false;
  const lines: string[] = [];

  // ── 1. Report summary ──────────────────────────────────────────────
  lines.push(row(['Rankvora AI report']));
  lines.push(row(['Store', store?.name ?? '']));
  lines.push(row(['Store URL', store?.url ?? '']));
  lines.push(row(['Report date', reportDate(current.runAt)]));
  lines.push(row(['Compared with', previous ? reportDate(previous.runAt) : 'No earlier audit']));
  lines.push(row(['Overall score', overallMeasured ? String(current.overallScore) : 'Not measured']));
  // A chosen comparison can name a run that measured nothing, whose stored 0 is not a score.
  const previousScore = previous && isMeasuredAudit(previous) ? previous.overallScore : null;
  lines.push(row(['Previous overall score', previousScore === null ? '' : String(previousScore)]));
  lines.push(row(['Change', previousScore !== null && overallMeasured ? signed(current.overallScore - previousScore) : '']));
  lines.push(row(['Issues found', String(issueRows.length)]));
  // A seeded fixture must never leave the building looking like a real audit of the store.
  if (current.source !== 'engine') lines.push(row(['Data source', `${current.source} (not a live audit of this store)`]));
  lines.push('');

  // ── 2. Pillar performance ──────────────────────────────────────────
  const pillarRows = currentScores
    .filter((score) => score.subPillar === null)
    .sort((a, b) => pillarRank(a.pillar) - pillarRank(b.pillar));

  lines.push(row(['Pillar performance']));
  lines.push(row(['Pillar', 'Current score', 'Previous score', 'Change', 'Status', 'Checks passed', 'Checks total']));
  for (const score of pillarRows) {
    const before = previousByKey.get(`${score.pillar}:`);
    const measured = isMeasured(score);
    lines.push(row([
      pillarLabel(score.pillar),
      scoreCell(score),
      before && isMeasured(before) ? String(before.score) : '',
      before && isMeasured(before) && measured ? signed(score.score - before.score) : '',
      measured ? scoreStatus(score.score) : 'Not measured',
      score.checksPassed ?? '',
      score.checksTotal ?? '',
    ]));
  }
  lines.push('');

  // ── 3. Sub-pillar breakdown ────────────────────────────────────────
  // Sorted by the LABEL, not the slug: the reader sees "Canonicals & duplicates" before
  // "Image alt text", so ordering by 'canonicals' vs 'image-alt-text' would look arbitrary.
  const subPillarRows = currentScores
    .filter((score) => score.subPillar !== null)
    .sort((a, b) =>
      pillarRank(a.pillar) - pillarRank(b.pillar)
      || subPillarLabel(a.subPillar ?? '').localeCompare(subPillarLabel(b.subPillar ?? '')));

  lines.push(row(['Sub-pillar breakdown']));
  lines.push(row(['Pillar', 'Sub-pillar', 'Score', 'Status', 'Items analyzed', 'Items healthy', 'Items with issues', 'Notes']));
  for (const score of subPillarRows) {
    const details = (score.details ?? {}) as { status?: string; unavailableReason?: string; summary?: string };
    const measured = isMeasured(score);
    const analyzed = score.analyzedCount ?? 0;
    const healthy = score.healthyCount ?? 0;
    lines.push(row([
      pillarLabel(score.pillar),
      subPillarLabel(score.subPillar ?? ''),
      scoreCell(score),
      measured ? scoreStatus(score.score) : 'Not measured',
      measured ? analyzed : '',
      measured ? healthy : '',
      measured ? Math.max(analyzed - healthy, 0) : '',
      // The reason a check could not measure is the most useful thing on an unmeasured row.
      measured ? details.summary ?? '' : details.unavailableReason ?? '',
    ]));
  }
  lines.push('');

  // ── 4. Issues, most severe first ───────────────────────────────────
  lines.push(row(['Issues']));
  lines.push(row(['Priority', 'Severity', 'Pillar', 'Sub-pillar', 'Issue', 'Status', 'Affected items', 'Affected unit', 'Share of sub-pillar affected (%)', 'Recommendation']));
  if (issueRows.length === 0) {
    // Padded to the header's width so the block stays a rectangle a spreadsheet can read.
    lines.push(row(['', '', '', '', 'No issues found in this audit', '', '', '', '', '']));
  } else {
    const ordered = [...issueRows].sort((a, b) =>
      severityRank(a.severity) - severityRank(b.severity)
      || pillarRank(a.pillar) - pillarRank(b.pillar)
      || b.affectedCount - a.affectedCount
      || a.title.localeCompare(b.title));

    ordered.forEach((finding, index) => {
      lines.push(row([
        index + 1,
        sentence(finding.severity),
        pillarLabel(finding.pillar),
        subPillarLabel(finding.subPillar),
        finding.title,
        sentence(finding.status),
        finding.affectedCount,
        finding.affectedLabel,
        // The share of the sub-pillar's analyzed items this finding covers — not score points,
        // which is what the old "Potential score lift" heading and its "+" sign implied.
        finding.scoreLift > 0 ? finding.scoreLift : '',
        finding.recommendation,
      ]));
    });
  }

  const slug = (store?.name ?? 'store').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'store';
  const stamp = reportDate(current.runAt).slice(0, 10);
  // \r\n: Excel treats a lone \n inside a quoted cell as a row break on some platforms.
  return { csv: lines.join('\r\n'), filename: `rankvora-ai-report-${slug}-${stamp}.csv` };
}
