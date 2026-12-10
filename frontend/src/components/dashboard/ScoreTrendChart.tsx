import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import type { HistoryPoint, PillarKey } from '../../data/dashboard/dashboard.types';
import { pillarMeta, pillarOrder } from '../../data/pillarMeta';
import Panel from './Panel';
import { formatDateTime, formatDay } from './format';
import { SCORE_TARGET } from './scoreTone';

const HEIGHT = 224;
const MARGIN = { top: 10, right: 12, bottom: 24, left: 30 };
const PLOT_HEIGHT = HEIGHT - MARGIN.top - MARGIN.bottom;
const MAX_POINTS = 8;
const TICKS = [0, 25, 50, 75, 100];

/** Each pillar's line has its own pattern as well as its own colour, so two can be told apart without either. */
const DASHES: Record<PillarKey, string> = { seo: '7 3', content: '2 3', speed: '9 3 2 3', cro: '5 5', 'ai-discovery': '4 2' };

interface Series {
  key: string;
  label: string;
  color: string;
  dash?: string;
  values: Array<number | null>;
}

/** The drawn width of the chart's box, so text and strokes are never scaled with it. */
function useWidth(fallback: number) {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(fallback);
  useEffect(() => {
    const element = ref.current;
    if (!element || typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(([entry]) => {
      if (entry.contentRect.width > 0) setWidth(entry.contentRect.width);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return [ref, width] as const;
}

/**
 * The health score and each pillar's, audit by audit. Pointing at it (or the arrow keys, once it has
 * focus) reads every line at one audit; the same figures are in the table under it.
 */
export default function ScoreTrendChart({ history, className }: { history: HistoryPoint[]; className?: string }) {
  const [boxRef, width] = useWidth(640);
  const [active, setActive] = useState<number | null>(null);
  const points = history.slice(-MAX_POINTS);
  const count = points.length;

  const series: Series[] = [
    { key: 'overall', label: 'Overall', color: 'var(--c-surface-900)', values: points.map((point) => point.overall) },
    ...pillarOrder.map((key) => ({
      key,
      label: pillarMeta[key].label,
      color: pillarMeta[key].color,
      dash: DASHES[key],
      values: points.map((point) => point.pillars[key] ?? null),
    })),
  ].filter((line) => line.values.some((value) => value !== null));

  const plotWidth = Math.max(40, width - MARGIN.left - MARGIN.right);
  const x = (index: number) => MARGIN.left + 8 + (count < 2 ? 0 : (index / (count - 1)) * (plotWidth - 16));
  const y = (value: number) => MARGIN.top + (1 - value / 100) * PLOT_HEIGHT;

  // A pillar not measured in one audit leaves a gap rather than a line drawn through it.
  const path = (values: Array<number | null>) =>
    values.reduce((drawn, value, index) => {
      if (value === null) return drawn;
      const command = index === 0 || values[index - 1] === null ? 'M' : 'L';
      return `${drawn}${command}${x(index).toFixed(1)} ${y(value).toFixed(1)} `;
    }, '');

  const labelEvery = Math.max(1, Math.ceil(count / Math.max(1, Math.floor(plotWidth / 60))));

  const onPointerMove = (event: PointerEvent<SVGSVGElement>) => {
    const offset = event.clientX - event.currentTarget.getBoundingClientRect().left;
    let nearest = 0;
    for (let index = 1; index < count; index += 1) {
      if (Math.abs(x(index) - offset) < Math.abs(x(nearest) - offset)) nearest = index;
    }
    setActive(nearest);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const from = active ?? count - 1;
    const next =
      event.key === 'ArrowLeft' ? Math.max(0, from - 1)
        : event.key === 'ArrowRight' ? Math.min(count - 1, from + 1)
          : event.key === 'Home' ? 0
            : event.key === 'End' ? count - 1
              : event.key === 'Escape' ? null
                : undefined;
    if (next === undefined) return;
    event.preventDefault();
    setActive(next);
  };

  const reading = (index: number) =>
    `${formatDateTime(points[index].runAt)}: ${series
      .map((line) => `${line.label} ${line.values[index] ?? 'not measured'}`)
      .join(', ')}`;

  const subtitle = count >= 2 ? `Last ${count} audits · target ${SCORE_TARGET}` : `Target ${SCORE_TARGET}`;

  return (
    <Panel title="Score over time" subtitle={subtitle} className={className}>
      {count < 2 ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-1 px-4 py-10 text-center">
          {count === 1 && (
            <p className="text-[28px] font-semibold leading-none tracking-tight text-surface-950 tabular-nums">{points[0].overall}</p>
          )}
          <p className="text-[12px] text-surface-500">
            {count === 1 ? 'One audit so far. The line appears after the next one.' : 'No measured audit yet.'}
          </p>
        </div>
      ) : (
        <div className="flex flex-col gap-2 px-4 pb-3 pt-2">
          <ul className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-surface-600">
            {series.map((line) => (
              <li key={line.key} className="inline-flex items-center gap-1.5">
                <svg width="18" height="6" aria-hidden="true">
                  <line x1="0" y1="3" x2="18" y2="3" strokeWidth={line.key === 'overall' ? 3 : 2} strokeDasharray={line.dash} style={{ stroke: line.color }} />
                </svg>
                {line.label}
              </li>
            ))}
          </ul>

          {/* A slider over the audits: the arrow keys move along it and each one is read out. */}
          <div
            ref={boxRef}
            className="relative min-w-0 rounded-md focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
            role="slider"
            tabIndex={0}
            aria-label="Score over time, audit by audit"
            aria-valuemin={1}
            aria-valuemax={count}
            aria-valuenow={(active ?? count - 1) + 1}
            aria-valuetext={reading(Math.min(active ?? count - 1, count - 1))}
            onKeyDown={onKeyDown}
            onBlur={() => setActive(null)}
          >
            <svg
              width="100%"
              height={HEIGHT}
              viewBox={`0 0 ${width} ${HEIGHT}`}
              onPointerMove={onPointerMove}
              onPointerLeave={() => setActive(null)}
              aria-hidden="true"
              className="block touch-pan-y overflow-visible"
            >
              {TICKS.map((tick) => (
                <g key={tick}>
                  <line x1={MARGIN.left} x2={MARGIN.left + plotWidth} y1={y(tick)} y2={y(tick)} strokeWidth={1} style={{ stroke: 'var(--c-chart-grid)' }} />
                  <text x={MARGIN.left - 6} y={y(tick) + 3} textAnchor="end" className="fill-surface-500 text-[10px] tabular-nums">{tick}</text>
                </g>
              ))}
              <line x1={MARGIN.left} x2={MARGIN.left + plotWidth} y1={y(SCORE_TARGET)} y2={y(SCORE_TARGET)} strokeWidth={1} strokeDasharray="4 4" style={{ stroke: 'var(--c-viz-excellent)' }} />
              <text x={MARGIN.left + plotWidth} y={y(SCORE_TARGET) - 4} textAnchor="end" className="fill-viz-excellent-ink text-[10px] font-medium">Target {SCORE_TARGET}</text>

              <path d={`${path(series[0].values)}L${x(count - 1)} ${y(0)} L${x(0)} ${y(0)} Z`} style={{ fill: 'var(--c-chart-line)', opacity: 0.08 }} />
              {/* The health score is drawn last, so it is on top. */}
              {[...series.slice(1), series[0]].map((line) => (
                <path
                  key={line.key}
                  d={path(line.values)}
                  fill="none"
                  strokeWidth={line.key === 'overall' ? 2.5 : 2}
                  strokeDasharray={line.dash}
                  strokeLinejoin="round"
                  style={{ stroke: line.color }}
                />
              ))}
              {series[0].values.map((value, index) => (
                value === null ? null : <circle key={points[index].id} cx={x(index)} cy={y(value)} r={3} style={{ fill: series[0].color }} />
              ))}

              {active !== null && (
                <g aria-hidden="true">
                  <line x1={x(active)} x2={x(active)} y1={MARGIN.top} y2={MARGIN.top + PLOT_HEIGHT} strokeWidth={1} style={{ stroke: 'var(--c-surface-400)' }} />
                  {series.map((line) => {
                    const value = line.values[active];
                    return value === null ? null : (
                      <circle key={line.key} cx={x(active)} cy={y(value)} r={4} strokeWidth={2} style={{ fill: line.color, stroke: 'var(--c-surface-0)' }} />
                    );
                  })}
                </g>
              )}

              {points.map((point, index) => (
                (count - 1 - index) % labelEvery === 0 && (
                  <text key={point.id} x={x(index)} y={HEIGHT - 8} textAnchor={index === count - 1 ? 'end' : index === 0 ? 'start' : 'middle'} className="fill-surface-500 text-[10px]">
                    {formatDay(point.runAt)}
                  </text>
                )
              ))}
            </svg>

            {active !== null && points[active] && (
              <div
                className="pointer-events-none absolute top-1 z-10 min-w-[128px] rounded-lg border border-surface-200 bg-surface-0 px-2.5 py-1.5 text-[11px] shadow-[0_6px_18px_-6px_var(--c-shadow-lg)]"
                style={x(active) > width / 2 ? { right: width - x(active) + 8 } : { left: x(active) + 8 }}
                aria-hidden="true"
              >
                <p className="font-semibold text-surface-950">{formatDateTime(points[active].runAt)}</p>
                {series.map((line) => (
                  <p key={line.key} className="mt-0.5 flex items-center gap-1.5 text-surface-600">
                    <span className="h-2 w-2 rounded-full" style={{ background: line.color }} />
                    {line.label}
                    <span className="ml-auto pl-3 font-semibold tabular-nums text-surface-900">{line.values[active] ?? '—'}</span>
                  </p>
                ))}
              </div>
            )}
          </div>

          <p className="text-[11.5px] text-surface-600">
            Overall moved from {points[0].overall} to {points[count - 1].overall} across {count} audits; target is {SCORE_TARGET}.
          </p>

          <details className="text-[11.5px]">
            <summary className="cursor-pointer font-medium text-surface-600 hover:text-surface-900">Data table</summary>
            <div className="mt-1.5 overflow-x-auto">
              <table className="w-full text-left tabular-nums">
                <thead>
                  <tr className="border-b border-surface-200 text-surface-500">
                    <th scope="col" className="py-1 pr-3 font-medium">Audit</th>
                    {series.map((line) => (
                      <th key={line.key} scope="col" className="py-1 pr-3 font-medium">{line.label}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {points.map((point, index) => (
                    <tr key={point.id} className="border-b border-surface-100 text-surface-800">
                      <th scope="row" className="whitespace-nowrap py-1 pr-3 font-normal">{formatDateTime(point.runAt)}</th>
                      {series.map((line) => (
                        <td key={line.key} className="py-1 pr-3">{line.values[index] ?? '—'}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        </div>
      )}
    </Panel>
  );
}
