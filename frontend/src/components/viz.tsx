import { Children, Fragment, cloneElement, createContext, isValidElement, useContext, useEffect, useId, useRef, useState, type ReactElement, type ReactNode } from 'react';

type IconName = NonNullable<React.JSX.IntrinsicElements['s-icon']['type']>;

export type Tone = 'critical' | 'warning' | 'caution' | 'success' | 'info' | 'neutral' | 'accent';
export const toneColor: Record<Tone, string> = { critical: '#d72c0d', warning: '#e8830c', caution: '#e2b300', success: '#1f8a5b', info: '#2463bc', neutral: '#b5b5b5', accent: '#5b5bd6' };
export const scoreTone = (score: number | null): Tone => (score === null ? 'neutral' : score >= 75 ? 'success' : score >= 50 ? 'warning' : 'critical');
export const scoreWord = (score: number | null) => (score === null ? 'Not measured' : score >= 90 ? 'Excellent' : score >= 75 ? 'Good' : score >= 50 ? 'Medium' : 'Poor');

export function PageHead({ title, description, actions }: { title: string; description?: ReactNode; actions?: ReactNode }) {
  return <div className="rv-pagehead"><div><h1>{title}</h1>{description && <p>{description}</p>}</div>{actions && <div className="rv-actions">{actions}</div>}</div>;
}

/** Card: a real Polaris `s-section` surface, with the heading row (title, supporting text, actions) inside it. */
/** `source` names where the card's data comes from; it is shown small and centred at the foot of the card. */
export function Card({ title, subtitle, actions, flush, tint, source, children }: { title?: ReactNode; subtitle?: ReactNode; actions?: ReactNode; flush?: boolean; tint?: boolean; source?: ReactNode; children?: ReactNode; className?: string }) {
  const inner = (
    <div className={`rv-card-in${flush ? ' flush' : ''}`}>
      {(title || actions) && <div className="rv-card-h"><div className="rv-card-t">{title && <s-heading>{title}</s-heading>}{subtitle && <s-text color="subdued">{subtitle}</s-text>}</div>{actions && <div className="rv-card-tools">{actions}</div>}</div>}
      <div className="rv-card-b">{children}</div>
      {source && <p className="rv-card-src">Source: {source}</p>}
    </div>
  );
  if (tint) return <s-box background="subdued" borderRadius="large" borderWidth="base" padding="base">{inner}</s-box>;
  return <s-section padding={flush ? 'none' : 'base'} accessibilityLabel={typeof title === 'string' ? title : undefined}>{inner}</s-section>;
}

/** Drop-in for s-section usage: same props and action slots, rendered as an app card with the heading inside. */
export function Section({ heading, subheading, padding, source, children }: { heading?: string; subheading?: string; padding?: 'base' | 'none'; source?: ReactNode; children?: ReactNode; accessibilityLabel?: string }) {
  const tools: ReactNode[] = []; const body: ReactNode[] = [];
  Children.toArray(children).forEach((c) => {
    const slot = isValidElement(c) ? (c.props as { slot?: string }).slot : undefined;
    if (slot && ['primary-action', 'secondary-actions', 'supplemental', 'accessory'].includes(slot)) tools.push(cloneElement(c as ReactElement<{ slot?: string }>, { slot: undefined }));
    else body.push(c);
  });
  return <Card source={source} title={heading} subtitle={subheading} flush={padding === 'none'} actions={tools.length ? tools : undefined}>{body}</Card>;
}

/** Subtitle for a Page (picked up by Page and shown under the title). */
export function PageSub({ children }: { children: ReactNode }) { return <p className="rv-muted" style={{ margin: 0 }}>{children}</p>; }
/** Breadcrumb entry for a Page. */
export function Crumb({ href, children }: { href: string; children: ReactNode }) { return <s-link href={href}>{children}</s-link>; }
const EmbedCtx = createContext(false);
export interface TrailItem { label: ReactNode; href?: string }
/**
 * Provided by the host's top bar. When present, a Page hands its title and breadcrumbs to that bar instead of
 * drawing them in the page, the same split Shopify makes for an embedded app (App Bridge shows the `s-page`
 * heading and breadcrumb in the admin title bar). Without a provider, `s-page` renders them natively.
 */
export const TitleBarCtx = createContext<((v: { heading: string; crumbs: TrailItem[] } | null) => void) | null>(null);
/** Renders any Page inside it as a bare panel (no title or breadcrumbs), so full pages can be reused as tab content. */
export function Embedded({ children }: { children: ReactNode }) { return <EmbedCtx.Provider value={true}>{children}</EmbedCtx.Provider>; }
const isButton = (c: ReactElement) => c.type === 's-button' || (typeof c.type === 'function' && (c.type as { actionButton?: boolean }).actionButton === true);
const flat = (n: ReactNode): ReactNode[] => Children.toArray(n).flatMap((c) => (isValidElement(c) && c.type === Fragment ? flat((c.props as { children?: ReactNode }).children) : [c]));
/**
 * Page frame: a real Polaris `s-page`. Accepts the conventions the pages already use: `description` / `actions`
 * props, or PageSub, Crumb and slot="primary-action | secondary-actions | supplemental-start" children.
 */
export function Page({ heading, description, actions, children }: { heading: string; description?: ReactNode; actions?: ReactNode; children?: ReactNode; inlineSize?: string }) {
  const embedded = useContext(EmbedCtx); const publish = useContext(TitleBarCtx);
  const primary: ReactElement[] = []; const secondary: ReactElement[] = []; const accessory: ReactElement[] = []; const trail: TrailItem[] = []; const banners: ReactNode[] = []; const body: ReactNode[] = []; let sub: ReactNode = description ?? null;
  const withSlot = (c: ReactElement, slot: string | undefined, key: string) => cloneElement(c as ReactElement<{ slot?: string }>, { slot, key });
  flat(actions).forEach((c, i) => { if (!isValidElement(c)) return; if (!isButton(c)) accessory.push(withSlot(c, 'accessory', `x${i}`)); else if ((c.props as { variant?: string }).variant === 'primary' || c.type !== 's-button') primary.push(withSlot(c, 'primary-action', `p${i}`)); else secondary.push(withSlot(c, 'secondary-actions', `s${i}`)); });
  Children.toArray(children).forEach((c, i) => {
    if (!isValidElement(c)) { body.push(c); return; }
    if (c.type === PageSub) { sub = (c.props as { children?: ReactNode }).children; return; }
    const props = c.props as { slot?: string; href?: string; children?: ReactNode };
    if (c.type === Crumb || props.slot === 'breadcrumb-actions') { trail.push({ label: props.children, href: props.href }); return; }
    if (props.slot === 'primary-action') primary.push(withSlot(c, 'primary-action', `pp${i}`)); else if (props.slot === 'secondary-actions') secondary.push(withSlot(c, 'secondary-actions', `ss${i}`)); else if (props.slot === 'supplemental-start') banners.push(withSlot(c, undefined, `b${i}`)); else body.push(c);
  });
  const trailKey = trail.map((t) => `${t.href}|${typeof t.label === 'string' ? t.label : ''}`).join('>');
  const inBar = !embedded && publish !== null;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { if (!inBar || !publish) return; publish({ heading, crumbs: trail }); return () => publish(null); }, [inBar, publish, heading, trailKey]);
  const bare = (list: ReactElement[], k: string) => list.map((c, i) => withSlot(c, undefined, `${k}${i}`));
  if (embedded) { const row = [...bare(secondary, 'es'), ...bare(primary, 'ep')]; return <div className="rv-stack">{banners}{row.length > 0 && <div className="rv-row" style={{ justifyContent: 'flex-end' }}>{row}</div>}{body}</div>; }
  if (inBar) {
    // Title and breadcrumbs live in the top bar; the page keeps one visible heading with its actions beside it.
    const row = [...bare(accessory, 'a'), ...bare(secondary, 's'), ...bare(primary, 'p')];
    return (
      <s-page inlineSize="large">
        <div className="rv-stack">
          <div className="rv-pagehead"><div><h1>{heading}</h1>{sub && <p>{sub}</p>}</div>{row.length > 0 && <div className="rv-actions">{row}</div>}</div>
          {banners}{body}
        </div>
      </s-page>
    );
  }
  return (
    <s-page heading={heading} inlineSize="large">
      {trail.map((t, i) => <s-link key={`c${i}`} slot="breadcrumb-actions" href={t.href}>{t.label}</s-link>)}{accessory}{secondary}{primary}
      <div className="rv-stack">{sub && <p className="rv-page-sub">{sub}</p>}{banners}{body}</div>
    </s-page>
  );
}

export function CountUp({ value, decimals = 0 }: { value: number; decimals?: number }) {
  const [shown, setShown] = useState(value); const from = useRef(value);
  useEffect(() => {
    // No animation when motion is reduced or the tab is not visible (animation frames do not run there).
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches || document.hidden || from.current === value) { setShown(value); from.current = value; return; }
    const start = performance.now(); const a = from.current; let raf = 0;
    const step = (t: number) => { const k = Math.min(1, (t - start) / 500); const e = 1 - Math.pow(1 - k, 3); setShown(a + (value - a) * e); if (k < 1) raf = requestAnimationFrame(step); else from.current = value; };
    raf = requestAnimationFrame(step); return () => cancelAnimationFrame(raf);
  }, [value]);
  return <>{(shown || 0).toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals })}</>;
}

export function Spark({ points, tone = 'info', width = 120, height = 30, label, invert }: { points: (number | null)[]; tone?: Tone; width?: number; height?: number; label: string; invert?: boolean }) {
  const vals = points.filter((v): v is number => v !== null); if (vals.length < 2) return null;
  const lo = Math.min(...vals), hi = Math.max(...vals); const id = useId();
  const y = (v: number) => { const t = (v - lo) / (hi - lo || 1); return invert ? 3 + t * (height - 6) : height - 3 - t * (height - 6); };
  const xs = points.map((_, i) => (i / (points.length - 1)) * (width - 4) + 2);
  let d = ''; let pen = false; let last = [0, 0];
  points.forEach((v, i) => { if (v === null) { pen = false; return; } d += `${pen ? 'L' : 'M'}${xs[i].toFixed(1)},${y(v).toFixed(1)} `; pen = true; last = [xs[i], y(v)]; });
  return (
    <svg className="rv-spark" viewBox={`0 0 ${width} ${height}`} width={width} height={height} role="img" aria-label={label}>
      <defs><linearGradient id={id} x1="0" x2="0" y1="0" y2="1"><stop offset="0" stopColor={toneColor[tone]} stopOpacity=".22" /><stop offset="1" stopColor={toneColor[tone]} stopOpacity="0" /></linearGradient></defs>
      <path d={`${d}L${last[0]},${height} L2,${height} Z`} fill={`url(#${id})`} /><path d={d} fill="none" stroke={toneColor[tone]} strokeWidth="1.8" strokeLinejoin="round" strokeLinecap="round" /><circle cx={last[0]} cy={last[1]} r="2.6" fill={toneColor[tone]} />
    </svg>
  );
}

export function StatTile({ icon, label, value, unit, sub, tone = 'neutral', delta, spark, href, valueTone, onClick, active }: { icon?: string; label: string; value: number | string | null; unit?: string; sub?: ReactNode; tone?: Tone; delta?: number | null; spark?: (number | null)[]; href?: string; valueTone?: Tone; /** Makes the tile a button that does something on this page (a filter), instead of a link. */ onClick?: () => void; active?: boolean }) {
  void icon; // tiles are text-only now; the prop is kept so callers do not have to change
  const inner = (<>
    <div className="rv-stat-top"><span>{label}</span></div>
    <div className={`rv-stat-val${valueTone ? ` rv-t-${valueTone}` : ''}`}><span>{typeof value === 'number' ? <CountUp value={value} decimals={Number.isInteger(value) ? 0 : 1} /> : (value ?? '—')}</span>{unit && <small>{unit}</small>}{delta != null && delta !== 0 && <span className={`rv-delta ${delta > 0 ? 'up' : 'down'}`}>{delta > 0 ? '▲' : '▼'} {Math.abs(delta)}</span>}</div>
    {sub && <div className="rv-stat-sub">{sub}</div>}
    {spark && <Spark points={spark} tone={tone === 'neutral' ? 'info' : tone} label={`${label} trend`} />}
  </>);
  if (onClick) {
    return <s-clickable onClick={onClick} padding="base" borderWidth="base" borderRadius="base" background="base" accessibilityLabel={`${label}: ${value ?? 'not measured'}${unit ?? ''}. Show these in the list`}><div className={`rv-stat${active ? ' rv-stat-active' : ''}`} aria-pressed={active}>{inner}</div></s-clickable>;
  }
  return href
    ? <s-clickable href={href} padding="base" borderWidth="base" borderRadius="base" background="base" accessibilityLabel={`${label}: ${value ?? 'not measured'}${unit ?? ''}`}><div className="rv-stat">{inner}</div></s-clickable>
    : <s-box padding="base" borderWidth="base" borderRadius="base" background="base"><div className="rv-stat">{inner}</div></s-box>;
}

/** Half-circle health gauge with banded track, pointer and score, as in the Shopify admin reference. */
export function SemiGauge({ value, label, size = 280, caption }: { value: number | null; label?: string; size?: number; caption?: ReactNode }) {
  const W = 280, H = 168, cx = 140, cy = 150, r = 112, sw = 26;
  const pt = (pct: number, rad = r) => { const a = Math.PI * (1 - pct / 100); return [cx + rad * Math.cos(a), cy - rad * Math.sin(a)]; };
  const arc = (a: number, b: number) => { const [x1, y1] = pt(a); const [x2, y2] = pt(b); return `M${x1.toFixed(1)},${y1.toFixed(1)} A${r},${r} 0 0 1 ${x2.toFixed(1)},${y2.toFixed(1)}`; };
  const v = value === null ? 0 : Math.max(0, Math.min(100, value));
  const bands: [number, number, string][] = [[0, 50, '#d72c0d'], [50, 75, '#ee8a0e'], [75, 90, '#e2b300'], [90, 100, '#1f8a5b']];
  const tone = scoreTone(value); const [px, py] = pt(v, r + sw / 2 - 3); const [bx1, by1] = pt(v - 3.6, r + sw / 2 + 13); const [bx2, by2] = pt(v + 3.6, r + sw / 2 + 13);
  return (
    <div className="rv-gauge">
      <svg viewBox={`0 0 ${W} ${H}`} width={size} role="img" aria-label={`${label ?? 'Health score'}: ${value === null ? 'not measured' : `${value} out of 100, ${scoreWord(value)}`}`}>
        {bands.map(([a, b, c]) => <path key={a} d={arc(a + (a === 0 ? 0 : 0.7), b - (b === 100 ? 0 : 0.7))} fill="none" stroke={value === null ? '#e6e6e6' : c} strokeOpacity={value === null || (v >= a && (v < b || b === 100)) ? 1 : 0.28} strokeWidth={sw} />)}
        {value !== null && <polygon points={`${px.toFixed(1)},${py.toFixed(1)} ${bx1.toFixed(1)},${by1.toFixed(1)} ${bx2.toFixed(1)},${by2.toFixed(1)}`} fill="#303030" />}
        <text x={cx} y={cy - 8} textAnchor="middle" fontSize="48" fontWeight="800" fill={value === null ? '#8a8a8a' : toneColor[tone]} style={{ fontVariantNumeric: 'tabular-nums' }}>{value === null ? '—' : Math.round(v)}</text>
        <text x={cx - r} y={H - 2} textAnchor="middle" fontSize="11" fill="#8a8a8a">0</text><text x={cx + r} y={H - 2} textAnchor="middle" fontSize="11" fill="#8a8a8a">100</text>
      </svg>
      {label && <div className="rv-gauge-label">{label}: <span className={`rv-t-${tone}`}>{scoreWord(value)}</span></div>}
      {caption && <div className="rv-muted" style={{ textAlign: 'center' }}>{caption}</div>}
    </div>
  );
}

export function Ring({ value, size = 84, stroke = 9, tone, children, label }: { value: number | null; size?: number; stroke?: number; tone?: Tone; children?: ReactNode; label: string }) {
  const r = (size - stroke) / 2; const c = 2 * Math.PI * r; const v = value === null ? 0 : Math.max(0, Math.min(100, value)); const t = tone ?? scoreTone(value);
  return (
    <div className="rv-ring" style={{ width: size, height: size }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label={`${label}: ${value === null ? 'not measured' : value}`}>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="#ebebeb" strokeWidth={stroke} />
        {value !== null && <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={toneColor[t]} strokeWidth={stroke} strokeLinecap="round" strokeDasharray={`${(v / 100) * c} ${c}`} transform={`rotate(-90 ${size / 2} ${size / 2})`} />}
      </svg>
      <div className="rv-ring-c" style={{ fontSize: size * (children ? 0.2 : 0.27) }}>{children ?? (value === null ? '—' : value)}</div>
    </div>
  );
}

export function Bar({ value, max = 100, tone = 'info', size, label, marker }: { value: number; max?: number; tone?: Tone; size?: 'thin' | 'thick'; label?: string; marker?: number }) {
  const pct = max ? Math.max(0, Math.min(100, (value / max) * 100)) : 0;
  return <div className={`rv-bar${size ? ' ' + size : ''}`} role="img" aria-label={label ?? `${Math.round(pct)}%`}><i className={tone} style={{ width: `${pct}%` }} />{marker !== undefined && max > 0 && <b style={{ left: `${Math.min(100, (marker / max) * 100)}%` }} />}</div>;
}

export const SEV: { key: 'critical' | 'high' | 'medium' | 'low'; label: string; color: string; tone: Tone }[] = [
  { key: 'critical', label: 'Critical', color: '#d72c0d', tone: 'critical' }, { key: 'high', label: 'High', color: '#ee8a0e', tone: 'warning' }, { key: 'medium', label: 'Medium', color: '#e2b300', tone: 'caution' }, { key: 'low', label: 'Low', color: '#5a9be6', tone: 'info' },
];
export function SeverityBar({ counts, showLegend = true }: { counts: Record<'critical' | 'high' | 'medium' | 'low', number>; showLegend?: boolean }) {
  const total = SEV.reduce((a, s) => a + counts[s.key], 0);
  return (
    <div className="rv-col" style={{ gap: 8 }}>
      <div className="rv-sevbar" role="img" aria-label={`Issues by severity: ${SEV.map((s) => `${counts[s.key]} ${s.label.toLowerCase()}`).join(', ')}`}>{total > 0 && SEV.map((s) => counts[s.key] > 0 ? <i key={s.key} style={{ width: `${(counts[s.key] / total) * 100}%`, background: s.color }} /> : null)}</div>
      {showLegend && <ul className="rv-legend">{SEV.map((s) => <li key={s.key}><i style={{ background: s.color }} />{s.label} <b>{counts[s.key]}</b></li>)}</ul>}
    </div>
  );
}

export function Donut({ segments, size = 132, stroke = 18, center, sub, label }: { segments: { label: string; value: number; color: string }[]; size?: number; stroke?: number; center?: ReactNode; sub?: ReactNode; label: string }) {
  const r = (size - stroke) / 2; const c = 2 * Math.PI * r; const total = segments.reduce((a, s) => a + s.value, 0); let acc = 0;
  return (
    <div className="rv-row" style={{ gap: 18, alignItems: 'center' }}>
      <div className="rv-ring" style={{ width: size, height: size }}>
        <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label={`${label}: ${segments.map((s) => `${s.label} ${s.value}`).join(', ')}`}>
          <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="#ebebeb" strokeWidth={stroke} />
          {total > 0 && segments.filter((s) => s.value > 0).map((s) => { const len = (s.value / total) * c; const el = <circle key={s.label} cx={size / 2} cy={size / 2} r={r} fill="none" stroke={s.color} strokeWidth={stroke} strokeDasharray={`${Math.max(0, len - 1.5)} ${c}`} strokeDashoffset={-acc} transform={`rotate(-90 ${size / 2} ${size / 2})`}><title>{`${s.label}: ${s.value}`}</title></circle>; acc += len; return el; })}
        </svg>
        <div className="rv-ring-c"><div><div style={{ fontSize: size * 0.2 }}>{center}</div>{sub && <div className="rv-muted" style={{ fontSize: 11, fontWeight: 500 }}>{sub}</div>}</div></div>
      </div>
      <ul className="rv-legend" style={{ flexDirection: 'column', gap: 6 }}>{segments.map((s) => <li key={s.label}><i style={{ background: s.color }} />{s.label} <b>{s.value.toLocaleString()}</b></li>)}</ul>
    </div>
  );
}

export interface TabDef { id: string; label: string; count?: number | string | null; tone?: Tone; dot?: Tone }
export function Tabs({ tabs, active, onChange, label, inCard }: { tabs: TabDef[]; active: string; onChange: (id: string) => void; label: string; inCard?: boolean }) {
  const refs = useRef<Record<string, HTMLButtonElement | null>>({});
  // On narrow screens the tab row scrolls sideways: keep the selected tab in view without moving the page.
  useEffect(() => { const el = refs.current[active]; const box = el?.parentElement; if (el && box && box.scrollWidth > box.clientWidth) box.scrollTo({ left: Math.max(0, el.offsetLeft - 16) }); }, [active]);
  const move = (dir: number) => { const i = tabs.findIndex((t) => t.id === active); const n = tabs[(i + dir + tabs.length) % tabs.length]; onChange(n.id); refs.current[n.id]?.focus(); };
  return (
    <div className={`rv-tabs${inCard ? ' in-card' : ''}`} role="tablist" aria-label={label}>
      {tabs.map((t) => (
        <button key={t.id} ref={(el) => { refs.current[t.id] = el; }} type="button" role="tab" id={`tab-${t.id}`} aria-selected={t.id === active} aria-controls={`panel-${t.id}`} tabIndex={t.id === active ? 0 : -1} className="rv-tab" onClick={() => onChange(t.id)} onKeyDown={(e) => { if (e.key === 'ArrowRight') { e.preventDefault(); move(1); } if (e.key === 'ArrowLeft') { e.preventDefault(); move(-1); } }}>
          {t.dot && <span className={`rv-dot ${t.dot}`} aria-hidden="true" />}{t.label}{t.count != null && <span className={`rv-count${t.tone ? ' ' + t.tone : ''}`}>{t.count}</span>}
        </button>
      ))}
    </div>
  );
}
export function TabPanel({ id, children }: { id: string; children: ReactNode }) { return <div role="tabpanel" id={`panel-${id}`} aria-labelledby={`tab-${id}`} className="rv-stack">{children}</div>; }

export function AccRow({ icon = 'alert-diamond', tone = 'critical', area, title, description, meta, children, defaultOpen }: { icon?: string; tone?: Tone; area: string; title: string; description?: string; meta?: ReactNode; children?: ReactNode; defaultOpen?: boolean }) {
  return (
    <details className="rv-acc" open={defaultOpen}>
      <summary><span className={`rv-chip ${tone}`}><s-icon type={icon as IconName} size="small" /></span><span className="rv-acc-area">{area}</span><span><div className="rv-acc-title">{title}</div>{description && <div className="rv-acc-desc">{description}</div>}</span><span className="rv-acc-meta">{meta}</span><span className="rv-chev" aria-hidden="true"><s-icon type="chevron-down" size="small" /></span></summary>
      <div className="rv-acc-body">{children}</div>
    </details>
  );
}

export function KV({ items }: { items: [string, ReactNode][] }) { return <dl className="rv-kv">{items.flatMap(([k, v], i) => [<dt key={`k${i}`}>{k}</dt>, <dd key={`v${i}`}>{v}</dd>])}</dl>; }

const art = {
  input: <svg viewBox="0 0 240 120" aria-hidden="true"><rect x="12" y="10" width="216" height="100" rx="10" fill="#fff" stroke="#dfe3ee" /><rect x="24" y="22" width="192" height="24" rx="8" fill="#fff" stroke="#303030" strokeWidth="1.5" /><rect x="34" y="31" width="90" height="6" rx="3" fill="#303030" /><circle cx="202" cy="34" r="8" fill="#303030" />{[62, 80, 98].map((y) => <g key={y}><path d={`M30 ${y}l3 -5l3 5l-3 5z`} fill="#5b7cf0" /><rect x="44" y={y - 4} width="120" height="8" rx="4" fill="#cfd9fb" /><rect x="170" y={y - 4} width="26" height="8" rx="4" fill="#e8ebf5" /></g>)}</svg>,
  cluster: <svg viewBox="0 0 240 120" aria-hidden="true"><rect x="12" y="10" width="216" height="100" rx="10" fill="#fff" stroke="#dfe3ee" /><circle cx="120" cy="62" r="24" fill="#dfe4fb" /><text x="120" y="60" textAnchor="middle" fontSize="9" fontWeight="700" fill="#303030">Checks</text><text x="120" y="71" textAnchor="middle" fontSize="8" fill="#616161">31 types</text>{[[58, 38, 9], [70, 90, 12], [176, 40, 11], [186, 86, 8], [44, 66, 6], [200, 62, 6], [96, 26, 5], [150, 98, 6]].map(([x, y, r], i) => <circle key={i} cx={x} cy={y} r={r} fill={i % 2 ? '#e9ecf3' : '#c9d3fa'} />)}</svg>,
  verify: <svg viewBox="0 0 240 120" aria-hidden="true"><rect x="12" y="10" width="216" height="100" rx="10" fill="#fff" stroke="#dfe3ee" /><rect x="26" y="24" width="84" height="8" rx="4" fill="#fbd0cc" /><rect x="26" y="40" width="64" height="8" rx="4" fill="#e9ecf3" /><rect x="130" y="24" width="84" height="8" rx="4" fill="#bfe9d2" /><rect x="130" y="40" width="72" height="8" rx="4" fill="#bfe9d2" /><path d="M112 36h12m-4 -4l4 4l-4 4" stroke="#616161" strokeWidth="1.6" fill="none" strokeLinecap="round" /><rect x="26" y="66" width="188" height="30" rx="8" fill="#f1f8f4" stroke="#bfe9d2" /><circle cx="44" cy="81" r="8" fill="#1f8a5b" /><path d="M40 81l3 3l5 -6" stroke="#fff" strokeWidth="1.8" fill="none" strokeLinecap="round" /><rect x="60" y="77" width="100" height="8" rx="4" fill="#9fd9ba" /></svg>,
};
export function Steps({ items }: { items: { title: string; text: string; art: keyof typeof art }[] }) {
  return <div className="rv-steps">{items.map((s, i) => <div key={i} className="rv-step"><div className="rv-step-art">{art[s.art]}</div><div className="rv-step-t"><div className="rv-step-n">Step {i + 1}</div><div className="rv-strong">{s.title}</div><div className="rv-muted">{s.text}</div></div></div>)}</div>;
}

export function Stepper({ steps, current, done, onSelect, marks }: { steps: { name: string; hint?: string }[]; current: number; done?: boolean; onSelect?: (index: number) => void; marks?: boolean[] }) {
  return (
    <div className="rv-stepper"><div className="rv-stepper-k">STEP {Math.min(current + 1, steps.length)} OF {steps.length}</div>
      <ol>{steps.map((s, i) => { const st = i === current && !done ? 'current' : done || (marks ? marks[i] : i < current) ? 'done' : 'todo'; return <li key={s.name} className={st} aria-current={st === 'current' ? 'step' : undefined}><span className="rv-step-dot"><s-icon type={st === 'done' ? 'check' : st === 'current' ? 'edit' : 'circle'} size="small" /></span><span>{onSelect && st !== 'current' ? <button type="button" className="rv-step-name rv-step-btn" onClick={() => onSelect(i)}>{s.name}</button> : <div className="rv-step-name">{s.name}</div>}{st === 'current' && s.hint && <div className="rv-step-hint">{s.hint}</div>}</span></li>; })}</ol>
    </div>
  );
}
export const WizardArt = () => (
  <svg viewBox="0 0 360 200" aria-hidden="true"><rect x="60" y="48" width="240" height="140" rx="12" fill="#fff" stroke="#e1e4ee" /><rect x="150" y="14" width="60" height="44" rx="12" fill="#fff" stroke="#d8dcf0" /><circle cx="178" cy="34" r="8" fill="none" stroke="#4f6fe8" strokeWidth="2.5" /><path d="M184 40l5 5" stroke="#4f6fe8" strokeWidth="2.5" strokeLinecap="round" /><rect x="84" y="72" width="110" height="9" rx="4.5" fill="#d7ddfb" />{[94, 112, 130, 148, 166].map((y, i) => <rect key={y} x="84" y={y} width={i === 2 ? 110 : 190} height="9" rx="4.5" fill="#eceef4" />)}<path d="M150 118c14 -30 32 -44 50 -52c-6 22 -20 40 -40 50z" fill="#8f7bf2" /><path d="M148 122l12 -22" stroke="#1a1a1a" strokeWidth="2.5" strokeLinecap="round" /></svg>
);

/** Labelled meter row: name, value and a bar. */
export function Meter({ label, value, max = 100, tone = 'info', suffix, hint }: { label: ReactNode; value: number; max?: number; tone?: Tone; suffix?: ReactNode; hint?: ReactNode }) {
  return <div className="rv-meter"><div className="rv-row rv-between" style={{ gap: 8 }}><span className="rv-meter-l">{label}</span><span className="rv-meter-v">{suffix ?? value}</span></div><Bar value={value} max={max} tone={tone} label={`${typeof label === 'string' ? label : ''} ${value} of ${max}`} />{hint && <div className="rv-muted" style={{ fontSize: 12 }}>{hint}</div>}</div>;
}
const badgeTone: Record<Tone, 'critical' | 'warning' | 'caution' | 'success' | 'info' | 'neutral'> = { critical: 'critical', warning: 'warning', caution: 'caution', success: 'success', info: 'info', neutral: 'neutral', accent: 'info' };
/** Status label: a real Polaris badge. */
export function Pill({ tone = 'neutral', children, slot }: { tone?: Tone; children: ReactNode; slot?: string }) { return <s-badge slot={slot as 'accessory' | undefined} tone={badgeTone[tone]}>{children}</s-badge>; }

const noticeIcon: Record<string, string> = { critical: 'alert-diamond', warning: 'alert-triangle', success: 'check-circle', info: 'info', auto: 'info' };
/** Inline notice with the same child conventions as s-banner (paragraphs plus slot="primary-action | secondary-actions"). */
export function Notice({ tone = 'info', heading, children }: { tone?: 'critical' | 'warning' | 'success' | 'info' | 'auto'; heading?: string; children?: ReactNode; slot?: string }) {
  const actions: ReactNode[] = []; const body: ReactNode[] = [];
  Children.toArray(children).forEach((c) => { const slot = isValidElement(c) ? (c.props as { slot?: string }).slot : undefined; if (slot === 'primary-action' || slot === 'secondary-actions') actions.push(cloneElement(c as ReactElement<{ slot?: string }>, { slot: undefined })); else body.push(c); });
  const t = tone === 'auto' ? 'info' : tone;
  return (
    <div className={`rv-notice ${t}`} role={t === 'critical' ? 'alert' : 'status'}>
      <span className={`rv-chip ${t}`}><s-icon type={noticeIcon[t] as IconName} size="small" /></span>
      <div className="rv-notice-t">{heading && <div className="rv-notice-h">{heading}</div>}{body.length > 0 && <div className="rv-notice-b">{body}</div>}</div>
      {actions.length > 0 && <div className="rv-notice-a">{actions}</div>}
    </div>
  );
}
