import type { ReactNode } from 'react';
import type { OptionDef } from '../state/rules';

/**
 * A block of settings in a fixed order: dropdowns first, side by side, then every toggle on a line of its own.
 * `before` is for an extra dropdown that belongs with the others (for example the connected property).
 */
export function OptionFields({ defs, values, onChange, before }: { defs: OptionDef[]; values: Record<string, string | boolean>; onChange: (id: string, value: string | boolean) => void; before?: ReactNode }) {
  const selects = defs.filter((o) => o.type === 'select'); const toggles = defs.filter((o) => o.type === 'switch');
  if (!selects.length && !toggles.length && !before) return null;
  return (
    <div className="rv-optset">
      {(before || selects.length > 0) && <div className="rv-opt-grid">{before}{selects.map((o) => <s-select key={o.id} label={o.label} value={String(values[o.id])} onChange={(e) => onChange(o.id, e.currentTarget.value)}>{o.choices!.map(([v, l]) => <s-option key={v} value={v}>{l}</s-option>)}</s-select>)}</div>}
      {toggles.length > 0 && <ul className="rv-toggles">{toggles.map((o) => <li key={o.id}><s-switch label={o.label} details={o.details} checked={!!values[o.id]} onChange={(e) => onChange(o.id, e.currentTarget.checked)} /></li>)}</ul>}
    </div>
  );
}
