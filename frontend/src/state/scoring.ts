import type { DemoState, PillarId, SubArea, IssueType, IssueResult, Severity } from './types';
import { PILLARS } from '../fixtures/pillars';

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

export function areaScore(area: SubArea, issueTypes: IssueType[], results: IssueResult[], state?: Pick<DemoState, 'prompts'>): AreaScore {
  const byId = new Map(results.map((r) => [r.issueId, r]));
  const own = issueTypes.filter((t) => t.subArea === area.id);
  if (area.status !== 'measured') return { area, score: null, analyzed: 0, issues: 0, healthy: 0, status: area.status, label: area.status === 'error' ? 'Measurement failed' : 'Not measured', tone: 'neutral', openIssues: 0 };
  if (area.id === 'prompt-tracking' && state) {
    const rates = state.prompts.map((p) => p.trend.length ? p.trend[p.trend.length - 1].mentionRate : 0);
    const score = rates.length ? Math.round(rates.reduce((a, b) => a + b, 0) / rates.length) : null;
    const issues = rates.filter((r) => r < 50).length;
    return { area, score, analyzed: rates.length, issues, healthy: rates.length - issues, status: 'measured', ...bandLabel(score, 0), openIssues: 0 };
  }
  // Each affected item counts once, weighted by the worst severity among its issues
  // (critical 2×, high 1.5×, medium 1×, low 0.5×), capped at the number of analyzed items.
  const weightOf: Record<Severity, number> = { critical: 2, high: 1.5, medium: 1, low: 0.5 };
  const affected = new Map<string, number>();
  let openIssues = 0; let critical = 0;
  own.forEach((t) => { const r = byId.get(t.id); if (!r || r.status !== 'open') return; openIssues++; const sev = r.severityOverride ?? t.severity; const w = weightOf[sev]; const ids = r.affectedIds.length ? r.affectedIds : Array.from({ length: r.affectedCount }, (_, i) => `${t.id}-${i}`); ids.forEach((id) => affected.set(id, Math.max(affected.get(id) ?? 0, w))); if (sev === 'critical') critical++; });
  const issues = Math.min(area.analyzed, affected.size);
  const weighted = Math.min(area.analyzed, [...affected.values()].reduce((a, b) => a + b, 0));
  const healthy = Math.max(0, area.analyzed - issues);
  const score = area.analyzed === 0 ? null : Math.round(((area.analyzed - weighted) / area.analyzed) * 100);
  return { area, score, analyzed: area.analyzed, issues, healthy, status: 'measured', ...bandLabel(score, critical), openIssues };
}

export interface PillarScore { pillar: PillarId; score: number | null; areas: AreaScore[]; measured: number; total: number; coverage: number; provisional: boolean; insufficient: boolean; critical: number; high: number; open: number; label: string; tone: AreaScore['tone']; healthy: number; analyzed: number; }

export function pillarScore(pillar: PillarId, state: Pick<DemoState, 'subAreas' | 'issueTypes' | 'results' | 'prompts'>): PillarScore {
  const areas = state.subAreas.filter((a) => a.pillar === pillar).map((a) => areaScore(a, state.issueTypes, state.results, state));
  const measured = areas.filter((a) => a.status === 'measured' && a.score !== null);
  const coverage = areas.length ? Math.round((measured.length / areas.length) * 100) : 0;
  const insufficient = coverage < 50;
  const score = measured.length === 0 || insufficient ? null : Math.round(measured.reduce((a, b) => a + (b.score ?? 0), 0) / measured.length);
  const byId = new Map(state.results.map((r) => [r.issueId, r]));
  const open = state.issueTypes.filter((t) => (t.pillar === pillar || t.alsoIn.includes(pillar)) && byId.get(t.id)?.status === 'open');
  const sev = (t: IssueType) => byId.get(t.id)?.severityOverride ?? t.severity;
  const critical = open.filter((t) => sev(t) === 'critical').length;
  const high = open.filter((t) => sev(t) === 'high').length;
  const band = bandLabel(score, critical);
  return { pillar, score, areas, measured: measured.length, total: areas.length, coverage, provisional: coverage < 80, insufficient, critical, high, open: open.length, label: score === null && critical === 0 ? (insufficient && measured.length ? 'Insufficient coverage' : 'Not measured') : band.label, tone: band.tone, healthy: measured.reduce((a, b) => a + b.healthy, 0), analyzed: measured.reduce((a, b) => a + b.analyzed, 0) };
}

export interface OverallScore { score: number | null; pillars: Record<PillarId, PillarScore>; coverage: number; provisional: boolean; critical: number; open: number; measured: number; total: number; label: string; tone: AreaScore['tone']; target: number; }
export const TARGET = 90;

export function overallScore(state: Pick<DemoState, 'subAreas' | 'issueTypes' | 'results' | 'prompts'>): OverallScore {
  const pillars = Object.fromEntries(PILLARS.map((p) => [p.id, pillarScore(p.id, state)])) as Record<PillarId, PillarScore>;
  let weighted = 0, weights = 0, measured = 0, total = 0;
  PILLARS.forEach((p) => { const ps = pillars[p.id]; measured += ps.measured; total += ps.total; if (ps.score !== null) { weighted += ps.score * p.weight; weights += p.weight; } });
  const byId = new Map(state.results.map((r) => [r.issueId, r]));
  const openIssues = state.issueTypes.filter((t) => byId.get(t.id)?.status === 'open');
  const open = openIssues.length;
  const critical = openIssues.filter((t) => (byId.get(t.id)?.severityOverride ?? t.severity) === 'critical').length;
  const coverage = total ? Math.round((measured / total) * 100) : 0;
  const score = weights === 0 || coverage < 50 ? null : Math.round(weighted / weights);
  const band = bandLabel(score, critical);
  return { score, pillars, coverage, provisional: coverage < 80, critical, open, measured, total, label: score === null && critical === 0 ? 'Not measured' : band.label, tone: band.tone, target: TARGET };
}
