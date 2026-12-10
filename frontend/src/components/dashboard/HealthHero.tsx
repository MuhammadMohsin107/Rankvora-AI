import type { ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Boxes, CalendarClock, CircleCheck, Clock3, HeartPulse, OctagonAlert, TriangleAlert, type LucideIcon } from 'lucide-react';
import type { DashboardData } from '../../data/dashboard/dashboard.types';
import Button from '../polaris/Button';
import SeverityBar from '../ui/SeverityBar';
import { DeltaChip } from './Panel';
import ScoreGauge, { ScoreBandLegend } from './ScoreGauge';
import { plural } from './format';
import { SCORE_TARGET, cardClass, countBySeverity, statusTone } from './scoreTone';

/** Drafts waiting for the merchant, once the dashboard's signals have answered. */
export interface Approvals {
  /** Null when they could not be read; undefined while they are still being read. */
  total: number | null | undefined;
  /** The page holding the most of them. */
  route: string | null;
}

export interface ScheduleLine {
  enabled: boolean;
  /** When the next scan is, already worded. Null when scans are off or the time is not known. */
  nextScan: string | null;
  timeZone: string | null;
}

interface Props {
  data: DashboardData;
  approvals: Approvals;
  schedule: ScheduleLine | null;
  running: boolean;
  progress: number;
  onReanalyze: () => void;
  /** Show these issues in the list further down. */
  onShowIssues: (filter: 'critical' | 'improve' | 'good') => void;
  onShowPillars: () => void;
}

function Tile({
  icon: Icon,
  iconClass,
  label,
  value,
  caption,
  onClick,
}: {
  icon: LucideIcon;
  iconClass: string;
  label: string;
  value: ReactNode;
  caption: ReactNode;
  onClick?: () => void;
}) {
  const body = (
    <>
      <span className="flex items-center gap-1.5">
        <span className={`flex h-5 w-5 flex-shrink-0 items-center justify-center rounded-md ${iconClass}`} aria-hidden="true">
          <Icon size={12} />
        </span>
        <span className="min-w-0 text-[11px] font-medium leading-tight text-surface-600">{label}</span>
      </span>
      <span className="mt-1.5 block text-[22px] font-semibold leading-none tracking-[-0.02em] text-surface-950 tabular-nums">{value}</span>
      <span className="mt-1 block text-[10.5px] leading-snug text-surface-500">{caption}</span>
    </>
  );
  const shell = 'flex min-w-0 flex-col rounded-lg border border-surface-200 bg-surface-0 px-2.5 py-2 text-left';
  if (!onClick) return <div className={shell}>{body}</div>;
  return (
    <button
      type="button"
      onClick={onClick}
      className={`${shell} cursor-pointer transition-colors hover:border-surface-300 hover:bg-surface-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500`}
    >
      {body}
    </button>
  );
}

/**
 * The hero: on the left the one number that matters and what to do about it, on the right the figures
 * behind it, the open issues by severity and when the store is next read.
 *
 * Every figure is the latest audit's own. A tile that is also a list elsewhere is a button to that list.
 */
export default function HealthHero({ data, approvals, schedule, running, progress, onReanalyze, onShowIssues, onShowPillars }: Props) {
  const navigate = useNavigate();
  const { overallScore, priorityIssues, areas, history, productsScanned, healthyItems, analyzedItems } = data;
  const counts = countBySeverity(priorityIssues);
  const improve = counts.high + counts.medium + counts.low;
  const measuredAreas = areas.filter((area) => area.score !== null);
  const goodAreas = measuredAreas.filter((area) => area.openIssues === 0).length;
  // The change is against the previous measured audit, which may be an hour or a month old. With one
  // audit on record there is nothing to compare, so no chip rather than a "no change" nobody measured.
  const delta = overallScore.trend === 'up' ? overallScore.trendValue : overallScore.trend === 'down' ? -overallScore.trendValue : 0;
  const approvalRoute = approvals.route;

  return (
    <section className={`${cardClass} grid gap-4 p-4 @3xl:grid-cols-[5fr_7fr]`} aria-label="Store health">
      <div className="flex flex-col items-center gap-2 text-center @3xl:justify-center @3xl:border-r @3xl:border-surface-200/70 @3xl:pr-4">
        <ScoreGauge score={overallScore.score} status={overallScore.status} measured={overallScore.measured} />
        <h2 className="text-[14px] font-semibold text-surface-950">
          Store health: <span className={statusTone[overallScore.status].text}>{overallScore.statusLabel}</span>
        </h2>
        <ScoreBandLegend />
        <p className="text-[11.5px] text-surface-500">
          Target {SCORE_TARGET} · {measuredAreas.length} of {areas.length} areas measured
        </p>
        {overallScore.measured && history.length >= 2 && (
          <DeltaChip delta={delta} text={`${Math.abs(delta)} ${plural(Math.abs(delta), 'pt')}`} since="since the previous audit" />
        )}
        <div className="mt-1 flex flex-wrap justify-center gap-2">
          <Button
            variant="primary"
            onClick={onReanalyze}
            loading={running}
            disabled={running}
            accessibilityLabel="Re-analyze this store and refresh the dashboard"
          >
            {running ? `Analyzing… ${progress}%` : 'Re-analyze'}
          </Button>
          {approvalRoute && !!approvals.total && (
            <Button variant="secondary" onClick={() => navigate(approvalRoute)}>
              {`Review approvals (${approvals.total.toLocaleString()})`}
            </Button>
          )}
        </div>
      </div>

      <div className="@container flex min-w-0 flex-col justify-center gap-3">
        <div className="grid grid-cols-2 gap-2 @sm:grid-cols-3 @lg:grid-cols-4">
          <Tile
            icon={Boxes}
            iconClass="bg-viz-low/10 text-viz-low-ink"
            label="Products scanned"
            value={productsScanned ? productsScanned.analyzed.toLocaleString() : '—'}
            caption={
              productsScanned?.available != null
                ? `of ${productsScanned.available.toLocaleString()} in your store`
                : 'in the latest audit'
            }
            onClick={() => navigate('/products')}
          />
          <Tile
            icon={OctagonAlert}
            iconClass="bg-viz-critical/10 text-viz-critical-ink"
            label="Critical issues"
            value={counts.critical.toLocaleString()}
            caption={counts.critical > 0 ? 'Fix these first' : 'None open'}
            onClick={() => onShowIssues('critical')}
          />
          <Tile
            icon={TriangleAlert}
            iconClass="bg-viz-high/10 text-viz-high-ink"
            label="Need improvement"
            value={improve.toLocaleString()}
            caption={`${counts.high} high · ${counts.medium} medium · ${counts.low} low`}
            onClick={() => onShowIssues('improve')}
          />
          <Tile
            icon={CircleCheck}
            iconClass="bg-viz-good/10 text-viz-good-ink"
            label="Good results"
            value={goodAreas.toLocaleString()}
            caption={`of ${measuredAreas.length} measured areas`}
            onClick={() => onShowIssues('good')}
          />
          <Tile
            icon={Clock3}
            iconClass="bg-brand-50 text-brand-700"
            label="Awaiting approval"
            value={approvals.total === undefined ? '…' : approvals.total === null ? '—' : approvals.total.toLocaleString()}
            caption={approvals.total === null ? 'Could not be read' : approvals.total ? 'Open the queue' : 'Nothing waiting'}
            onClick={approvalRoute && approvals.total ? () => navigate(approvalRoute) : undefined}
          />
          <Tile
            icon={HeartPulse}
            iconClass="bg-viz-excellent/10 text-viz-excellent-ink"
            label="Healthy items"
            value={healthyItems.toLocaleString()}
            caption={`of ${analyzedItems.toLocaleString()} analyzed`}
            onClick={onShowPillars}
          />
        </div>

        {/* A score computed from part of the catalogue says so beside the number. */}
        {overallScore.coverageNote && (
          <p className="flex items-start gap-1.5 rounded-lg bg-warning-50 px-2.5 py-1.5 text-[11.5px] text-surface-700">
            <TriangleAlert size={13} className="mt-0.5 flex-shrink-0 text-warning-700" aria-hidden="true" />
            <span><span className="font-semibold">Partial scan:</span> {overallScore.coverageNote}</span>
          </p>
        )}

        <SeverityBar counts={counts} />

        {schedule && (
          <p className="flex items-start gap-1.5 text-[11.5px] text-surface-600">
            <CalendarClock size={13} className="mt-0.5 flex-shrink-0 text-surface-400" aria-hidden="true" />
            <span>
              {schedule.enabled
                ? schedule.nextScan
                  ? `Next scheduled audit: ${schedule.nextScan}${schedule.timeZone ? ` (${schedule.timeZone})` : ''}`
                  : 'Scheduled audits are on'
                : 'Scheduled audits are off'}{' '}
              <Link to="/onboarding" className="ml-1 font-semibold text-brand-700 hover:underline">
                Change schedule
              </Link>
            </span>
          </p>
        )}
      </div>
    </section>
  );
}
