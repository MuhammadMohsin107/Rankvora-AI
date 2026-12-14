import type { ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';

/**
 * One figure: a tinted icon and its name, the number, and a line saying what the number is of. A tile
 * that is also a list or a filter elsewhere is a button to it; `selected` marks the active filter.
 *
 * Icon tints used across the app: `bg-viz-critical/10 text-viz-critical-ink` (and the same pattern
 * with `high`, `medium`, `low`, `good`, `excellent`), or `bg-brand-50 text-brand-700`.
 */
export default function StatTile({
  icon: Icon,
  iconClass,
  label,
  value,
  caption,
  onClick,
  selected,
}: {
  icon: LucideIcon;
  iconClass: string;
  label: ReactNode;
  value: ReactNode;
  caption?: ReactNode;
  onClick?: () => void;
  selected?: boolean;
}) {
  const body = (
    <div className="rv-stat">
      <div className="rv-stat-top">
        <span className={`rv-chip ${iconClass}`} aria-hidden="true">
          <Icon size={13} />
        </span>
        <span className="min-w-0 truncate">{label}</span>
      </div>
      <div className="rv-stat-val">
        <span>{value}</span>
      </div>
      {caption && <div className="rv-stat-sub">{caption}</div>}
    </div>
  );
  if (!onClick) {
    return (
      <s-box padding="base" borderWidth="base" borderRadius="base" background="base">
        {body}
      </s-box>
    );
  }
  return (
    <s-clickable
      padding="base"
      borderWidth="base"
      borderRadius="base"
      background="base"
      aria-pressed={selected}
      onClick={onClick}
    >
      {body}
    </s-clickable>
  );
}
