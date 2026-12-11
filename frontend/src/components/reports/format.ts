import type { PillarKey } from '../../data/dashboard/dashboard.types';
import { pillarMeta, subPillarLabel } from '../../data/pillarMeta';
import type { AnalysisRef, ReportIssue } from '../../data/reports.repository';

/** "Dec 10, 2026, 5:00 PM" — a report is read later, so the year is always on it. */
export function formatReportDate(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime())
    ? iso
    : date.toLocaleString(undefined, { year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

export const scoreText = (score: number | null): string => (score === null ? 'Not measured' : String(score));

export const changeText = (delta: number | null): string => (delta === null ? '—' : delta > 0 ? `+${delta}` : String(delta));

export const analysisLabel = (analysis: AnalysisRef): string =>
  `${formatReportDate(analysis.runAt)} · ${analysis.overallScore === null ? 'not measured' : `score ${analysis.overallScore}`}`;

export const pillarName = (pillar: string): string => pillarMeta[pillar as PillarKey]?.label ?? pillar;

export const areaName = (pillar: string, subPillar: string): string => subPillarLabel(pillar as PillarKey, subPillar);

export const affectedText = (issue: ReportIssue): string => `${issue.affectedCount.toLocaleString()} ${issue.affectedLabel}`;
