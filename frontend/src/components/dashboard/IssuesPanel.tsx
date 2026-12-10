import { useEffect, useId, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { CheckCircle2, ChevronDown, ScanSearch } from 'lucide-react';
import type { AreaRow, PriorityIssue, Severity } from '../../data/dashboard/dashboard.types';
import { catalogKindOfMove, catalogLinkForMove } from '../../data/catalog.repository';
import { CATALOG_KINDS } from '../../data/catalogKinds';
import { scrollChaining } from '../../lib/scrollChaining';
import Button from '../polaris/Button';
import Tabs, { type TabItem } from '../ui/Tabs';
import Panel from './Panel';
import PillarTag from './PillarTag';
import { plural } from './format';
import { countBySeverity, severityOrder, severityTone } from './scoreTone';

/** `improve` is everything below critical; `good` is the areas with nothing open. */
export type IssueFilter = 'all' | 'critical' | 'improve' | 'good' | Exclude<Severity, 'critical'>;

/** A request from elsewhere on the page to show one view and scroll to it. `token` makes every
 * request distinct, even a repeat of the same one, so each click is acted on. */
export interface IssuesFocus {
  filter: IssueFilter;
  token: number;
}

const matches = (filter: IssueFilter, severity: Severity) =>
  filter === 'all' || (filter === 'improve' ? severity !== 'critical' : filter === severity);

/** Where an issue is dealt with, and what the button that goes there says. */
function destination(issue: PriorityIssue) {
  // A fix about products, collections or blog articles opens that list filtered to them
  // ("View 12 products"); any other fix opens the page where it is made.
  const kind = catalogKindOfMove(issue);
  const count = issue.affectedCount > 0 ? `${issue.affectedCount.toLocaleString()} ` : '';
  if (!kind) {
    return {
      to: issue.route,
      action: issue.actionLabel,
      count: issue.affectedCount > 0 ? `${count}${issue.affectedLabel}` : null,
    };
  }
  const nouns = issue.affectedCount === 1 ? CATALOG_KINDS[kind].noun : CATALOG_KINDS[kind].nouns;
  return {
    to: catalogLinkForMove(kind, issue),
    action: `View ${count}${nouns}`,
    count: issue.affectedCount > 0 ? `${count}${nouns}` : null,
  };
}

function IssueRow({
  issue,
  fixAvailable,
  expanded,
  onToggle,
}: {
  issue: PriorityIssue;
  fixAvailable: boolean;
  expanded: boolean;
  onToggle: () => void;
}) {
  const navigate = useNavigate();
  const detailId = useId();
  const tone = severityTone[issue.severity];
  const Icon = tone.icon;
  const { to, action, count } = destination(issue);

  return (
    <li className="rounded-lg border border-surface-200">
      <div className="flex items-center gap-2.5 px-2.5 py-2">
        <span className={`flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-full ${tone.tile}`} role="img" aria-label={tone.label} title={tone.label}>
          <Icon size={14} aria-hidden="true" />
        </span>

        <span className="hidden w-32 flex-shrink-0 text-[12px] font-semibold leading-snug text-surface-900 @xl/issues:block">
          {issue.areaLabel}
        </span>

        <div className="min-w-0 flex-1">
          {/* Where there is no room for the area's own column, its name sits above the title. */}
          <p className="text-[10.5px] font-semibold leading-snug text-surface-500 @xl/issues:hidden">{issue.areaLabel}</p>
          <p className="flex min-w-0 flex-wrap items-center gap-x-2">
            <button
              type="button"
              onClick={() => navigate(to)}
              className="min-w-0 cursor-pointer rounded text-left text-[12.5px] font-semibold text-surface-900 hover:text-brand-700 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
            >
              {issue.title}
            </button>
            {issue.reviewed && (
              <span className="rounded-md bg-surface-100 px-1.5 py-0.5 text-[10px] font-semibold text-surface-600">Reviewed</span>
            )}
          </p>
          <p className="mt-0.5 flex min-w-0 items-center gap-1.5 text-[11px] text-surface-500">
            <PillarTag pillar={issue.pillar} label={issue.pillarLabel} />
            <span className="truncate">{issue.description}</span>
          </p>
          {/* On a narrow card the two markers at the right move under the title. */}
          {(count || fixAvailable) && (
            <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[10.5px] font-semibold tabular-nums @md/issues:hidden">
              {count && <span className="text-surface-700 @sm/issues:hidden">{count}</span>}
              {fixAvailable && <span className="text-viz-low-ink">Fix available</span>}
            </p>
          )}
        </div>

        {fixAvailable && (
          <span className="hidden flex-shrink-0 rounded-md bg-viz-low/10 px-1.5 py-0.5 text-[10.5px] font-semibold text-viz-low-ink @md/issues:inline">
            Fix available
          </span>
        )}
        {count && (
          <button
            type="button"
            onClick={() => navigate(to)}
            aria-label={`${action}: ${issue.title}`}
            className="hidden flex-shrink-0 cursor-pointer rounded-md bg-surface-100 px-1.5 py-0.5 text-[10.5px] font-semibold tabular-nums text-surface-700 hover:bg-surface-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 @sm/issues:inline"
          >
            {count}
          </button>
        )}
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={expanded}
          aria-controls={detailId}
          aria-label={`${expanded ? 'Hide' : 'Show'} details for ${issue.title}`}
          className="flex h-7 w-7 flex-shrink-0 cursor-pointer items-center justify-center rounded-md text-surface-500 hover:bg-surface-100 hover:text-surface-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
        >
          <ChevronDown size={15} className={`transition-transform motion-reduce:transition-none ${expanded ? 'rotate-180' : ''}`} aria-hidden="true" />
        </button>
      </div>

      <div id={detailId} hidden={!expanded} className="border-t border-surface-200/70 px-3 py-2.5 text-[11.5px] leading-relaxed text-surface-600">
        <p>{issue.description}</p>
        {issue.recommendation && (
          <p className="mt-1.5"><span className="font-semibold text-surface-800">What to do: </span>{issue.recommendation}</p>
        )}
        {issue.evidence && (
          <p className="mt-1.5 flex items-start gap-1.5">
            <ScanSearch size={12} className="mt-0.5 flex-shrink-0 text-surface-400" aria-hidden="true" />
            <span className="min-w-0 break-words"><span className="font-semibold text-surface-800">Found: </span>{issue.evidence}</span>
          </p>
        )}
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <Button variant="secondary" onClick={() => navigate(to)} accessibilityLabel={`${action}: ${issue.title}`}>
            {action}
          </Button>
          {fixAvailable && <span className="font-semibold text-viz-low-ink">Rankvora AI can prepare this fix.</span>}
        </div>
      </div>
    </li>
  );
}

function GoodRow({ area }: { area: AreaRow }) {
  const navigate = useNavigate();
  return (
    <li className="flex items-center gap-2.5 rounded-lg border border-surface-200 px-2.5 py-2">
      <span className="flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-full bg-viz-good/10 text-viz-good-ink" aria-hidden="true">
        <CheckCircle2 size={14} />
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-[12.5px] font-semibold text-surface-900">{area.label}</p>
        <p className="mt-0.5 text-[11px] text-surface-500">
          {area.pillarLabel} · Score {area.score} · No open issues
        </p>
      </div>
      <Button variant="secondary" onClick={() => navigate(area.route)} accessibilityLabel={`Open ${area.label}`}>
        Open
      </Button>
    </li>
  );
}

/**
 * Every open issue, most severe first, with the views the page links to: critical, needs improvement,
 * and the areas that came out clean. A row opens to what the audit recommends and what it found.
 *
 * The card fills the height its grid row gives it and the LIST scrolls inside it.
 */
export default function IssuesPanel({
  issues,
  areas,
  pillarCount,
  fixAvailable,
  focusRequest,
}: {
  issues: PriorityIssue[];
  areas: AreaRow[];
  pillarCount: number;
  /** Whether Rankvora AI can write the fix for this issue. */
  fixAvailable: (issue: PriorityIssue) => boolean;
  focusRequest: IssuesFocus | null;
}) {
  const [filter, setFilter] = useState<IssueFilter>('all');
  const [expanded, setExpanded] = useState<string | null>(null);
  const sectionRef = useRef<HTMLElement>(null);

  // Something elsewhere on the page asked to see one view: pick it and scroll here, without fighting a
  // tab the merchant then clicks themselves (this only runs when the request changes).
  useEffect(() => {
    if (!focusRequest) return;
    setFilter(focusRequest.filter);
    sectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusRequest?.token]);

  const counts = countBySeverity(issues);
  const goodAreas = areas.filter((area) => area.score !== null && area.openIssues === 0);
  const visible = issues
    .filter((issue) => matches(filter, issue.severity))
    // A stable sort: within one severity the audit's own order (most items affected first) stays.
    .sort((a, b) => severityOrder.indexOf(a.severity) - severityOrder.indexOf(b.severity));

  const tabs: TabItem<IssueFilter>[] = [
    { id: 'all', label: 'All', count: issues.length },
    { id: 'critical', label: 'Critical issue', count: counts.critical, dotClass: severityTone.critical.dot },
    { id: 'improve', label: 'Need improvement', count: issues.length - counts.critical, dotClass: severityTone.high.dot },
    { id: 'good', label: 'Good result', count: goodAreas.length, dotClass: 'bg-viz-good' },
  ];
  const single = filter === 'high' || filter === 'medium' || filter === 'low' ? severityTone[filter].label : null;

  return (
    <Panel
      ref={sectionRef}
      title="Priority issues"
      subtitle={`${issues.length.toLocaleString()} open across ${pillarCount} ${plural(pillarCount, 'pillar')}, worst first`}
      className="h-full min-h-0 scroll-mt-3"
    >
      <div className="flex flex-shrink-0 flex-wrap items-center gap-2 px-4 pt-2.5">
        <Tabs tabs={tabs} active={filter} onChange={setFilter} label="Filter issues" />
        {single && (
          <p className="text-[11.5px] text-surface-600">
            Showing {single} only.{' '}
            <button type="button" onClick={() => setFilter('all')} className="cursor-pointer font-semibold text-brand-700 hover:underline">
              Clear
            </button>
          </p>
        )}
      </div>

      <div
        className="@container/issues max-h-[460px] min-h-0 flex-1 overflow-y-auto px-4 py-3 [scrollbar-color:var(--c-surface-300)_transparent] [scrollbar-width:thin] focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-500 @4xl:max-h-none"
        ref={scrollChaining}
        role="region"
        // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- a scrollable region must be focusable so a keyboard can scroll it
        tabIndex={0}
        aria-label="Priority issues list"
      >
        {filter === 'good' ? (
          goodAreas.length === 0 ? (
            <p className="py-8 text-center text-[12.5px] text-surface-500">No area is free of issues yet.</p>
          ) : (
            <ul className="space-y-2">
              {goodAreas.map((area) => <GoodRow key={area.key} area={area} />)}
            </ul>
          )
        ) : visible.length === 0 ? (
          <div className="flex flex-col items-center gap-2 py-8 text-center">
            <span className="flex h-10 w-10 items-center justify-center rounded-full bg-viz-good/10 text-viz-good-ink">
              <CheckCircle2 size={20} aria-hidden="true" />
            </span>
            <p className="text-[12.5px] font-semibold text-surface-900">
              {filter === 'all' ? 'No open issues' : 'No open issues in this view'}
            </p>
          </div>
        ) : (
          <ul className="space-y-2">
            {visible.map((issue) => (
              <IssueRow
                key={issue.id}
                issue={issue}
                fixAvailable={fixAvailable(issue)}
                expanded={expanded === issue.id}
                onToggle={() => setExpanded((current) => (current === issue.id ? null : issue.id))}
              />
            ))}
          </ul>
        )}
      </div>
    </Panel>
  );
}
