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

const CX = 140;
const CY = 150;
const RADIUS = 112;
const STROKE = 26;

const BAND_HEX: Record<Exclude<ScoreStatus, 'not-measured'>, string> = {
  critical: '#d72c0d',
  'needs-work': '#ee8a0e',
  good: '#e2b300',
  excellent: '#1f8a5b',
};

/** A score's place on the half circle: 0 is 9 o'clock, 100 is 3 o'clock, over the top. */
function point(score: number, radius: number) {
  const radians = ((180 + score * 1.8) * Math.PI) / 180;
  return { x: CX + radius * Math.cos(radians), y: CY + radius * Math.sin(radians) };
}

function arc(from: number, to: number) {
  const start = point(from, RADIUS);
  const end = point(to, RADIUS);
  return `M ${start.x.toFixed(1)} ${start.y.toFixed(1)} A ${RADIUS} ${RADIUS} 0 0 1 ${end.x.toFixed(1)} ${end.y.toFixed(1)}`;
}

export default function ScoreGauge({
  score,
  status,
  measured,
  label = 'Store health score',
}: {
  score: number;
  status: ScoreStatus;
  measured: boolean;
  label?: string;
}) {
  const clamped = Math.max(0, Math.min(100, score));
  const gap = 0.7;
  const tip = point(clamped, RADIUS + STROKE / 2 - 3);
  const left = point(clamped - 3.6, RADIUS + STROKE / 2 + 13);
  const right = point(clamped + 3.6, RADIUS + STROKE / 2 + 13);
  const activeHex = status === 'not-measured' ? '#8a8a8a' : BAND_HEX[status];

  return (
    <div
      className="rv-gauge mx-auto w-full max-w-[280px]"
      role="img"
      aria-label={measured ? `${label} ${score} out of 100` : `${label} not measured yet`}
    >
      <svg viewBox="0 0 280 168" className="w-full" aria-hidden="true">
        {measured ? (
          BANDS.map((band) => (
            <path
              key={band.status}
              d={arc(band.from === 0 ? 0 : band.from + gap, band.to === 100 ? 100 : band.to - gap)}
              fill="none"
              strokeWidth={STROKE}
              stroke={BAND_HEX[band.status]}
              strokeOpacity={band.status === status ? 1 : 0.28}
            />
          ))
        ) : (
          <path d={arc(0, 100)} fill="none" strokeWidth={STROKE} stroke="#e6e6e6" />
        )}
        {measured && (
          <polygon
            points={`${tip.x.toFixed(1)},${tip.y.toFixed(1)} ${left.x.toFixed(1)},${left.y.toFixed(1)} ${right.x.toFixed(1)},${right.y.toFixed(1)}`}
            fill="#303030"
          />
        )}
        <text x={CX} y={CY - 8} textAnchor="middle" fontSize={measured ? '48' : '16'} fontWeight="800" fill={measured ? activeHex : '#8a8a8a'} style={{ fontVariantNumeric: 'tabular-nums' }}>
          {measured ? Math.round(clamped) : 'Not measured'}
        </text>
        <text x={CX - RADIUS} y={166} textAnchor="middle" fontSize="11" fill="#8a8a8a">0</text>
        <text x={CX + RADIUS} y={166} textAnchor="middle" fontSize="11" fill="#8a8a8a">100</text>
      </svg>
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
