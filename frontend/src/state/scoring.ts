import type { StoreState, PillarId, SubArea, IssueType, IssueResult, Severity } from './types';
import { PILLARS } from './catalog';

export const severityOrder: Record<Severity, number> = { critical: 0, high: 1, medium: 2, low: 3 };
export const severityTone: Record<Severity, 'critical' | 'warning' | 'caution' | 'info'> = { critical: 'critical', high: 'warning', medium: 'caution', low: 'info' };
export const severityLabel = (s: Severity) => s[0].toUpperCase() + s.slice(1);

export interface AreaScore { area: SubArea; score: number | null; analyzed: number; issues: number; healthy: number; status: SubArea['status']; label: string; tone: 'success' | 'info' | 'warning' | 'critical' | 'neutral'; openIssues: number; }

export function bandLabel(score: number | null, critical: number): { label: string; tone: AreaScore['tone'] } {
  if (critical > 0) return { label: 'Critical', tone: 'critical' };
  if (score === null) return { label: 'Not measured', tone: 'neutral' };
  if (score >= 90) return { label: 'Excellent', tone: 'success' };
  if (score >= 75) return { label: 'Good', tone: 'success' };
  if (score >= 50) return { label: 'Needs work', tone: 'warning' };
  return { label: 'Poor', tone: 'critical' };
}

/**
 * A connected store's area, from what the audit engine saved.
 *
 * The score is the engine's own (healthy items over analyzed items, capped by its worst finding), not
 * a second formula run over the findings the page could match to its issue list. That second formula
 * divided by the number of items WITH issues, so any area with an open issue scored about 0 and any
 * without scored 100, and it disagreed with the score the same audit saved and the history chart plots.
 */
function liveAreaScore(area: SubArea, issueTypes: IssueType[], results: IssueResult[]): AreaScore {
  if (area.status !== 'measured' || typeof area.liveScore !== 'number') return { area, score: null, analyzed: 0, issues: 0, healthy: 0, status: area.status === 'error' ? 'error' : 'not-measured', label: area.status === 'error' ? 'Measurement failed' : 'Not measured', tone: 'neutral', openIssues: 0 };
  const byId = new Map(results.map((r) => [r.issueId, r]));
  let openIssues = 0; let critical = 0;
  issueTypes.filter((t) => t.subArea === area.id).forEach((t) => { const r = byId.get(t.id); if (!r || r.status !== 'open') return; openIssues++; if ((r.severityOverride ?? t.severity) === 'critical') critical++; });
  const analyzed = Math.max(0, area.analyzedCount ?? 0);
  const healthy = Math.min(analyzed, Math.max(0, area.healthyCount ?? 0));
  return { area, score: area.liveScore, analyzed, issues: analyzed - healthy, healthy, status: 'measured', ...bandLabel(area.liveScore, critical), openIssues };
}

/** An area's score is the audit engine's own, saved with the audit. Nothing is worked out in the browser. */
export function areaScore(area: SubArea, issueTypes: IssueType[], results: IssueResult[]): AreaScore {
  return liveAreaScore(area, issueTypes, results);
}

export interface PillarScore { pillar: PillarId; score: number | null; areas: AreaScore[]; measured: number; total: number; coverage: number; provisional: boolean; insufficient: boolean; critical: number; high: number; open: number; label: string; tone: AreaScore['tone']; healthy: number; analyzed: number; }

type Scored = Pick<StoreState, 'subAreas' | 'issueTypes' | 'results' | 'liveScores'>;

export function pillarScore(pillar: PillarId, state: Scored): PillarScore {
  const areas = state.subAreas.filter((a) => a.pillar === pillar).map((a) => areaScore(a, state.issueTypes, state.results));
  const measured = areas.filter((a) => a.status === 'measured' && a.score !== null);
  const total = areas.length;
  const coverage = total ? Math.round((measured.length / total) * 100) : 0;
  const insufficient = coverage < 50;
  const engineScore = state.liveScores?.pillars[pillar];
  // The pillar score the audit saved. A pillar the engine did not score has no score; it is never averaged here.
  const score = measured.length === 0 || insufficient || typeof engineScore !== 'number' ? null : engineScore;
  const byId = new Map(state.results.map((r) => [r.issueId, r]));
  const open = state.issueTypes.filter((t) => (t.pillar === pillar || t.alsoIn.includes(pillar)) && byId.get(t.id)?.status === 'open');
  const sev = (t: IssueType) => byId.get(t.id)?.severityOverride ?? t.severity;
  const critical = open.filter((t) => sev(t) === 'critical').length;
  const high = open.filter((t) => sev(t) === 'high').length;
  const band = bandLabel(score, critical);
  return { pillar, score, areas, measured: measured.length, total, coverage, provisional: coverage < 80, insufficient, critical, high, open: open.length, label: score === null && critical === 0 ? (insufficient && measured.length ? 'Insufficient coverage' : 'Not measured') : band.label, tone: band.tone, healthy: measured.reduce((a, b) => a + b.healthy, 0), analyzed: measured.reduce((a, b) => a + b.analyzed, 0) };
}

export interface OverallScore { score: number | null; pillars: Record<PillarId, PillarScore>; coverage: number; provisional: boolean; critical: number; open: number; measured: number; total: number; label: string; tone: AreaScore['tone']; target: number; }
export const TARGET = 90;

export function overallScore(state: Scored): OverallScore {
  const pillars = Object.fromEntries(PILLARS.map((p) => [p.id, pillarScore(p.id, state)])) as Record<PillarId, PillarScore>;
  let measured = 0, total = 0, scored = 0;
  PILLARS.forEach((p) => { const ps = pillars[p.id]; measured += ps.measured; total += ps.total; if (ps.score !== null) scored++; });
  const byId = new Map(state.results.map((r) => [r.issueId, r]));
  const openIssues = state.issueTypes.filter((t) => byId.get(t.id)?.status === 'open');
  const open = openIssues.length;
  const critical = openIssues.filter((t) => (byId.get(t.id)?.severityOverride ?? t.severity) === 'critical').length;
  const coverage = total ? Math.round((measured / total) * 100) : 0;
  // The overall score the audit saved, so the gauge, the history chart and the reports agree.
  const score = scored === 0 || coverage < 50 ? null : state.liveScores?.overall ?? null;
  const band = bandLabel(score, critical);
  return { score, pillars, coverage, provisional: coverage < 80, critical, open, measured, total, label: score === null && critical === 0 ? 'Not measured' : band.label, tone: band.tone, target: TARGET };
}
