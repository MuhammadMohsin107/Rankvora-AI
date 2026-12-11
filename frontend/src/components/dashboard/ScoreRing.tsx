const STROKE = 7;

/**
 * A score as a ring. An unmeasured score is a dashed empty track and a dash, never a zero.
 * `color` is a CSS value, normally `statusTone[status].hex` from scoreTone.ts.
 */
export default function ScoreRing({ score, color, size = 64 }: { score: number | null; color: string; size?: number }) {
  const radius = (size - STROKE) / 2;
  return (
    <span className="relative flex-shrink-0" style={{ width: size, height: size }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          strokeWidth={STROKE}
          strokeDasharray={score === null ? '3 5' : undefined}
          style={{ stroke: score === null ? 'var(--c-surface-200)' : 'var(--c-surface-100)' }}
        />
        {score !== null && score > 0 && (
          <circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="none"
            strokeWidth={STROKE}
            strokeLinecap="round"
            pathLength={100}
            strokeDasharray={`${Math.min(100, score)} 100`}
            transform={`rotate(-90 ${size / 2} ${size / 2})`}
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
