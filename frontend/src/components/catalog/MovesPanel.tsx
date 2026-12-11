import { useEffect, useMemo, useRef, useState } from 'react';
import { scrollChaining } from '../../lib/scrollChaining';
import { useNavigate } from 'react-router-dom';
import { AlertCircle, ArrowRight, ArrowUpRight, CheckCircle2 } from 'lucide-react';
import type { OverallScore, PriorityIssue, Severity } from '../../data/dashboard/dashboard.types';
import { catalogKindOfMove } from '../../data/catalog.repository';
import { CATALOG_KINDS, type CatalogKind } from '../../data/catalogKinds';
import Panel from '../dashboard/Panel';
import { SCORE_TARGET, countBySeverity, severityOrder, severityTone, statusTone } from '../dashboard/scoreTone';
import Button from '../../components/polaris/Button';
import Tabs, { type TabItem } from '../ui/Tabs';

interface Props {
  /** The list this panel sits beside: a move about this kind filters that list; any other opens its page. */
  kind: CatalogKind;
  state: 'loading' | 'ready' | 'error';
  issues: PriorityIssue[];
  score: OverallScore | null;
  /** The move the list is filtered to, if any. */
  active: { route: string; title: string } | null;
  onSelect: (move: PriorityIssue) => void;
  onRetry: () => void;
}

type Filter = 'all' | Severity;

/** "All 12 products" · "11 of 12 products" · "39 pages" — what the finding counted, as it counted it. */
function countLine(issue: PriorityIssue): string | null {
  if (issue.affectedCount <= 0) return null;
  const label = issue.affectedLabel || 'items';
  if (issue.population && issue.population > 0) {
    return issue.affectedCount >= issue.population
      ? `All ${issue.population.toLocaleString()} ${label}`
      : `${issue.affectedCount.toLocaleString()} of ${issue.population.toLocaleString()} ${label}`;
  }
  return `${issue.affectedCount.toLocaleString()} ${label}`;
}

/**
 * Winning moves beside a catalog list (products, collections or blog articles), as a store-health
 * app keeps them: how many moves there are, the score they work towards, a severity filter, and the
 * moves themselves. A card of the dashboard's kind that fills the height it is given; the list of
 * moves scrolls inside it.
 *
 * A move about this list's kind filters the list beside it to the items it names; any other move
 * opens the page where it is fixed. No "+N pts" — no finding stores a number of overall points.
 */
export default function MovesPanel({ kind, state, issues, score, active, onSelect, onRetry }: Props) {
  const nouns = CATALOG_KINDS[kind].nouns;
  const navigate = useNavigate();
  const [filter, setFilter] = useState<Filter>('all');
  const activeRef = useRef<HTMLButtonElement | null>(null);

  // Once per chosen move (and once the moves have loaded), not on every render — typing in the
  // search must not pull the panel back.
  useEffect(() => {
    activeRef.current?.scrollIntoView({ block: 'nearest' });
  }, [active?.route, active?.title, state]);

  const counts = useMemo(() => countBySeverity(issues), [issues]);
  const visible = useMemo(() => {
    const sorted = [...issues].sort((a, b) => severityOrder.indexOf(a.severity) - severityOrder.indexOf(b.severity));
    return filter === 'all' ? sorted : sorted.filter((issue) => issue.severity === filter);
  }, [issues, filter]);

  const tone = score ? statusTone[score.status] : null;
  // "All" carries no count of its own; each severity that has moves does.
  const chips: TabItem<Filter>[] = [
    { id: 'all', label: 'All' },
    ...severityOrder.filter((severity) => counts[severity] > 0).map((severity) => ({ id: severity as Filter, label: severityTone[severity].label, count: counts[severity] })),
  ];

  return (
    <Panel
      title="Winning moves"
      subtitle={state === 'ready' ? `${issues.length.toLocaleString()} ${issues.length === 1 ? 'move' : 'moves'}` : undefined}
      className="h-full min-h-0 overflow-hidden"
    >
      {state === 'loading' ? (
        <div className="space-y-2 px-4 pb-4 pt-3" aria-busy="true" aria-label="Loading winning moves">
          <div className="skeleton h-4 w-32" />
          <div className="skeleton h-2 w-full rounded-full" />
          {Array.from({ length: 5 }).map((_, i) => <div key={i} className="skeleton h-16 w-full rounded-lg" />)}
        </div>
      ) : state === 'error' ? (
        <div className="flex flex-col items-center gap-2 px-4 py-10 text-center">
          <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-viz-critical/10 text-viz-critical-ink"><AlertCircle size={16} aria-hidden="true" /></span>
          <p className="text-[12.5px] font-semibold text-surface-900">Winning moves could not be loaded</p>
          <Button variant="primary" onClick={onRetry}>Retry</Button>
        </div>
      ) : (
        <>
          {score && tone && (
            <div className="flex-shrink-0 px-4 pt-3">
              <p className="flex items-baseline justify-between text-[12px] text-surface-600">
                <span>Store health score</span>
                <span className="font-semibold tabular-nums text-surface-950">{score.measured ? `${score.score}/100` : 'Not measured'}</span>
              </p>
              <div className="relative mt-1.5 h-1.5 w-full rounded-full bg-surface-100" aria-hidden="true">
                {score.measured && <div className={`h-full rounded-full ${tone.bar}`} style={{ width: `${Math.max(0, Math.min(100, score.score))}%` }} />}
                <span className="absolute -top-[3px] h-3 w-0.5 rounded-full bg-surface-900" style={{ left: `calc(${SCORE_TARGET}% - 1px)` }} />
              </div>
              {score.measured && (
                <p className="mt-1.5 text-[10.5px] tabular-nums text-surface-500">
                  {score.score >= SCORE_TARGET ? 'On target' : `${SCORE_TARGET - score.score} pts to target ${SCORE_TARGET}`}
                </p>
              )}
            </div>
          )}

          <div className="flex-shrink-0 px-4 pt-2.5">
            <Tabs tabs={chips} active={filter} onChange={setFilter} label="Filter moves by severity" />
          </div>

          <div ref={scrollChaining} className="min-h-0 flex-1 overflow-y-auto px-4 py-3 [scrollbar-color:var(--c-surface-300)_transparent] [scrollbar-width:thin]">
            {visible.length === 0 ? (
              <div className="flex flex-col items-center gap-2 py-8 text-center">
                <span className="flex h-10 w-10 items-center justify-center rounded-full bg-viz-good/10 text-viz-good-ink">
                  <CheckCircle2 size={20} aria-hidden="true" />
                </span>
                <p className="text-[12.5px] font-semibold text-surface-900">No open moves</p>
              </div>
            ) : (
              <ul className="space-y-2">
                {visible.map((issue) => {
                  const listMove = catalogKindOfMove(issue) === kind;
                  const selected = Boolean(active && active.route === issue.route && active.title === issue.title);
                  const sev = severityTone[issue.severity];
                  const Icon = sev.icon;
                  const line = countLine(issue);
                  return (
                    <li key={issue.id}>
                      <button
                        type="button"
                        // The move the list was opened for ("View 12 products" on the dashboard) is
                        // scrolled into view, so the panel shows which one is applied.
                        ref={selected ? activeRef : undefined}
                        onClick={() => (listMove ? onSelect(issue) : navigate(issue.route))}
                        aria-pressed={listMove ? selected : undefined}
                        className={`flex w-full cursor-pointer items-start gap-2.5 rounded-lg border px-2.5 py-2 text-left transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 ${
                          selected ? 'border-brand-500 bg-brand-50/60 ring-1 ring-brand-500' : 'border-surface-200 hover:border-surface-300 hover:bg-surface-50'
                        }`}
                      >
                        <span className={`flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-full ${sev.tile}`} aria-hidden="true">
                          <Icon size={14} />
                        </span>
                        <span className="block min-w-0 flex-1">
                          <span className="block text-[12.5px] font-semibold leading-snug text-surface-900">{issue.title}</span>
                          <span className="mt-1 flex flex-wrap items-center gap-1.5">
                            <span className={`inline-flex flex-shrink-0 items-center rounded-md px-1.5 text-[10px] font-semibold ${sev.chip}`}>{sev.label}</span>
                            {line && <span className="text-[11px] tabular-nums text-surface-600">{line}</span>}
                          </span>
                          {issue.description && (
                            <span className="mt-1 line-clamp-2 block text-[11px] leading-[1.45] text-surface-500">{issue.description}</span>
                          )}
                          <span className="mt-1 inline-flex items-center gap-0.5 text-[11px] font-semibold text-brand-700">
                            {listMove ? (selected ? `Showing these ${nouns}` : `Show these ${nouns}`) : `Open ${issue.areaLabel ?? issue.pillarLabel}`}
                            {listMove ? <ArrowRight size={11} aria-hidden="true" /> : <ArrowUpRight size={11} aria-hidden="true" />}
                          </span>
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </>
      )}
    </Panel>
  );
}
