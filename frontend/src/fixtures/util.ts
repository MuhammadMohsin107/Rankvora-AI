// Deterministic helpers so the fixtures are stable between reloads.
// Fixture clock: captured when the fixtures are built, so relative dates stay sensible.
export const NOW = new Date().toISOString();

export function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function daysAgo(n: number, base = NOW): string {
  const d = new Date(base);
  d.setUTCDate(d.getUTCDate() - n);
  return d.toISOString();
}
export function hoursAgo(n: number, base = NOW): string {
  return new Date(new Date(base).getTime() - n * 3600_000).toISOString();
}
export function minutesAgo(n: number, base = NOW): string {
  return new Date(new Date(base).getTime() - n * 60_000).toISOString();
}
export function isoDate(iso: string): string { return iso.slice(0, 10); }

export function thumb(color: string, label: string, shape: 'table' | 'sofa' | 'shelf' | 'lamp' | 'throw' | 'chair' | 'box' = 'box'): string {
  const shapes: Record<string, string> = {
    table: '<rect x="14" y="30" width="52" height="8" rx="2" fill="#fff" opacity=".9"/><rect x="20" y="38" width="5" height="18"/><rect x="55" y="38" width="5" height="18"/>',
    sofa: '<rect x="12" y="34" width="56" height="18" rx="4" fill="#fff" opacity=".9"/><rect x="8" y="28" width="10" height="24" rx="3"/><rect x="62" y="28" width="10" height="24" rx="3"/>',
    shelf: '<rect x="20" y="16" width="40" height="48" rx="2" fill="#fff" opacity=".9"/><rect x="24" y="30" width="32" height="3"/><rect x="24" y="44" width="32" height="3"/>',
    lamp: '<path d="M28 20h24l6 18H22z" fill="#fff" opacity=".9"/><rect x="38" y="38" width="4" height="18"/><rect x="30" y="56" width="20" height="4" rx="2"/>',
    throw: '<path d="M16 26q24-10 48 0v26q-24 10-48 0z" fill="#fff" opacity=".9"/><path d="M16 36q24-10 48 0" stroke="currentColor" stroke-width="2" fill="none"/>',
    chair: '<rect x="24" y="16" width="32" height="24" rx="4" fill="#fff" opacity=".9"/><rect x="20" y="40" width="40" height="8" rx="2" fill="#fff"/><rect x="24" y="48" width="4" height="14"/><rect x="52" y="48" width="4" height="14"/>',
    box: '<rect x="20" y="20" width="40" height="40" rx="6" fill="#fff" opacity=".9"/>',
  };
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 80 80" role="img" aria-label="${label}"><rect width="80" height="80" rx="8" fill="${color}"/><g fill="${color}" style="color:${color}">${shapes[shape]}</g></svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

export function fmtDate(iso: string | null | undefined, opts: Intl.DateTimeFormatOptions = { month: 'short', day: 'numeric', year: 'numeric' }): string {
  if (!iso) return '—';
  return new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', ...opts }).format(new Date(iso));
}
export function fmtDateTime(iso: string | null | undefined): string {
  return fmtDate(iso, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' });
}
export function fmtRelative(iso: string | null | undefined, now = new Date().toISOString()): string {
  if (!iso) return '—';
  const diff = new Date(now).getTime() - new Date(iso).getTime();
  const m = Math.round(diff / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} hr ago`;
  const d = Math.round(h / 24);
  if (d < 14) return `${d} day${d === 1 ? '' : 's'} ago`;
  return fmtDate(iso);
}
export function fmtMoney(n: number, currency = 'USD'): string {
  return new Intl.NumberFormat('en-US', { style: 'currency', currency, maximumFractionDigits: 0 }).format(n);
}
/** A price in the store's own currency, with cents only when there are some. An unknown currency code is shown as written, not swapped for dollars. */
export function fmtPrice(n: number, currency: string): string {
  try { return new Intl.NumberFormat('en-US', { style: 'currency', currency, minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 }).format(n); } catch { return `${currency} ${n}`; }
}
export function fmtNum(n: number): string { return new Intl.NumberFormat('en-US').format(n); }
export function pct(n: number, d: number): number { return d === 0 ? 0 : Math.round((n / d) * 100); }
export function uid(prefix: string): string { return `${prefix}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`; }
export function slug(s: string): string { return s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, ''); }
