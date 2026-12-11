import { useCallback, useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowRight, CheckCircle2, Gauge, LayoutGrid, ListChecks, OctagonAlert, TriangleAlert, type LucideIcon } from 'lucide-react';
import AppPage from '../polaris/AppPage';
import Badge from '../polaris/Badge';
import Button from '../polaris/Button';
import Panel from '../dashboard/Panel';
import ScoreGauge, { ScoreBandLegend } from '../dashboard/ScoreGauge';
import ScoreRing from '../dashboard/ScoreRing';
import StatTile from '../dashboard/StatTile';
import { plural } from '../dashboard/format';
import { SCORE_TARGET, cardClass, severityOrder, severityTone, statusBadgeTone, statusTone } from '../dashboard/scoreTone';
import SeverityBar from '../ui/SeverityBar';
import Tabs, { type TabItem } from '../ui/Tabs';
import { PillarDashboardEmpty, PillarDashboardError, PillarDashboardSkeleton, SeedDataNotice } from './PillarDashboardState';
import {
  fetchPillarDashboard,
  isNoAuditError,
  type PillarArea,
  type PillarDashboardData,
  type PillarIssue,
} from '../../data/pillars/pillarDashboard.repository';
import type { PillarKey, Severity } from '../../data/dashboard/dashboard.types';
import { useAuditCompletion, useAuditRun } from '../../data/useAuditRun';
import { pillarMeta, scoreToStatus } from '../../data/pillarMeta';
import { scrollChaining } from '../../lib/scrollChaining';

/**
 * ─── The pillar dashboard ────────────────────────────────────────────
 * ONE screen, rendered by all five pillars.
 *
 * /seo, /content, /speed, /cro and /ai-discovery were five separate 400-line files describing the
 * same page: the same header band, the same four KPIs, the same area grid, the same priority list.
 * They had drifted apart in every detail that was not load-bearing, because a change made on one page
 * had no way to reach the other four.
 *
 * A pillar now supplies only what genuinely differs: its key, its name and its icon.
 * Everything structural lives here, so the five pages cannot disagree again.
 *
 * It is drawn with the main Dashboard's pieces (components/dashboard): the score gauge and number
 * tiles, one card per area, and the titled panels, laid out by the width of the column.
 *
 * DATA IS UNCHANGED. This calls the same fetchPillarDashboard(pillar) each page already called,
 * renders only what the API returns, and keeps the three real states — a store with no audit gets
 * the empty state, never a fabricated score.
 */

export interface PillarDashboardProps {
  /** Which pillar to load. The only argument the data layer needs. */
  pillar: PillarKey;
  /** Display name, used in the title, the states and the score card. */
  title: string;
  /** Pillar mark, shown when there is no audit yet. */
  icon: LucideIcon;
  /** A page's own glyph for a number tile, by its label. The tint follows what the figure means. */
  kpiIcons?: Record<string, { icon: LucideIcon; accent?: string }>;
  /**
   * Panels a single pillar adds below the shared layout, for data that does not come from the
   * audit at all.
   *
   * AI Discovery uses it for live Google and GA4 reads. They are rendered in the EMPTY state as
   * well as the ready one, deliberately: AI referral traffic and Google index coverage do not
   * depend on an audit having run, and hiding them behind "no audit yet" would tell a merchant
   * there is nothing to see when there is.
   */
  extraPanels?: ReactNode;
}

type LoadState = 'loading' | 'ready' | 'empty' | 'error';
type IssueFilter = 'all' | Severity;

/** The line under the page title: what the page is for. */
const descriptions: Record<PillarKey, string> = {
  seo: 'How well search engines can read and index your store, and what to fix first.',
  content: 'How complete and original your product, collection and blog content is, and what to fix first.',
  speed: 'How fast your store loads, and what to fix first.',
  cro: 'How well your store turns visitors into buyers, and what to fix first.',
  'ai-discovery': 'Whether AI assistants and shopping agents can find and use your store, and what to fix first.',
};

const severityRowLabel: Record<Severity, string> = {
  critical: 'Critical issues',
  high: 'High priority',
  medium: 'Medium priority',
  low: 'Low priority',
};

/** The same words the main dashboard uses for the same score (data/pillarMeta.ts). */
const statusOf = (score: number | null) =>
  score === null ? ({ status: 'not-measured', statusLabel: 'Not measured' } as const) : scoreToStatus(score);

/** A severity's icon tile, as the Dashboard's issue rows draw it. Never colour alone: it is named. */
function SeverityMark({ severity }: { severity: Severity }) {
  const tone = severityTone[severity];
  const Icon = tone.icon;
  return (
    <span className={`flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-full ${tone.tile}`} role="img" aria-label={tone.label} title={tone.label}>
      <Icon size={14} aria-hidden="true" />
    </span>
  );
}

/** One issue row. Used by Priority issues and Quick wins, which differ only in the rank number. */
function IssueRow({ issue, rank, onReview }: { issue: PillarIssue; rank?: number; onReview: () => void }) {
  return (
    <li className="flex items-center gap-2.5 rounded-lg border border-surface-200 px-2.5 py-2">
      {rank !== undefined && (
        <span className="w-3 flex-shrink-0 text-center text-[11px] font-semibold tabular-nums text-surface-500">{rank}</span>
      )}
      <SeverityMark severity={issue.severity} />
      <div className="min-w-0 flex-1">
        <p className="text-[12.5px] font-semibold leading-snug text-surface-900">{issue.title}</p>
        <p className="mt-0.5 text-[11px] text-surface-500">
          {issue.affectedCount.toLocaleString()} {issue.affectedLabel} · {issue.subPillarLabel}
        </p>
      </div>
      <Button variant="secondary" onClick={onReview} className="flex-shrink-0">
        Review
      </Button>
    </li>
  );
}

/**
 * The score on the left, the figures behind it on the right. The three issue counts filter the list
 * further down and scroll to it; Areas measured scrolls to the area cards, which is what it counts.
 */
function PillarHero({
  title,
  data,
  measuredCount,
  kpiIcons,
  onShowIssues,
  onShowAreas,
}: {
  title: string;
  data: PillarDashboardData;
  measuredCount: number;
  kpiIcons: PillarDashboardProps['kpiIcons'];
  onShowIssues: (filter: IssueFilter) => void;
  onShowAreas: () => void;
}) {
  const score = data.overallScore;
  const { status, statusLabel } = statusOf(score);
  const glyph = (key: string, fallback: LucideIcon) => kpiIcons?.[key]?.icon ?? fallback;
  // A tile that is a button says where it leads to a screen reader; on screen the figure's name is enough.
  const see = (label: string) => (
    <>
      <span className="sr-only">See </span>
      {label}
    </>
  );

  return (
    <section className={`${cardClass} grid gap-4 p-4 @3xl:grid-cols-[5fr_7fr]`} aria-label={`${title} score`}>
      <div className="flex flex-col items-center gap-2 text-center @3xl:justify-center @3xl:border-r @3xl:border-surface-200/70 @3xl:pr-4">
        <div className="w-full">
          <ScoreGauge score={score ?? 0} status={status} measured={score !== null} label={`${title} score`} />
        </div>
        <h2 className="text-[14px] font-semibold text-surface-950">
          {title} health: <span className={statusTone[status].text}>{statusLabel}</span>
        </h2>
        <ScoreBandLegend />
        <p className="text-[11.5px] text-surface-500">
          Target {SCORE_TARGET} · {measuredCount} of {data.areas.length} areas measured
        </p>
      </div>

      <div className="flex min-w-0 flex-col justify-center gap-3">
        <div className="grid grid-cols-2 gap-2">
          <StatTile
            icon={glyph('Open Issues', ListChecks)}
            iconClass="bg-brand-50 text-brand-700"
            label={see('Open issues')}
            value={data.issues.length.toLocaleString()}
            caption="From the latest audit"
            onClick={() => onShowIssues('all')}
          />
          <StatTile
            icon={glyph('Critical Issues', OctagonAlert)}
            iconClass="bg-viz-critical/10 text-viz-critical-ink"
            label={see('Critical issues')}
            value={data.counts.critical.toLocaleString()}
            caption={data.counts.critical > 0 ? 'Fix these first' : 'None open'}
            onClick={() => onShowIssues('critical')}
          />
          <StatTile
            icon={glyph('High Priority', TriangleAlert)}
            iconClass="bg-viz-high/10 text-viz-high-ink"
            label={see('High priority')}
            value={data.counts.high.toLocaleString()}
            caption={data.counts.high > 0 ? 'Fix after critical' : 'None open'}
            onClick={() => onShowIssues('high')}
          />
          <StatTile
            icon={glyph('Areas Measured', LayoutGrid)}
            iconClass="bg-viz-low/10 text-viz-low-ink"
            label={see('Areas measured')}
            value={`${measuredCount}/${data.areas.length}`}
            caption="Areas with a score"
            onClick={onShowAreas}
          />
        </div>

        <SeverityBar counts={data.counts} />
      </div>
    </section>
  );
}

/** One area, drawn like the Dashboard's pillar cards. The card opens that area's page. */
function AreaCard({ area, onOpen }: { area: PillarArea; onOpen: () => void }) {
  const { score } = area;
  const { status, statusLabel } = statusOf(score);
  const tone = statusTone[status];
  const toTarget = score === null ? null : SCORE_TARGET - score;

  return (
    <button
      type="button"
      onClick={onOpen}
      className={`${cardClass} group flex min-w-0 cursor-pointer flex-col gap-2.5 p-3.5 text-left transition-colors hover:border-surface-300 hover:bg-surface-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500`}
    >
      <span className="flex w-full items-start justify-between gap-2">
        <span className="min-w-0 text-[13px] font-semibold leading-snug text-surface-950">{area.label}</span>
        <span className="flex-shrink-0">
          <Badge tone={statusBadgeTone[status]}>{statusLabel}</Badge>
        </span>
      </span>

      {/* Bottom-aligned, so the rings and bars of a row line up even when one name takes two lines. */}
      <span className="mt-auto flex w-full items-center justify-between gap-2">
        {score !== null && <span className="sr-only">Score</span>}
        <ScoreRing score={score} color={tone.hex} />
        <span className="min-w-0 text-right text-[11px] tabular-nums text-surface-500">
          {toTarget === null ? 'No audit data yet' : toTarget > 0 ? `${toTarget} to target` : 'On target'}
        </span>
      </span>

      {/* An unmeasured area keeps an empty track: a zero-width bar would read as a measured zero. */}
      <span className="relative block h-1.5 w-full rounded-full bg-surface-100" aria-hidden="true">
        {score !== null && <span className={`block h-full rounded-full ${tone.bar}`} style={{ width: `${score}%` }} />}
        <span className="absolute -top-[3px] h-3 w-0.5 rounded-full bg-surface-900" style={{ left: `calc(${SCORE_TARGET}% - 1px)` }} />
      </span>

      <span className="flex w-full items-center justify-between gap-2 text-[11px] text-surface-500">
        <span className="truncate tabular-nums">
          {area.analyzedCount === null ? 'Not analyzed' : `${area.analyzedCount.toLocaleString()} analyzed`}
        </span>
        <span className="flex flex-shrink-0 items-center gap-1 font-semibold tabular-nums text-surface-800">
          {area.issueCount === null ? '—' : `${area.issueCount.toLocaleString()} ${plural(area.issueCount, 'issue')}`}
          <ArrowRight size={11} className="text-surface-400 transition-transform group-hover:translate-x-0.5 group-hover:text-brand-700 motion-reduce:transition-none" aria-hidden="true" />
        </span>
      </span>
    </button>
  );
}

export default function PillarDashboard({ pillar, title, icon, kpiIcons, extraPanels }: PillarDashboardProps) {
  const navigate = useNavigate();
  const [data, setData] = useState<PillarDashboardData | null>(null);
  const [state, setState] = useState<LoadState>('loading');
  // The number tiles above double as filters for Priority issues below, and a way to jump straight to
  // the area cards — both already on this page, so a click leads somewhere real rather than nowhere.
  const [issueFilter, setIssueFilter] = useState<IssueFilter>('all');
  const issuesRef = useRef<HTMLDivElement>(null);
  const areasRef = useRef<HTMLDivElement>(null);
  const scrollTo = (ref: RefObject<HTMLDivElement | null>) => ref.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });

  const load = useCallback(async (isRefresh = false) => {
    // Only the first load blanks the page to a skeleton. Doing it after a refresh threw the
    // whole dashboard away and rebuilt it, which read as the page reloading rather than the
    // numbers updating.
    if (!isRefresh) setState('loading');
    try {
      setData(await fetchPillarDashboard(pillar));
      setState('ready');
    } catch (error) {
      // A store that has never been audited is a first-run state, not a failure — and it is the
      // reason this page must not render numbers of its own.
      setState(isNoAuditError(error) ? 'empty' : 'error');
    }
  }, [pillar]);

  // "Re-analyze" must re-ANALYSE the store, not just re-read the audit already stored. load()
  // refreshes this page's data once the new audit has actually finished.
  const auditRun = useAuditRun();
  const refresh = () => void auditRun.run();
  // Whichever page started an analysis, this one loads its results when it finishes.
  useAuditCompletion(() => load(true));

  useEffect(() => { load(); }, [load]);
  useEffect(() => { setIssueFilter('all'); }, [pillar]);

  const description = descriptions[pillar];

  // Every state sits in the same page frame, so the title keeps this pillar's name while the data
  // loads, is missing, or fails to load. The Re-analyze action joins it only once there is a dashboard
  // to refresh: before that, the empty state says how to run the first audit.
  if (state === 'loading') {
    return (
      <AppPage heading={title} description={description}>
        <PillarDashboardSkeleton title={title} areas={pillarMeta[pillar].subPillars.length} />
      </AppPage>
    );
  }
  // The extra panels survive both non-ready states: they read live APIs of their own, so an
  // unaudited — or failed — pillar says nothing about whether they have data. See extraPanels.
  if (state === 'empty') {
    return (
      <AppPage heading={title} description={description}>
        <PillarDashboardEmpty title={title} icon={icon} />
        {extraPanels}
      </AppPage>
    );
  }
  if (state === 'error' || !data) {
    return (
      <AppPage heading={title} description={description}>
        <PillarDashboardError title={title} onRetry={() => load()} />
        {extraPanels}
      </AppPage>
    );
  }

  const sortedIssues = [...data.issues].sort((a, b) => severityOrder.indexOf(a.severity) - severityOrder.indexOf(b.severity));
  const filteredIssues = issueFilter === 'all' ? sortedIssues : sortedIssues.filter((issue) => issue.severity === issueFilter);
  const quickWins = sortedIssues.slice(0, 4);
  const measuredAreas = data.areas.filter((area) => area.score !== null);
  const attentionAreas = measuredAreas.slice().sort((a, b) => (a.score as number) - (b.score as number)).slice(0, 4);

  // The same filter chips the main dashboard's issue list uses, on this pillar's own counts.
  const filterTabs: TabItem<IssueFilter>[] = [
    { id: 'all', label: 'All', count: data.issues.length },
    ...severityOrder.map((severity) => ({
      id: severity,
      label: severityTone[severity].label,
      count: data.counts[severity],
      dotClass: severityTone[severity].dot,
    })),
  ];

  // Six areas sit three to a row, so both rows are full; everything else four to a row.
  const areaColumns = data.areas.length % 4 !== 0 && data.areas.length % 3 === 0 ? '@3xl:grid-cols-3' : '@4xl:grid-cols-4';

  return (
    <AppPage
      heading={title}
      description={description}
      primaryAction={{
        label: auditRun.running ? `Analyzing… ${auditRun.progress}%` : 'Re-analyze',
        onClick: refresh,
        loading: auditRun.running,
        disabled: auditRun.running,
        accessibilityLabel: `Re-analyze this store and refresh ${title}`,
      }}
    >
      {/* The analysis running, finished or failed is shown by the banner above every page
          (components/audit/AnalysisBanner.tsx), with the way forward when it failed. */}
      {data.source === 'seed' && <SeedDataNotice />}

      <PillarHero
        title={title}
        data={data}
        measuredCount={measuredAreas.length}
        kpiIcons={kpiIcons}
        onShowIssues={(filter) => {
          setIssueFilter(filter);
          scrollTo(issuesRef);
        }}
        onShowAreas={() => scrollTo(areasRef)}
      />

      <div ref={areasRef} className="scroll-mt-3">
        <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="section-title">{title} areas</h2>
          <span className="meta-text tabular-nums">{data.areas.length} sub-pillars</span>
        </div>
        <div className={`grid grid-cols-1 gap-3 @md:grid-cols-2 ${areaColumns}`}>
          {data.areas.map((area) => (
            <AreaCard key={area.id} area={area} onOpen={() => navigate(area.route)} />
          ))}
        </div>
      </div>

      {/* One height for the pair. From @4xl the issue list is taken out of the row's sizing (absolute,
          filling its cell), as on the main dashboard, so its rows scroll inside the card instead of
          stretching the page; the minimum height keeps a screenful of them. */}
      <div className="grid grid-cols-1 gap-3 @4xl:grid-cols-3">
        <div ref={issuesRef} className="relative min-w-0 scroll-mt-3 @4xl:col-span-2 @4xl:min-h-[26rem]">
          <Panel
            title="Priority issues"
            subtitle={`${data.issues.length.toLocaleString()} open, worst first`}
            className="@4xl:absolute @4xl:inset-0"
          >
            <div className="flex flex-shrink-0 flex-wrap items-center gap-2 px-4 pt-2.5">
              <Tabs tabs={filterTabs} active={issueFilter} onChange={setIssueFilter} label="Filter issues by severity" />
            </div>
            <div
              ref={scrollChaining}
              className="max-h-[26rem] min-h-0 flex-1 overflow-y-auto px-4 py-3 [scrollbar-color:var(--c-surface-300)_transparent] [scrollbar-width:thin] focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-500 @4xl:max-h-none"
              role="region"
              // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- a scrollable region must be focusable so a keyboard can scroll it
              tabIndex={0}
              aria-label="Priority issues list"
            >
              {filteredIssues.length === 0 ? (
                <div className="flex flex-col items-center gap-2 py-8 text-center">
                  <span className="flex h-10 w-10 items-center justify-center rounded-full bg-viz-good/10 text-viz-good-ink">
                    <CheckCircle2 size={20} aria-hidden="true" />
                  </span>
                  <p className="text-[12.5px] font-semibold text-surface-900">
                    {sortedIssues.length === 0 ? 'No open issues' : `No ${issueFilter} issues`}
                  </p>
                </div>
              ) : (
                <ul className="space-y-2">
                  {filteredIssues.map((issue) => (
                    <IssueRow key={issue.id} issue={issue} onReview={() => navigate(issue.route)} />
                  ))}
                </ul>
              )}
            </div>
          </Panel>
        </div>

        <Panel title="Open issues by severity" subtitle="Counted from the latest audit.">
          <ul className="grid flex-1 auto-rows-fr gap-2 px-4 pb-4 pt-3">
            {severityOrder.map((severity) => {
              const Icon = severityTone[severity].icon;
              return (
                <li key={severity} className="flex items-center gap-2.5 rounded-lg border border-surface-200 px-2.5 py-2">
                  <span className={`flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-full ${severityTone[severity].tile}`} aria-hidden="true">
                    <Icon size={14} />
                  </span>
                  <span className="min-w-0 flex-1 text-[12px] font-medium text-surface-800">{severityRowLabel[severity]}</span>
                  <span className="text-[22px] font-semibold leading-none tracking-[-0.02em] tabular-nums text-surface-950">
                    {data.counts[severity].toLocaleString()}
                  </span>
                </li>
              );
            })}
          </ul>
        </Panel>
      </div>

      {/* "Quick wins" are the highest-severity real findings — there is no separate recommendation
          engine, so this ranks what the audit actually found rather than inventing a second list
          beside it. */}
      <div className="grid grid-cols-1 gap-3 @4xl:grid-cols-2">
        <Panel title="Quick wins" subtitle="The most severe open issues">
          <div className="px-4 pb-4 pt-3">
            {quickWins.length === 0 ? (
              <p className="py-4 text-center text-[12px] text-surface-500">No open issues</p>
            ) : (
              <ol className="space-y-2">
                {quickWins.map((issue, index) => (
                  <IssueRow key={issue.id} issue={issue} rank={index + 1} onReview={() => navigate(issue.route)} />
                ))}
              </ol>
            )}
          </div>
        </Panel>

        <Panel title="Needs attention" subtitle="The lowest-scoring areas">
          <div className="px-4 pb-4 pt-3">
            {attentionAreas.length === 0 ? (
              <p className="py-4 text-center text-[12px] text-surface-500">No area has been measured yet.</p>
            ) : (
              <ul className="space-y-2">
                {attentionAreas.map((area) => {
                  const { status, statusLabel } = statusOf(area.score);
                  return (
                    <li key={area.id} className="flex items-center gap-2.5 rounded-lg border border-surface-200 px-2.5 py-2">
                      <span className={`flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-full ${statusTone[status].badge}`} aria-hidden="true">
                        <Gauge size={14} />
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="text-[12.5px] font-semibold leading-snug text-surface-900">{area.label}</p>
                        <p className="mt-0.5 text-[11px] text-surface-500">
                          <span className={`font-semibold ${statusTone[status].text}`}>{statusLabel}</span> ·{' '}
                          <span className="tabular-nums">{area.score}/100</span>
                        </p>
                      </div>
                      <Button variant="secondary" onClick={() => navigate(area.route)} className="flex-shrink-0">
                        Review
                      </Button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </Panel>
      </div>

      {extraPanels}
    </AppPage>
  );
}
