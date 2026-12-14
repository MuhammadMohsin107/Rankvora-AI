const STROKE = 9;

/**
 * A score as a ring matching the Polaris UI source (.rv-ring).
 */
export default function ScoreRing({ score, color, size = 76 }: { score: number | null; color: string; size?: number }) {
  const radius = (size - STROKE) / 2;
  const circumference = 2 * Math.PI * radius;
  const clamped = score === null ? 0 : Math.max(0, Math.min(100, score));
  return (
    <div className="rv-ring" style={{ width: size, height: size }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke="#ebebeb"
          strokeWidth={STROKE}
        />
        {score !== null && (
          <circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="none"
            stroke={color}
            strokeWidth={STROKE}
            strokeLinecap="round"
            strokeDasharray={`${(clamped / 100) * circumference} ${circumference}`}
            transform={`rotate(-90 ${size / 2} ${size / 2})`}
          />
        )}
      </svg>
      <div className="rv-ring-c" style={{ fontSize: size * 0.27, color: score === null ? '#8a8a8a' : '#303030' }}>
        {score ?? '—'}
      </div>
    </div>
  );
}
