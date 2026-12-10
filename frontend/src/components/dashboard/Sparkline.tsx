/**
 * A small line of a figure over time, to show its direction. It carries no axis, so it is never the
 * only place a value is read: the number it belongs to is always printed beside it.
 */
export default function Sparkline({
  values,
  color,
  label,
  width = 96,
  height = 28,
  className = '',
}: {
  values: readonly number[];
  /** A CSS colour: `var(--c-viz-good)`. */
  color: string;
  /** Names the line for a screen reader. */
  label: string;
  width?: number;
  height?: number;
  className?: string;
}) {
  if (values.length < 2) return null;
  const pad = 3;
  const min = Math.min(...values);
  const max = Math.max(...values);
  // A flat run is drawn across the middle, not along the floor.
  const y = (value: number) => (max === min ? height / 2 : pad + (1 - (value - min) / (max - min)) * (height - pad * 2));
  const x = (index: number) => pad + (index / (values.length - 1)) * (width - pad * 2);
  const line = values.map((value, index) => `${index === 0 ? 'M' : 'L'}${x(index).toFixed(1)} ${y(value).toFixed(1)}`).join(' ');
  const last = values.length - 1;

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      width={width}
      height={height}
      role="img"
      aria-label={label}
      className={`max-w-full flex-shrink-0 ${className}`.trim()}
    >
      <path d={`${line} L${x(last).toFixed(1)} ${height} L${x(0).toFixed(1)} ${height} Z`} style={{ fill: color, opacity: 0.1 }} />
      <path d={line} fill="none" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" style={{ stroke: color }} />
      <circle cx={x(last)} cy={y(values[last])} r={2.5} style={{ fill: color }} />
    </svg>
  );
}
