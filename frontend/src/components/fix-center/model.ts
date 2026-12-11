/**
 * ─── What the Fix Center shows, from the audit's findings ────────────
 *
 * Filtering, sorting and the words for a status. Pure functions over the rows the API sent, so what
 * the list shows and what its counts say come from one place.
 */
import type { FindingRow } from '../../data/api.types';
import type { FindingStatus } from '../../data/findings.repository';
import { pillarMeta, pillarOrder, subPillarLabel } from '../../data/pillarMeta';
import type { PillarKey } from '../../data/dashboard/dashboard.types';
import type { BadgeTone } from '../polaris/Badge';
import { severityOrder } from '../dashboard/scoreTone';

export const STATUSES: FindingStatus[] = ['open', 'reviewed', 'resolved', 'ignored'];

export const STATUS_LABEL: Record<FindingStatus, string> = { open: 'Open', reviewed: 'Reviewed', resolved: 'Resolved', ignored: 'Ignored' };

export const STATUS_TONE: Record<FindingStatus, BadgeTone> = { open: 'attention', reviewed: 'info', resolved: 'success', ignored: 'neutral' };

export type StatusFilter = 'all' | FindingStatus;
export type SeverityFilter = 'all' | FindingRow['severity'];
/** 'all', a pillar ('seo') or one of its areas ('seo/title-tags'). */
export type AreaFilter = string;

export const SORTS = ['priority', 'affected', 'area', 'title', 'changed'] as const;
export type SortKey = (typeof SORTS)[number];
export const SORT_LABEL: Record<SortKey, string> = {
  priority: 'Sort: priority',
  affected: 'Sort: most affected',
  area: 'Sort: area',
  title: 'Sort: title',
  changed: 'Sort: recently changed',
};

export interface Filters {
  status: StatusFilter;
  severity: SeverityFilter;
  area: AreaFilter;
  search: string;
  /** Also list notes that something could not be read. They are not issues found in the store. */
  showNotChecked: boolean;
}

export function parseStatus(value: string | null): StatusFilter {
  return STATUSES.includes(value as FindingStatus) ? (value as FindingStatus) : 'all';
}

export function parseSeverity(value: string | null): SeverityFilter {
  return severityOrder.includes(value as FindingRow['severity']) ? (value as FindingRow['severity']) : 'all';
}

export function areaLabel(finding: Pick<FindingRow, 'pillar' | 'subPillar'>): string {
  const pillar = finding.pillar as PillarKey;
  return `${pillarMeta[pillar]?.label ?? finding.pillar} · ${subPillarLabel(pillar, finding.subPillar)}`;
}

/** The areas worth offering: every visible pillar that has a finding, then its areas that do. */
export function areaOptions(rows: FindingRow[]): { values: AreaFilter[]; label: (value: AreaFilter) => string } {
  const labels = new Map<AreaFilter, string>([['all', 'All areas']]);
  for (const pillar of pillarOrder) {
    const own = rows.filter((row) => row.pillar === pillar);
    if (own.length === 0) continue;
    labels.set(pillar, `${pillarMeta[pillar].label}: all areas`);
    const areas = [...new Set(own.map((row) => row.subPillar))].sort((a, b) => subPillarLabel(pillar, a).localeCompare(subPillarLabel(pillar, b)));
    for (const area of areas) labels.set(`${pillar}/${area}`, `${pillarMeta[pillar].label} · ${subPillarLabel(pillar, area)}`);
  }
  return { values: [...labels.keys()], label: (value) => labels.get(value) ?? value };
}

/** Everything but the status, so each status tab can count what choosing it would show. */
export function matchesAllButStatus(finding: FindingRow, filters: Filters): boolean {
  if (!filters.showNotChecked && finding.details?.notChecked === true) return false;
  if (filters.severity !== 'all' && finding.severity !== filters.severity) return false;
  if (filters.area !== 'all' && finding.pillar !== filters.area && `${finding.pillar}/${finding.subPillar}` !== filters.area) return false;
  const needle = filters.search.trim().toLowerCase();
  if (!needle) return true;
  return [finding.title, areaLabel(finding), finding.problem, finding.recommendation].some((text) => text?.toLowerCase().includes(needle));
}

const isOutstanding = (finding: FindingRow) => finding.status === 'open' || finding.status === 'reviewed';
const rank = (finding: FindingRow) => severityOrder.indexOf(finding.severity);

/**
 * The rows in the chosen order. Ties keep the order the API sent, which is severity, then the
 * merchant's own pillar priority, then how many items are affected.
 */
export function sortFindings(rows: FindingRow[], sort: SortKey): FindingRow[] {
  const compare: Record<SortKey, (a: FindingRow, b: FindingRow) => number> = {
    // What still needs doing comes before what has been dealt with.
    priority: (a, b) => Number(isOutstanding(b)) - Number(isOutstanding(a)) || rank(a) - rank(b),
    affected: (a, b) => b.affectedCount - a.affectedCount || rank(a) - rank(b),
    area: (a, b) => areaLabel(a).localeCompare(areaLabel(b)) || rank(a) - rank(b),
    title: (a, b) => a.title.localeCompare(b.title),
    changed: (a, b) => (b.statusChangedAt ?? '').localeCompare(a.statusChangedAt ?? '') || rank(a) - rank(b),
  };
  return [...rows].sort(compare[sort]);
}

/** "3 of 20 pages", or "3 pages" when the check did not record what it counted out of. */
export function affectedText(finding: FindingRow): string {
  const population = finding.details?.population;
  const count = finding.affectedCount.toLocaleString();
  return typeof population === 'number' && population > 0
    ? `${count} of ${population.toLocaleString()} ${finding.affectedLabel}`
    : `${count} ${finding.affectedLabel}`;
}

/** The changes that make sense for an issue in this status, in the order their buttons are drawn. */
export function actionsFor(status: FindingStatus): FindingStatus[] {
  switch (status) {
    case 'open':
      return ['reviewed', 'resolved', 'ignored'];
    case 'reviewed':
      return ['resolved', 'ignored', 'open'];
    case 'resolved':
      return ['open', 'ignored'];
    case 'ignored':
      return ['open'];
  }
}

export const ACTION_LABEL: Record<FindingStatus, string> = { reviewed: 'Mark reviewed', resolved: 'Resolve', ignored: 'Ignore', open: 'Reopen' };

/** What a change means for the next analysis, said before it is made. */
export const STATUS_CONSEQUENCE: Record<FindingStatus, string> = {
  reviewed: 'Reviewed issues stay on your list and stay marked as reviewed after the next analysis.',
  ignored: 'Ignored issues stay ignored after the next analysis, until you reopen them.',
  resolved: 'The next analysis checks resolved issues again. Any it still finds comes back as open.',
  open: 'Reopened issues count as outstanding again.',
};
