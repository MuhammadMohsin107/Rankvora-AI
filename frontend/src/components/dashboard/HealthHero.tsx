import { Link, useNavigate } from 'react-router-dom';
import { Boxes, CalendarClock, CircleCheck, Clock3, HeartPulse, OctagonAlert, TriangleAlert } from 'lucide-react';
import type { DashboardData } from '../../data/dashboard/dashboard.types';
import Button from '../polaris/Button';
import SeverityBar from '../ui/SeverityBar';
import { DeltaChip } from './Panel';
import ScoreGauge, { ScoreBandLegend } from './ScoreGauge';
import StatTile from './StatTile';
import { plural } from './format';
import { SCORE_TARGET, countBySeverity, statusTone } from './scoreTone';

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
    <s-section padding="base" accessibilityLabel="Store health">
      <div className="rv-grid rv-hero">
        <div className="rv-col rv-center" style={{ gap: 10 }}>
          <ScoreGauge score={overallScore.score} status={overallScore.status} measured={overallScore.measured} />
          <div className="rv-gauge-label">
            Store health: <span className={statusTone[overallScore.status].text}>{overallScore.statusLabel}</span>
          </div>
          <ScoreBandLegend />
          <p className="rv-muted" style={{ fontSize: 12, margin: 0 }}>
            Target {SCORE_TARGET} · {measuredAreas.length} of {areas.length} areas measured
          </p>
          {overallScore.measured && history.length >= 2 && (
            <DeltaChip delta={delta} text={`${Math.abs(delta)} ${plural(Math.abs(delta), 'pt')}`} since="vs. last audit" />
          )}
          <div className="rv-row" style={{ justifyContent: 'center', marginTop: 4 }}>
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

        <div className="rv-col min-w-0" style={{ gap: 14 }}>
          <div className="grid grid-cols-2 gap-3 @sm:grid-cols-3 @lg:grid-cols-4">
          <StatTile
            icon={Boxes}
            iconClass="bg-viz-low/10 text-viz-low-ink"
            label="Products scanned"
            value={productsScanned ? productsScanned.analyzed.toLocaleString() : '—'}
            caption={
              productsScanned?.available != null
                ? `of ${productsScanned.available.toLocaleString()} total`
                : undefined
            }
            onClick={() => navigate('/products')}
          />
          <StatTile
            icon={OctagonAlert}
            iconClass="bg-viz-critical/10 text-viz-critical-ink"
            label="Critical issues"
            value={counts.critical.toLocaleString()}
            caption={counts.critical > 0 ? 'Fix first' : 'None'}
            onClick={() => onShowIssues('critical')}
          />
          <StatTile
            icon={TriangleAlert}
            iconClass="bg-viz-high/10 text-viz-high-ink"
            label="Need improvement"
            value={improve.toLocaleString()}
            caption={`${counts.high} high · ${counts.medium} medium · ${counts.low} low`}
            onClick={() => onShowIssues('improve')}
          />
          <StatTile
            icon={CircleCheck}
            iconClass="bg-viz-good/10 text-viz-good-ink"
            label="Good results"
            value={goodAreas.toLocaleString()}
            caption={`of ${measuredAreas.length} measured areas`}
            onClick={() => onShowIssues('good')}
          />
          <StatTile
            icon={Clock3}
            iconClass="bg-brand-50 text-brand-700"
            label="Awaiting approval"
            value={approvals.total === undefined ? '…' : approvals.total === null ? '—' : approvals.total.toLocaleString()}
            caption={approvals.total === null ? 'Could not be read' : approvals.total ? 'Open queue' : 'None'}
            onClick={approvalRoute && approvals.total ? () => navigate(approvalRoute) : undefined}
          />
          <StatTile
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
                  ? `Next audit: ${schedule.nextScan}${schedule.timeZone ? ` (${schedule.timeZone})` : ''}`
                  : 'Auto-audits on'
                : 'Auto-audits off'}{' '}
              <Link to="/onboarding" className="ml-1 font-semibold text-brand-700 hover:underline">
                Edit
              </Link>
            </span>
          </p>
        )}
        </div>
      </div>
    </s-section>
  );
}
