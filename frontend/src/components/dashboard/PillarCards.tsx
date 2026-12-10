import { useNavigate } from 'react-router-dom';
import type { HistoryPoint, PillarScore } from '../../data/dashboard/dashboard.types';
import { pillarRoutes } from '../../data/pillarMeta';
import Badge from '../polaris/Badge';
import { DeltaChip } from './Panel';
import Sparkline from './Sparkline';
import { SCORE_TARGET, cardClass, statusBadgeTone, statusTone } from './scoreTone';

const RING_SIZE = 64;
const RING_STROKE = 7;
const RING_RADIUS = (RING_SIZE - RING_STROKE) / 2;

function ScoreRing({ score, color }: { score: number | null; color: string }) {
  return (
    <span className="relative flex-shrink-0" style={{ width: RING_SIZE, height: RING_SIZE }}>
      <svg width={RING_SIZE} height={RING_SIZE} viewBox={`0 0 ${RING_SIZE} ${RING_SIZE}`} aria-hidden="true">
        <circle
          cx={RING_SIZE / 2}
          cy={RING_SIZE / 2}
          r={RING_RADIUS}
          fill="none"
          strokeWidth={RING_STROKE}
          strokeDasharray={score === null ? '3 5' : undefined}
          style={{ stroke: score === null ? 'var(--c-surface-200)' : 'var(--c-surface-100)' }}
        />
        {score !== null && score > 0 && (
          <circle
            cx={RING_SIZE / 2}
            cy={RING_SIZE / 2}
            r={RING_RADIUS}
            fill="none"
            strokeWidth={RING_STROKE}
            strokeLinecap="round"
            pathLength={100}
            strokeDasharray={`${Math.min(100, score)} 100`}
            transform={`rotate(-90 ${RING_SIZE / 2} ${RING_SIZE / 2})`}
            style={{ stroke: color }}
          />
        )}
      </svg>
      <span className={`absolute inset-0 flex items-center justify-center text-[19px] font-semibold tracking-tight tabular-nums ${score === null ? 'text-surface-400' : 'text-surface-950'}`}>
        {score ?? '—'}
      </span>
    </span>
  );
}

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
            className={`${cardClass} flex min-w-0 cursor-pointer flex-col gap-2.5 p-3.5 text-left transition-colors hover:border-surface-300 hover:bg-surface-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500`}
            aria-label={
              score === null
                ? `Open ${pillar.label}, not analyzed yet`
                : `Open ${pillar.label}, score ${score} out of 100, ${pillar.statusLabel}, ${pillar.openIssues} open issues`
            }
          >
            <span className="flex w-full items-center justify-between gap-2">
              <span className="truncate text-[13px] font-semibold text-surface-950">{pillar.label}</span>
              <Badge tone={statusBadgeTone[pillar.status]}>{pillar.statusLabel}</Badge>
            </span>

            <span className="flex w-full items-center justify-between gap-2">
              <ScoreRing score={score} color={tone.hex} />
              <span className="flex min-w-0 flex-col items-end gap-1">
                {delta !== null && <DeltaChip delta={delta} text={`${Math.abs(delta)}`} />}
                {score !== null && (
                  <Sparkline values={series} color={tone.hex} label={`${pillar.label} score over the last ${series.length} audits`} />
                )}
              </span>
            </span>

            {/* An unmeasured pillar keeps an empty track: a zero-width bar would read as a measured zero. */}
            <span className="relative block h-1.5 w-full rounded-full bg-surface-100" aria-hidden="true">
              {score !== null && <span className={`block h-full rounded-full ${tone.bar}`} style={{ width: `${score}%` }} />}
              <span className="absolute -top-[3px] h-3 w-0.5 rounded-full bg-surface-900" style={{ left: `calc(${SCORE_TARGET}% - 1px)` }} />
            </span>

            <span className="flex w-full items-center justify-between gap-2 text-[11px] text-surface-500">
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
