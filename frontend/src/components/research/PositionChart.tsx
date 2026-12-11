import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import type { KeywordPosition } from '../../data/keywords.repository';
import { formatCtr, formatDate, formatPosition } from './keywordShared';

const HEIGHT = 200;
const MARGIN = { top: 12, right: 12, bottom: 22, left: 34 };
const PLOT_HEIGHT = HEIGHT - MARGIN.top - MARGIN.bottom;
const DAY = 24 * 60 * 60 * 1000;
const COLOR = 'var(--c-chart-line)';

const dayNumber = (date: string) => Math.round(Date.parse(`${date}T00:00:00Z`) / DAY);

/** The axis ends at the first of these at or beyond the worst position seen. */
const axisEnd = (worst: number) => [5, 10, 20, 50, 100].find((end) => worst <= end) ?? Math.ceil(worst / 100) * 100;

function useWidth(fallback: number) {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(fallback);
  useEffect(() => {
    const element = ref.current;
    if (!element || typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(([entry]) => {
      if (entry && entry.contentRect.width > 0) setWidth(entry.contentRect.width);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return [ref, width] as const;
}

/**
 * One keyword's average position, day by day. Position 1 is at the top, so up is better. A day Google
 * did not show the store is a gap: it has no position, and a line drawn across it would claim one.
 * Pointing at the chart (or the arrow keys, once it has focus) reads one day; the table has them all.
 */
export default function PositionChart({ keyword, history, startDate, endDate }: { keyword: string; history: KeywordPosition[]; startDate: string; endDate: string }) {
  const [boxRef, width] = useWidth(640);
  const [active, setActive] = useState<number | null>(null);

  if (history.length === 0) {
    return <p className="py-8 text-center text-[12px] text-surface-500">Google did not show your store for “{keyword}” in this period.</p>;
  }

  const first = dayNumber(startDate);
  const span = Math.max(1, dayNumber(endDate) - first);
  const worst = axisEnd(Math.max(...history.map((point) => point.position)));
  const plotWidth = Math.max(40, width - MARGIN.left - MARGIN.right);
  const x = (point: KeywordPosition) => MARGIN.left + ((dayNumber(point.date) - first) / span) * plotWidth;
  const y = (position: number) => MARGIN.top + ((Math.max(1, position) - 1) / (worst - 1)) * PLOT_HEIGHT;
  const ticks = [1, Math.round(worst / 2), worst];

  const path = history.reduce((drawn, point, index) => {
    const joined = index > 0 && dayNumber(point.date) - dayNumber(history[index - 1]!.date) === 1;
    return `${drawn}${joined ? 'L' : 'M'}${x(point).toFixed(1)} ${y(point.position).toFixed(1)} `;
  }, '');

  // A day with no neighbour is a line of no length, which would not be seen without a dot.
  const alone = history.filter((point, index) =>
    (index === 0 || dayNumber(point.date) - dayNumber(history[index - 1]!.date) > 1)
    && (index === history.length - 1 || dayNumber(history[index + 1]!.date) - dayNumber(point.date) > 1));

  const shown = active === null ? null : history[Math.min(active, history.length - 1)]!;
  const reading = (point: KeywordPosition) =>
    `${formatDate(point.date)}: position ${formatPosition(point.position)}, ${point.impressions.toLocaleString()} impressions, ${point.clicks.toLocaleString()} clicks`;

  const onPointerMove = (event: PointerEvent<SVGSVGElement>) => {
    const offset = event.clientX - event.currentTarget.getBoundingClientRect().left;
    let nearest = 0;
    for (let index = 1; index < history.length; index += 1) {
      if (Math.abs(x(history[index]!) - offset) < Math.abs(x(history[nearest]!) - offset)) nearest = index;
    }
    setActive(nearest);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const last = history.length - 1;
    const from = active ?? last;
    const next =
      event.key === 'ArrowLeft' ? Math.max(0, from - 1)
        : event.key === 'ArrowRight' ? Math.min(last, from + 1)
          : event.key === 'Home' ? 0
            : event.key === 'End' ? last
              : event.key === 'Escape' ? null
                : undefined;
    if (next === undefined) return;
    event.preventDefault();
    setActive(next);
  };

  const selected = shown ?? history[history.length - 1]!;

  return (
    <div className="flex flex-col gap-2">
      <p className="text-[11px] text-surface-500">Average position per day. 1 is the top result; higher on the chart is better.</p>
      <div
        ref={boxRef}
        className="relative min-w-0 rounded-md focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
        role="slider"
        tabIndex={0}
        aria-label={`Position of ${keyword}, day by day`}
        aria-valuemin={1}
        aria-valuemax={history.length}
        aria-valuenow={history.indexOf(selected) + 1}
        aria-valuetext={reading(selected)}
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
          {ticks.map((tick) => (
            <g key={tick}>
              <line x1={MARGIN.left} x2={MARGIN.left + plotWidth} y1={y(tick)} y2={y(tick)} strokeWidth={1} style={{ stroke: 'var(--c-chart-grid)' }} />
              <text x={MARGIN.left - 6} y={y(tick) + 3} textAnchor="end" className="fill-surface-500 text-[10px] tabular-nums">{tick}</text>
            </g>
          ))}
          <path d={path} fill="none" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" style={{ stroke: COLOR }} />
          {alone.map((point) => <circle key={point.date} cx={x(point)} cy={y(point.position)} r={3} style={{ fill: COLOR }} />)}
          {shown && (
            <g>
              <line x1={x(shown)} x2={x(shown)} y1={MARGIN.top} y2={MARGIN.top + PLOT_HEIGHT} strokeWidth={1} style={{ stroke: 'var(--c-surface-400)' }} />
              <circle cx={x(shown)} cy={y(shown.position)} r={4} strokeWidth={2} style={{ fill: COLOR, stroke: 'var(--c-surface-0)' }} />
            </g>
          )}
          <text x={MARGIN.left} y={HEIGHT - 6} className="fill-surface-500 text-[10px]">{formatDate(startDate)}</text>
          <text x={MARGIN.left + plotWidth} y={HEIGHT - 6} textAnchor="end" className="fill-surface-500 text-[10px]">{formatDate(endDate)}</text>
        </svg>

        {shown && (
          <div
            className="pointer-events-none absolute top-1 z-10 min-w-[132px] rounded-lg border border-surface-200 bg-surface-0 px-2.5 py-1.5 text-[11px] shadow-[0_6px_18px_-6px_var(--c-shadow-lg)]"
            style={x(shown) > width / 2 ? { right: width - x(shown) + 8 } : { left: x(shown) + 8 }}
            aria-hidden="true"
          >
            <p className="font-semibold text-surface-950">{formatDate(shown.date)}</p>
            <p className="mt-0.5 text-surface-600">Position <span className="font-semibold tabular-nums text-surface-900">{formatPosition(shown.position)}</span></p>
            <p className="tabular-nums text-surface-600">{shown.impressions.toLocaleString()} impressions · {shown.clicks.toLocaleString()} clicks</p>
          </div>
        )}
      </div>

      <details className="text-[11.5px]">
        <summary className="cursor-pointer font-medium text-surface-600 hover:text-surface-900">Data table</summary>
        <div className="mt-1.5 max-h-56 overflow-auto">
          <table className="w-full text-left tabular-nums">
            <thead>
              <tr className="border-b border-surface-200 text-surface-500">
                {['Day', 'Position', 'Impressions', 'Clicks', 'CTR'].map((label) => <th key={label} scope="col" className="py-1 pr-3 font-medium">{label}</th>)}
              </tr>
            </thead>
            <tbody>
              {history.map((point) => (
                <tr key={point.date} className="border-b border-surface-100 text-surface-800">
                  <th scope="row" className="whitespace-nowrap py-1 pr-3 font-normal">{formatDate(point.date)}</th>
                  <td className="py-1 pr-3">{formatPosition(point.position)}</td>
                  <td className="py-1 pr-3">{point.impressions.toLocaleString()}</td>
                  <td className="py-1 pr-3">{point.clicks.toLocaleString()}</td>
                  <td className="py-1 pr-3">{formatCtr(point.ctr)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}
