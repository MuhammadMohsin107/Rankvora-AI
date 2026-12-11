import { useEffect, useMemo, useRef, useState } from 'react';
import { scrollChaining } from '../../lib/scrollChaining';
import { ArrowRight, CheckCircle2 } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import type { PriorityIssue, Severity } from '../../data/dashboard/dashboard.types';
import Panel from './Panel';
import PillarTag from './PillarTag';
import Tabs, { type TabItem } from '../ui/Tabs';
import { catalogKindOfMove, catalogLinkForMove } from '../../data/catalog.repository';
import { CATALOG_KINDS } from '../../data/catalogKinds';
import { countBySeverity, severityOrder, severityTone } from './scoreTone';

interface Props {
  issues: PriorityIssue[];
  /** The card's heading. */
  heading?: string;
  /**
   * 'fill' (the dashboard): the list scrolls inside whatever height the grid row gives the card.
   * 'panel' (a side panel, which is itself the height of the window): no cap of its own.
   */
  height?: 'fill' | 'panel';
  /** Set by a figure elsewhere on the page — see IssuesFocusRequest. Omitted, the card only
   * responds to its own chips, as before. */
  focusRequest?: IssuesFocusRequest | null;
}

export type Filter = 'all' | Severity;

/** A request from outside this card to show one severity and scroll it into view. `token` makes
 * every request distinct, even a repeat of the same severity, so each click is acted on. */
export interface IssuesFocusRequest {
  filter: Filter;
  token: number;
}

/**
 * Open issues across every pillar, most severe first, with a severity filter so the list can be
 * narrowed without leaving the dashboard.
 *
 * The card fills whatever height its grid row gives it and the LIST scrolls inside it. On a wide
 * screen the row is sized by Recommended actions beside it (see Dashboard.tsx), so the two cards
 * always end on the same line — ten issue rows used to run twice the height of four actions and
 * leave a block of empty card on the right. Below that breakpoint the cards stack, and the list is
 * capped instead so it cannot push the rest of the page out of reach.
 */
export default function PriorityIssues({ issues, heading = 'Priority issues', height = 'fill', focusRequest }: Props) {
  const navigate = useNavigate();
  const [filter, setFilter] = useState<Filter>('all');
  const sectionRef = useRef<HTMLElement>(null);

  // A KPI card elsewhere on the page asked to see one severity: pick it and scroll here, without
  // fighting a chip the merchant then clicks themselves (this only runs when the request changes).
  useEffect(() => {
    if (!focusRequest) return;
    setFilter(focusRequest.filter);
    sectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusRequest?.token]);

  const counts = useMemo(() => countBySeverity(issues), [issues]);

  const visible = useMemo(() => {
    const sorted = [...issues].sort((a, b) => severityOrder.indexOf(a.severity) - severityOrder.indexOf(b.severity));
    return filter === 'all' ? sorted : sorted.filter((issue) => issue.severity === filter);
  }, [issues, filter]);

  const chips: TabItem<Filter>[] = [
    { id: 'all', label: 'All', count: issues.length },
    ...severityOrder.map((s) => ({ id: s as Filter, label: severityTone[s].label, count: counts[s], dotClass: severityTone[s].dot })),
  ];

  return (
    <Panel ref={sectionRef} title={heading} subtitle={`${issues.length} open`} className="h-full min-h-0 scroll-mt-3 overflow-hidden">
      <div className="flex-shrink-0 px-4 pt-2.5">
        <Tabs tabs={chips} active={filter} onChange={setFilter} label="Filter issues by severity" />
      </div>

      {/* The scrolling region. `min-h-0` is what lets a flex child shrink below its content and
          scroll, instead of stretching the card. */}
      <div
        className={`${height === 'panel' ? '' : 'max-h-[420px] xl:max-h-none'} @container/moves min-h-0 flex-1 overflow-y-auto px-4 py-3 [scrollbar-color:var(--c-surface-300)_transparent] [scrollbar-width:thin] focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-500`}
        ref={scrollChaining}
        role="region"
        // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- a scrollable region must be focusable so a keyboard can scroll it
        tabIndex={0}
        aria-label="Priority issues list"
      >
        {visible.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 py-8 text-center">
            <span className="flex h-10 w-10 items-center justify-center rounded-full bg-viz-good/10 text-viz-good-ink">
              <CheckCircle2 size={20} aria-hidden="true" />
            </span>
            <p className="text-[12.5px] font-semibold text-surface-900">
              {filter === 'all' ? 'No open issues' : `No ${severityTone[filter].label.toLowerCase()} issues`}
            </p>
          </div>
        ) : (
          <ul className="space-y-2">
            {visible.map((issue) => {
              const tone = severityTone[issue.severity];
              const Icon = tone.icon;
              // A fix about products, collections or blog articles opens that list filtered to them
              // ("View 12 products"); any other fix opens the page where it is made.
              const moveKind = catalogKindOfMove(issue);
              const kindNouns = moveKind ? CATALOG_KINDS[moveKind] : null;
              return (
                <li key={issue.id} className="flex flex-col gap-1.5 rounded-lg border border-surface-200 px-2.5 py-2 @md/moves:flex-row @md/moves:items-center @md/moves:gap-2.5">
                  <div className="flex min-w-0 flex-1 items-center gap-2.5">
                    <span className={`flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-full ${tone.tile}`} role="img" aria-label={tone.label} title={tone.label}>
                      <Icon size={14} aria-hidden="true" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="flex min-w-0 flex-wrap items-center gap-x-2">
                        <span className="text-[12.5px] font-semibold leading-snug text-surface-900">{issue.title}</span>
                        {issue.reviewed && (
                          <span className="flex-shrink-0 rounded-md bg-surface-100 px-1.5 py-0.5 text-[10px] font-semibold text-surface-600">
                            Reviewed
                          </span>
                        )}
                      </p>
                      <p className="mt-0.5 flex min-w-0 items-center gap-1.5 text-[11px] text-surface-500">
                        <PillarTag pillar={issue.pillar} label={issue.pillarLabel} />
                        <span className="truncate">{issue.description}</span>
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => navigate(moveKind ? catalogLinkForMove(moveKind, issue) : issue.route)}
                    className="ml-[38px] inline-flex flex-shrink-0 cursor-pointer items-center gap-1 self-start rounded-md text-[11px] font-semibold text-brand-700 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 @md/moves:ml-0 @md/moves:self-center"
                    aria-label={kindNouns ? `View the ${kindNouns.nouns} for: ${issue.title}` : `${issue.actionLabel}: ${issue.title}`}
                  >
                    {kindNouns ? `View ${issue.affectedCount > 0 ? `${issue.affectedCount.toLocaleString()} ` : ''}${issue.affectedCount === 1 ? kindNouns.noun : kindNouns.nouns}` : issue.actionLabel}
                    <ArrowRight size={12} aria-hidden="true" />
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </Panel>
  );
}
