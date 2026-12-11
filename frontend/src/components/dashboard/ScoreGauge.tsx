import type { ScoreStatus } from '../../data/dashboard/dashboard.types';
import { statusTone } from './scoreTone';
import { SCORE_BANDS } from '../../data/pillarMeta';

/** The four score bands, as `scoreToStatus` draws them, from 0 on the left to 100 on the right. */
const BANDS: Array<{ status: Exclude<ScoreStatus, 'not-measured'>; label: string; from: number; to: number }> = [
  { status: 'critical', label: 'Critical', from: 0, to: SCORE_BANDS.needsWork },
  { status: 'needs-work', label: 'Needs Work', from: SCORE_BANDS.needsWork, to: SCORE_BANDS.good },
  { status: 'good', label: 'Good', from: SCORE_BANDS.good, to: SCORE_BANDS.excellent },
  { status: 'excellent', label: 'Excellent', from: SCORE_BANDS.excellent, to: 100 },
];

const CX = 110;
const CY = 112;
const RADIUS = 90;
const STROKE = 16;

/** A score's place on the half circle: 0 is 9 o'clock, 100 is 3 o'clock, over the top. */
function point(score: number, radius: number) {
  const radians = ((180 + score * 1.8) * Math.PI) / 180;
  return { x: CX + radius * Math.cos(radians), y: CY + radius * Math.sin(radians) };
}

function arc(from: number, to: number) {
  const start = point(from, RADIUS);
  const end = point(to, RADIUS);
  return `M ${start.x.toFixed(2)} ${start.y.toFixed(2)} A ${RADIUS} ${RADIUS} 0 0 1 ${end.x.toFixed(2)} ${end.y.toFixed(2)}`;
}

/**
 * The store health score on a half-circle of its four bands: the band it falls in is solid, the rest
 * are faint, and a pointer marks the score itself.
 *
 * An unmeasured store gets a dashed arc and the words "Not measured" — the stored placeholder zero is
 * never drawn, because a store we could not measure must not look like one that scored 0.
 */
export default function ScoreGauge({
  score,
  status,
  measured,
  label = 'Store health score',
}: {
  score: number;
  status: ScoreStatus;
  measured: boolean;
  /** What the score is of, for a screen reader. */
  label?: string;
}) {
  const clamped = Math.max(0, Math.min(100, score));
  const tone = statusTone[status];
  // 1.25 points of the 100 is about the 2px gap that keeps neighbouring bands apart.
  const gap = 0.6;
  const tip = point(clamped, RADIUS + STROKE / 2 + 1);
  const left = point(clamped - 2.6, RADIUS + STROKE / 2 + 11);
  const right = point(clamped + 2.6, RADIUS + STROKE / 2 + 11);

  return (
    <div
      className="relative mx-auto w-full max-w-[240px]"
      role="img"
      aria-label={measured ? `${label} ${score} out of 100` : `${label} not measured yet`}
    >
      <svg viewBox="0 0 220 126" className="w-full" aria-hidden="true">
        {measured ? (
          BANDS.map((band) => (
            <path
              key={band.status}
              d={arc(band.from === 0 ? 0 : band.from + gap, band.to === 100 ? 100 : band.to - gap)}
              fill="none"
              strokeWidth={STROKE}
              style={{ stroke: statusTone[band.status].hex, opacity: band.status === status ? 1 : 0.24 }}
            />
          ))
        ) : (
          <path d={arc(0, 100)} fill="none" strokeWidth={STROKE} strokeDasharray="4 6" className="stroke-surface-200" />
        )}
        {measured && (
          <path
            d={`M ${tip.x} ${tip.y} L ${left.x} ${left.y} L ${right.x} ${right.y} Z`}
            className="fill-surface-900 stroke-surface-900"
            strokeWidth={1.5}
            strokeLinejoin="round"
          />
        )}
        <text x={CX - RADIUS} y={124} textAnchor="middle" className="fill-surface-400 text-[9px]">0</text>
        <text x={CX + RADIUS} y={124} textAnchor="middle" className="fill-surface-400 text-[9px]">100</text>
      </svg>
      <div className="absolute inset-x-0 bottom-1 flex flex-col items-center">
        {measured ? (
          <span className="text-[44px] font-semibold leading-none tracking-[-0.04em] tabular-nums" style={{ color: tone.hex }}>{score}</span>
        ) : (
          <span className="pb-2 text-[13px] font-semibold text-surface-500">Not measured</span>
        )}
      </div>
    </div>
  );
}

/** The key to the gauge's colours. */
export function ScoreBandLegend() {
  return (
    <ul className="flex flex-wrap justify-center gap-x-2.5 gap-y-0.5 text-[10.5px] text-surface-600">
      {BANDS.map((band) => (
        <li key={band.status} className="inline-flex items-center gap-1">
          <span className={`h-1.5 w-1.5 rounded-full ${statusTone[band.status].bar}`} aria-hidden="true" />
          {band.label}
        </li>
      ))}
    </ul>
  );
}
