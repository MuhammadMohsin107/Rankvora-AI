import { useId } from 'react';

export interface Series { name: string; points: { x: string; y: number | null }[]; }
interface LineProps { area?: boolean; target?: number; series: Series[]; unit?: string; title: string; summary: string; yMax?: number; yMin?: number; height?: number; invertY?: boolean; xLabel?: string; yLabel?: string; }

function xTicks(labels: string[], max = 6): number[] {
  if (labels.length <= max) return labels.map((_, i) => i);
  const step = Math.ceil(labels.length / max);
  const out: number[] = []; for (let i = 0; i < labels.length; i += step) out.push(i);
  if (out[out.length - 1] !== labels.length - 1) out.push(labels.length - 1);
  return out;
}
const fmtTick = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) ? new Date(s + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : s;

/** Series are told apart by line style as well as colour. */
const DASH = [undefined, '7 4', '2 4', '10 3 2 3', '1 5'];
export function LineChart({ area, target, series, unit = '', title, summary, yMax, yMin, height = 240, invertY = false, xLabel = 'Date', yLabel }: LineProps) {
  const id = useId();
  const W = 640, H = height, L = 44, R = 12, T = yLabel ? 26 : 12, B = 36;
  const labels = series[0]?.points.map((p) => p.x) ?? [];
  const ys = series.flatMap((s) => s.points.map((p) => p.y)).filter((v): v is number => v !== null);
  const lo = yMin ?? Math.min(0, ...ys), hi = yMax ?? Math.max(1, ...ys) * 1.08;
  const x = (i: number) => L + (labels.length <= 1 ? 0 : (i / (labels.length - 1)) * (W - L - R));
  const y = (v: number) => { const t = (v - lo) / (hi - lo || 1); return invertY ? T + t * (H - T - B) : H - B - t * (H - T - B); };
  const yt = Array.from({ length: 5 }, (_, i) => lo + ((hi - lo) * i) / 4);
  return (
    <figure style={{ margin: 0 }} role="group" aria-labelledby={`${id}-t`} aria-describedby={`${id}-d`}>
      <span id={`${id}-t`} className="vh">{title}</span>
      <svg className="chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={title}>
        {yt.map((v, i) => <g key={i}><line className="grid" x1={L} x2={W - R} y1={y(v)} y2={y(v)} /><text x={L - 6} y={y(v) + 4} textAnchor="end">{Number.isInteger(v) ? v : v.toFixed(1)}{unit}</text></g>)}
        <line className="axis" x1={L} x2={L} y1={T} y2={H - B} /><line className="axis" x1={L} x2={W - R} y1={H - B} y2={H - B} />
        {xTicks(labels).map((i) => <text key={i} x={x(i)} y={H - B + 16} textAnchor="middle">{fmtTick(labels[i])}</text>)}
        <text x={W / 2} y={H - 4} textAnchor="middle">{xLabel}</text>
        {yLabel && <text x={4} y={11} textAnchor="start">{yLabel}{unit.trim() && !yLabel.includes(unit.trim()) ? ` (${unit.trim()})` : ''}</text>}
        {target !== undefined && <g><line x1={L} x2={W - R} y1={y(target)} y2={y(target)} stroke="#1f8a5b" strokeDasharray="5 4" strokeWidth={1.4} /><text x={W - R} y={y(target) - 5} textAnchor="end" style={{ fill: '#1f8a5b', fontWeight: 600 }}>Target {target}{unit}</text></g>}
        {series.map((s, si) => {
          let d = ''; let pen = false;
          s.points.forEach((p, i) => { if (p.y === null) { pen = false; return; } d += `${pen ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.y).toFixed(1)} `; pen = true; });
          const pts = s.points.map((p, i) => (p.y === null ? null : [x(i), y(p.y)] as [number, number])).filter((v): v is [number, number] => v !== null);
          const fill = area && si === 0 && pts.length > 1 ? `M${pts[0][0].toFixed(1)},${H - B} ${pts.map(([px, py]) => `L${px.toFixed(1)},${py.toFixed(1)}`).join(' ')} L${pts[pts.length - 1][0].toFixed(1)},${H - B} Z` : null;
          return <g key={s.name} className={`s${si % 5}`}>{fill && <path d={fill} stroke="none" fillOpacity={0.12} />}<path d={d} fill="none" strokeWidth={si === 0 ? 2.6 : 1.8} strokeLinejoin="round" strokeLinecap="round" strokeDasharray={DASH[si % DASH.length]} />{s.points.map((p, i) => p.y !== null && (labels.length <= 40 || i === s.points.length - 1) ? <circle key={i} cx={x(i)} cy={y(p.y)} r={2.5}><title>{`${s.name} · ${fmtTick(p.x)}: ${p.y}${unit}`}</title></circle> : null)}</g>;
        })}
      </svg>
      {series.length > 1 && <ul className="chart-legend" aria-label="Legend">{series.map((s, i) => <li key={s.name}><svg className={`s${i % 5}`} width="26" height="8" aria-hidden="true"><line x1="1" x2="25" y1="4" y2="4" stroke="currentColor" strokeWidth={i === 0 ? 2.6 : 2} strokeLinecap="round" strokeDasharray={DASH[i % DASH.length]} /></svg>{s.name}</li>)}</ul>}
      <figcaption id={`${id}-d`} className="chart-summary">{summary}</figcaption>
      <details><summary style={{ fontSize: 12, color: '#616161', cursor: 'pointer' }}>Data table</summary>
        <table className="chart-table"><thead><tr><th>{xLabel}</th>{series.map((s) => <th key={s.name}>{s.name}{unit ? ` (${unit.trim()})` : ''}</th>)}</tr></thead>
          <tbody>{labels.map((l, i) => <tr key={l}><td>{fmtTick(l)}</td>{series.map((s) => <td key={s.name}>{s.points[i]?.y ?? '—'}</td>)}</tr>)}</tbody></table>
      </details>
    </figure>
  );
}

interface BarProps { items: { label: string; value: number; tone?: number }[]; unit?: string; title: string; summary: string; max?: number; height?: number; valueLabel?: string; }
export function BarChart({ items, unit = '', title, summary, max, height, valueLabel = 'Value' }: BarProps) {
  const id = useId();
  const rowH = 26, L = 150, W = 640, H = height ?? items.length * rowH + 28;
  const hi = max ?? Math.max(1, ...items.map((i) => i.value));
  const xt = Array.from({ length: 5 }, (_, i) => (hi * i) / 4);
  const x = (v: number) => L + (v / hi) * (W - L - 50);
  return (
    <figure style={{ margin: 0 }} role="group" aria-describedby={`${id}-d`}>
      <svg className="chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={title}>
        {xt.map((v, i) => <g key={i}><line className="grid" x1={x(v)} x2={x(v)} y1={4} y2={H - 24} /><text x={x(v)} y={H - 8} textAnchor="middle">{Number.isInteger(v) ? v : v.toFixed(1)}{unit}</text></g>)}
        {items.map((it, i) => (
          <g key={it.label} className={`s${(it.tone ?? 0) % 5}`}>
            <text x={L - 8} y={i * rowH + 17} textAnchor="end" style={{ fill: '#303030' }}>{it.label.length > 24 ? it.label.slice(0, 23) + '…' : it.label}</text>
            <rect x={L} y={i * rowH + 5} width={Math.max(1, x(it.value) - L)} height={16} rx={5}><title>{`${it.label}: ${it.value}${unit}`}</title></rect>
            <text x={x(it.value) + 6} y={i * rowH + 17} style={{ fill: '#303030' }}>{it.value}{unit}</text>
          </g>
        ))}
      </svg>
      <figcaption id={`${id}-d`} className="chart-summary">{summary}</figcaption>
      <details><summary style={{ fontSize: 12, color: '#616161', cursor: 'pointer' }}>Data table</summary>
        <table className="chart-table"><thead><tr><th>Item</th><th>{valueLabel}{unit ? ` (${unit.trim()})` : ''}</th></tr></thead><tbody>{items.map((i) => <tr key={i.label}><td>{i.label}</td><td>{i.value}</td></tr>)}</tbody></table>
      </details>
    </figure>
  );
}

export function Sparkline({ points, invert = false, label }: { points: (number | null)[]; invert?: boolean; label: string }) {
  const W = 120, H = 28; const vals = points.filter((v): v is number => v !== null);
  if (!vals.length) return <s-text color="subdued">No data</s-text>;
  const lo = Math.min(...vals), hi = Math.max(...vals);
  const y = (v: number) => { const t = (v - lo) / (hi - lo || 1); return invert ? 3 + t * (H - 6) : H - 3 - t * (H - 6); };
  let d = ''; let pen = false;
  points.forEach((v, i) => { if (v === null) { pen = false; return; } d += `${pen ? 'L' : 'M'}${(i / Math.max(1, points.length - 1)) * (W - 4) + 2},${y(v)} `; pen = true; });
  return <svg className="chart" viewBox={`0 0 ${W} ${H}`} width={W} height={H} role="img" aria-label={label} style={{ width: W }}><path className="s0" d={d} fill="none" strokeWidth={1.5} /></svg>;
}
