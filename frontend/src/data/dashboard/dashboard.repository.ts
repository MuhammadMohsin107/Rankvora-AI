import { api } from '../../lib/api';
import type { AuditRow, AuditScoreRow, FindingRow, StoreRow, TrendAuditRow } from '../api.types';
import { describeCoverage, isMeasuredScore } from '../api.types';
import { fetchFindingRows, isOutstandingStoreIssue } from '../findings.repository';
import { describePillar, pillarMeta, pillarOrder, pillarRoutes, scoreToStatus, subPillarLabel } from '../pillarMeta';
import type {
  AreaRow,
  DashboardData,
  HistoryPoint,
  PillarKey,
  PillarScore,
  PriorityIssue,
  ScanCoverage,
} from './dashboard.types';

interface DashboardSummary {
  latest: AuditRow;
  previous: AuditRow | null;
  scores: AuditScoreRow[];
  priorityFindings: FindingRow[];
}

/** How many past audits the chart and the history table can show. */
const HISTORY_LIMIT = 20;

function trendFrom(latest: number, previous: number | null): { trend: 'up' | 'down' | 'stable'; trendValue: number } {
  if (previous === null || latest === previous) return { trend: 'stable', trendValue: 0 };
  return { trend: latest > previous ? 'up' : 'down', trendValue: Math.abs(latest - previous) };
}

/** The sub-pillar page when the app has one for this slug, else the pillar dashboard. */
export function routeFor(pillar: PillarKey, subPillar: string): string {
  const base = pillarRoutes[pillar] ?? '/';
  return pillarMeta[pillar]?.subPillars.some((entry) => entry.id === subPillar) ? `${base}/${subPillar}` : base;
}

function toPriorityIssue(finding: FindingRow): PriorityIssue {
  const pillar = finding.pillar as PillarKey;
  return {
    id: String(finding.id),
    title: finding.title,
    description: finding.problem ?? finding.why,
    severity: finding.severity,
    pillar,
    pillarLabel: pillarMeta[pillar].label,
    actionLabel: finding.severity === 'critical' || finding.severity === 'high' ? 'Fix issue' : 'Review',
    reviewed: finding.status === 'reviewed',
    route: routeFor(pillar, finding.subPillar),
    affectedCount: finding.affectedCount,
    affectedLabel: finding.affectedLabel,
    population: typeof finding.details?.population === 'number' && finding.details.population > 0 ? finding.details.population : null,
    areaLabel: subPillarLabel(pillar, finding.subPillar),
    subPillar: finding.subPillar,
    recommendation: finding.recommendation,
    evidence: finding.evidence?.find((line) => typeof line === 'string' && line.trim().length > 0) ?? null,
  };
}

/**
 * Every area of every pillar the customer can see, as the latest audit left it. Driven by the pillar
 * catalog like the pillars themselves, so an area the audit produced no row for reads "Not measured"
 * rather than disappearing.
 */
function buildAreas(scores: AuditScoreRow[], findingRows: FindingRow[], issues: FindingRow[]): AreaRow[] {
  return pillarOrder.flatMap((pillar) => pillarMeta[pillar].subPillars.map((area) => {
    const belongs = (finding: FindingRow) => finding.pillar === pillar && finding.subPillar === area.id;
    const row = scores.find((score) => score.pillar === pillar && score.subPillar === area.id);
    const measured = row !== undefined && isMeasuredScore(row) ? row : null;
    // The same count the area's own page shows (backend audit.service.ts): the check's own when it
    // recorded one, else the items its findings touch, never fewer than the unhealthy ones.
    const withIssues = measured === null
      ? null
      : typeof measured.details?.issueCount === 'number'
        ? measured.details.issueCount
        : Math.max(
          findingRows.filter(belongs).reduce((sum, finding) => sum + finding.affectedCount, 0),
          (measured.analyzedCount ?? 0) - (measured.healthyCount ?? 0),
        );
    return {
      key: `${pillar}/${area.id}`,
      pillar,
      pillarLabel: pillarMeta[pillar].label,
      label: area.label,
      score: measured ? measured.score : null,
      ...(measured ? scoreToStatus(measured.score) : { status: 'not-measured' as const, statusLabel: 'Not measured' }),
      withIssues,
      analyzed: measured ? measured.analyzedCount ?? null : null,
      healthy: measured ? measured.healthyCount ?? null : null,
      unavailableReason: row !== undefined && !measured ? row.details?.unavailableReason ?? null : null,
      openIssues: issues.filter(belongs).length,
      route: routeFor(pillar, area.id),
    };
  }));
}

/** What the audit read of the store and of the storefront, from the metadata it was saved with. */
export function scanCoverageOf(audit: AuditRow): ScanCoverage {
  const meta = audit.metadata ?? null;
  const counts = meta?.resourceCounts;
  const covered = meta?.coverage?.crawl;
  return {
    resources: counts
      ? { products: counts.products ?? 0, collections: counts.collections ?? 0, pages: counts.pages ?? 0, articles: counts.articles ?? 0 }
      : null,
    crawl: meta?.crawl ?? null,
    crawlCovered: typeof covered === 'boolean' ? covered : null,
  };
}

export function toHistoryPoint(audit: TrendAuditRow): HistoryPoint {
  return {
    id: audit.id,
    runAt: audit.runAt,
    overall: audit.overallScore,
    pillars: Object.fromEntries(pillarOrder.map((key) => [key, audit.pillars?.[key]?.score ?? null])),
    areasMeasured: audit.pillars
      ? pillarOrder.reduce((sum, key) => sum + (audit.pillars?.[key]?.areasMeasured ?? 0), 0)
      : null,
  };
}

/** Fetches real dashboard data: summary + score history + store identity + the latest audit's
 * complete findings, assembled into `DashboardData`. */
export async function fetchDashboardData(): Promise<DashboardData> {
  const [summary, trend, store, findingRows] = await Promise.all([
    api.get<DashboardSummary>('/dashboard/summary'),
    api.get<TrendAuditRow[]>(`/reports/trend?limit=${HISTORY_LIMIT}`),
    api.get<StoreRow>('/stores/current'),
    // The COMPLETE set for the latest audit, not the summary's top ten: "Total issues" and
    // "Critical" were counted from a list the API caps at 10, so a store with 25 open issues read
    // "10" and nothing on screen said so.
    fetchFindingRows(),
  ]);

  const { latest, previous, scores } = summary;

  // The engine writes overallAvailable:false when NO pillar produced a measurable result; the
  // accompanying overall_score is a NOT-NULL placeholder zero, not a real score (runner.ts:83).
  // Rendering it through scoreToStatus() is what made an unmeasured store read as "Critical 0/100".
  // Older audits predate the metadata column, so `undefined` is treated as measured —
  // only an explicit `false` suppresses the score.
  const measured = latest.metadata?.overallAvailable !== false;
  // Only products are surfaced here: it is the resource that actually gets truncated on large
  // catalogues, and stacking every resource type onto the hero card would bury the point.
  const products = latest.metadata?.coverageDetail?.products;

  // A change needs two measured scores. The API returns the previous MEASURED audit, but an older
  // server may still send one that measured nothing, whose score is a placeholder.
  const previousScore = previous && previous.metadata?.overallAvailable !== false ? previous.overallScore : null;
  const { trend: scoreTrendDir, trendValue } = trendFrom(latest.overallScore, previousScore);
  const overallStatus = measured
    ? scoreToStatus(latest.overallScore)
    : { status: 'not-measured' as const, statusLabel: 'Not measured' };

  const pillarScores = scores.filter((score) => score.subPillar === null);
  // The API already orders these as the priority list is ordered: severity, then how many items
  // each affects. Filtering keeps that order.
  const issues = findingRows.filter(isOutstandingStoreIssue);

  // Driven by the pillar CATALOG, not by what the audit happened to return — the same rule
  // pillarDashboard.repository.ts already applies to sub-pillar areas.
  //
  // This previously did `.filter(Boolean)` on the lookup, which silently DELETED any pillar the
  // engine produced no row for. With checks registered only for SEO and Content, that dropped
  // Speed, CRO and AI Discovery from the dashboard entirely — they were absent, not zero, so the
  // merchant had no way to tell "not measured yet" from "does not exist". Keeping the catalog as
  // the source means a pillar can never disappear, and a future pillar needs no change here.
  const pillars: PillarScore[] = pillarOrder.map((key) => {
    const meta = pillarMeta[key];
    const row = pillarScores.find((score) => score.pillar === key);
    // A row whose details say 'unavailable' carries a NOT-NULL placeholder zero, not a result.
    const isMeasured = row ? isMeasuredScore(row) : false;
    const score = isMeasured && row ? row.score : null;
    const checksTotal = isMeasured ? row?.checksTotal ?? 0 : 0;
    const checksPassed = isMeasured ? row?.checksPassed ?? 0 : 0;
    const { status, statusLabel } = isMeasured && score !== null
      ? scoreToStatus(score)
      : { status: 'not-measured' as const, statusLabel: 'Not measured' };

    return {
      key,
      label: meta.label,
      score,
      status,
      statusLabel,
      description: isMeasured && score !== null
        ? describePillar(meta.label, score, checksTotal, checksPassed)
        : `${meta.label} has not been analyzed yet.`,
      icon: meta.icon,
      checksTotal,
      checksPassed,
      subPillars: meta.subPillars,
      openIssues: issues.filter((finding) => finding.pillar === key).length,
    };
  });

  return {
    storeName: store.name,
    storeUrl: store.url,
    lastUpdated: latest.runAt,
    overallScore: {
      score: latest.overallScore,
      status: overallStatus.status,
      statusLabel: overallStatus.statusLabel,
      trend: scoreTrendDir,
      trendValue,
      measured,
      coverageNote: describeCoverage(products, 'products'),
    },
    pillars,
    priorityIssues: issues.map(toPriorityIssue),
    areas: buildAreas(scores, findingRows, issues),
    // History points are the backend's measured engine audits (report.service.ts). The latest audit
    // is also dropped here when it measured nothing, which this page knows from the summary: its
    // score is a placeholder, and plotting it draws a collapse to 0 that never happened.
    history: trend.filter((audit) => measured || audit.id !== latest.id).map(toHistoryPoint),
    productsScanned: products ? { analyzed: products.analyzed, available: products.available } : null,
    scan: scanCoverageOf(latest),
    healthyItems: pillars.reduce((sum, pillar) => sum + pillar.checksPassed, 0),
    analyzedItems: pillars.reduce((sum, pillar) => sum + pillar.checksTotal, 0),
  };
}

/**
 * Formats relative time from an ISO date string.
 */
export function formatLastUpdated(isoDate: string): string {
  const date = new Date(isoDate);
  const now = new Date();
  const diffMs = now.getTime() - date.getTime();
  const diffMins = Math.floor(diffMs / 60000);
  const diffHours = Math.floor(diffMins / 60);
  const diffDays = Math.floor(diffHours / 24);

  if (diffMins < 1) return 'Just now';
  if (diffMins < 60) return `${diffMins}m ago`;
  if (diffHours < 24) return `${diffHours}h ago`;
  return `${diffDays}d ago`;
}
