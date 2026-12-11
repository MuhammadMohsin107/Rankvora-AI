import { hiddenPillarKeys } from '../config/modules';
import { api } from '../lib/api';
import type { TrendAuditRow } from './api.types';
import { toHistoryPoint } from './dashboard/dashboard.repository';
import type { HistoryPoint, Severity } from './dashboard/dashboard.types';
import type { FindingStatus } from './findings.repository';

// ─── What the Reports page reads ─────────────────────────────────────
// The shapes of /api/reports. Every request names the pillars this customer is not shown, so their
// scores and issues are never in the answer.

/** One analysis. `overallScore` is null when that run measured nothing. */
export interface AnalysisRef {
  id: number;
  runAt: string;
  overallScore: number | null;
}

export interface AnalysisListItem extends AnalysisRef {
  issues: number;
  critical: number;
}

export interface AnalysisList {
  items: AnalysisListItem[];
  total: number;
}

export interface ReportArea {
  subPillar: string;
  score: number | null;
  analyzed: number | null;
  healthy: number | null;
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
  severity: Severity;
  /** What the merchant has decided about it; 'ignored' and 'reviewed' carry over between analyses. */
  status: FindingStatus;
  affectedCount: number;
  affectedLabel: string;
}

export interface AnalysisSummary extends AnalysisRef {
  previous: AnalysisRef | null;
  pillars: ReportPillar[];
  issues: ReportIssue[];
}

export interface ScoreChange {
  current: number | null;
  previous: number | null;
  delta: number | null;
}

export interface ComparedPillar extends ScoreChange {
  pillar: string;
  areas: Array<ScoreChange & { subPillar: string }>;
}

export interface AnalysisComparison {
  current: AnalysisRef;
  previous: AnalysisRef | null;
  overall: ScoreChange;
  pillars: ComparedPillar[];
  issues: {
    /** `firstCheck`: the older analysis did not read this area, so the issue may not be new. */
    appeared: Array<ReportIssue & { firstCheck: boolean }>;
    gone: ReportIssue[];
    /** Missing from the newer analysis, which could not read their area. */
    notRechecked: ReportIssue[];
    continuing: number;
  };
}

/** The newest analyses offered for opening and comparing — the most the server lists in one go. */
export const ANALYSIS_LIST_LIMIT = 100;
const TREND_LIMIT = 20;

function withHidden(params: Record<string, string | number | undefined> = {}): string {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined) query.set(key, String(value));
  }
  const hidden = hiddenPillarKeys();
  if (hidden.length > 0) query.set('exclude', hidden.join(','));
  return query.size > 0 ? `?${query.toString()}` : '';
}

export function fetchAnalyses(): Promise<AnalysisList> {
  return api.get<AnalysisList>(`/reports/audits${withHidden({ limit: ANALYSIS_LIST_LIMIT })}`);
}

export function fetchAnalysis(id: number): Promise<AnalysisSummary> {
  return api.get<AnalysisSummary>(`/reports/audits/${id}${withHidden()}`);
}

export function fetchComparison(currentId: number, previousId: number): Promise<AnalysisComparison> {
  return api.get<AnalysisComparison>(`/reports/comparison${withHidden({ currentId, previousId })}`);
}

/** The score trend, in the shape the dashboard's chart draws. */
export async function fetchScoreHistory(): Promise<HistoryPoint[]> {
  const trend = await api.get<TrendAuditRow[]>(`/reports/trend?limit=${TREND_LIMIT}`);
  return trend.map(toHistoryPoint);
}
