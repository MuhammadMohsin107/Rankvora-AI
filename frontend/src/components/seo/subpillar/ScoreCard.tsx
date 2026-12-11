import { CircleCheck, FileSearch, OctagonAlert, TriangleAlert, type LucideIcon } from 'lucide-react';
import type { SubPillarTotals } from '../../../data/seo/subpillar.model';
import { scoreToStatus } from '../../../data/pillarMeta';
import Badge from '../../polaris/Badge';
import ScoreGauge, { ScoreBandLegend } from '../../dashboard/ScoreGauge';
import StatTile from '../../dashboard/StatTile';
import { statusBadgeTone, statusTone } from '../../dashboard/scoreTone';
import { card } from './tone';

interface Props {
  totals: SubPillarTotals;
  summary: string;
  healthChip: string;
}

/** Hero, laid out as the Dashboard's: the score and its verdict, then the four figures behind it. */
export default function ScoreCard({ totals, summary, healthChip }: Props) {
  const { status, statusLabel } = scoreToStatus(totals.score);

  const metrics: { label: string; value: number; icon: LucideIcon; tint: string }[] = [
    { label: totals.analyzedLabel, value: totals.analyzed, icon: FileSearch, tint: 'bg-viz-low/10 text-viz-low-ink' },
    { label: totals.healthyLabel, value: totals.healthy, icon: CircleCheck, tint: 'bg-viz-good/10 text-viz-good-ink' },
    { label: totals.issuesLabel, value: totals.issues, icon: TriangleAlert, tint: 'bg-viz-high/10 text-viz-high-ink' },
    { label: totals.criticalLabel, value: totals.critical, icon: OctagonAlert, tint: 'bg-viz-critical/10 text-viz-critical-ink' },
  ];

  return (
    <section className={`${card} @container h-full`} aria-labelledby="sp-score-title">
      <div className="grid h-full content-center gap-4 p-4 @lg:grid-cols-[minmax(262px,5fr)_7fr]">
        <div className="flex flex-col items-center gap-2 text-center @lg:justify-center @lg:border-r @lg:border-surface-200/70 @lg:pr-4">
          <div className="w-full max-w-[200px]">
            <ScoreGauge score={totals.score} status={status} measured label="Score" />
          </div>
          <h2 id="sp-score-title" className="text-[14px] font-semibold text-surface-950">
            Health: <span className={statusTone[status].text}>{statusLabel}</span>
          </h2>
          <ScoreBandLegend />
          {/* The chip's words come from the check; its colour follows the score beside it, so it
              cannot read as good news under a failing number. */}
          {healthChip && <Badge tone={statusBadgeTone[status]}>{healthChip}</Badge>}
        </div>

        <div className="flex min-w-0 flex-col justify-center gap-3">
          <div className="grid grid-cols-2 gap-2">
            {metrics.map((metric) => (
              <StatTile
                key={metric.label}
                icon={metric.icon}
                iconClass={metric.tint}
                label={metric.label}
                value={metric.value.toLocaleString()}
              />
            ))}
          </div>
          {summary && <p className="text-[12px] leading-relaxed text-surface-600">{summary}</p>}
          {/* Only when the check reported something for it. An empty label drew a bordered box
              with nothing inside. */}
          {(totals.contextLabel || totals.contextValue) && (
            <p className="inline-flex items-center gap-1.5 self-start rounded-md bg-surface-100 px-1.5 py-0.5 text-[10.5px] text-surface-600">
              {totals.contextLabel}
              <span className="font-semibold tabular-nums text-surface-900">{totals.contextValue}</span>
            </p>
          )}
        </div>
      </div>
    </section>
  );
}
