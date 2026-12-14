import { useNavigate } from 'react-router-dom';
import type { HistoryPoint, PillarScore } from '../../data/dashboard/dashboard.types';
import { pillarRoutes } from '../../data/pillarMeta';
import Badge from '../polaris/Badge';
import { DeltaChip } from './Panel';
import ScoreRing from './ScoreRing';
import Sparkline from './Sparkline';
import { SCORE_TARGET, statusBadgeTone, statusTone } from './scoreTone';

/**
 * One card per pillar: where it stands, which way it is moving, how far it is from the target and how
 * many issues are open. The card opens that pillar's page.
 */
export default function PillarCards({ pillars, history }: { pillars: PillarScore[]; history: HistoryPoint[] }) {
  const navigate = useNavigate();

  return (
    <section aria-label="Pillar scores" className="grid grid-cols-1 gap-3 @md:grid-cols-2 @4xl:grid-cols-4">
      {pillars.map((pillar) => {
        const tone = statusTone[pillar.status];
        const { score } = pillar;
        const series = history
          .slice(-8)
          .map((point) => point.pillars[pillar.key])
          .filter((value): value is number => typeof value === 'number');
        const delta = score !== null && series.length >= 2 ? score - series[series.length - 2] : null;
        const toTarget = score === null ? null : SCORE_TARGET - score;

        return (
          <button
            key={pillar.key}
            type="button"
            onClick={() => navigate(pillarRoutes[pillar.key] ?? '/')}
            className="rv-tile-card cursor-pointer text-left"
            aria-label={
              score === null
                ? `Open ${pillar.label}, not analyzed yet`
                : `Open ${pillar.label}, score ${score} out of 100, ${pillar.statusLabel}, ${pillar.openIssues} open issues`
            }
          >
            <span className="rv-tile-h w-full">
              <b>{pillar.label}</b>
              <Badge tone={statusBadgeTone[pillar.status]}>{pillar.statusLabel}</Badge>
            </span>

            <span className="rv-tile-m w-full justify-between">
              <ScoreRing score={score} color={tone.hex} />
              <span className="flex min-w-0 flex-col items-end gap-1">
                {delta !== null && <DeltaChip delta={delta} text={`${Math.abs(delta)}`} />}
                {score !== null && (
                  <Sparkline values={series} color={tone.hex} label={`${pillar.label} score over the last ${series.length} audits`} />
                )}
              </span>
            </span>

            {/* An unmeasured pillar keeps an empty track: a zero-width bar would read as a measured zero. */}
            <span className="rv-bar block" aria-hidden="true">
              {score !== null && <i style={{ width: `${score}%`, background: tone.hex }} />}
              <b style={{ left: `${SCORE_TARGET}%` }} />
            </span>

            <span className="rv-tile-foot w-full">
              {toTarget === null ? (
                <span>Not analyzed yet</span>
              ) : (
                <>
                  <span className="tabular-nums">{toTarget > 0 ? `${toTarget} to target` : 'On target'}</span>
                  <span className="tabular-nums">{pillar.openIssues.toLocaleString()} open</span>
                </>
              )}
            </span>
          </button>
        );
      })}
    </section>
  );
}
