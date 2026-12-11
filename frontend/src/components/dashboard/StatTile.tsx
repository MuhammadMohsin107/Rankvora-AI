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
    <>
      <span className="flex items-center gap-1.5">
        <span className={`flex h-5 w-5 flex-shrink-0 items-center justify-center rounded-md ${iconClass}`} aria-hidden="true">
          <Icon size={12} />
        </span>
        <span className="min-w-0 text-[11px] font-medium leading-tight text-surface-600">{label}</span>
      </span>
      <span className="mt-1.5 block text-[22px] font-semibold leading-none tracking-[-0.02em] text-surface-950 tabular-nums">{value}</span>
      {caption && <span className="mt-1 block text-[10.5px] leading-snug text-surface-500">{caption}</span>}
    </>
  );
  const shell = `flex min-w-0 flex-col rounded-lg border bg-surface-0 px-2.5 py-2 text-left ${selected ? 'border-brand-500 ring-1 ring-brand-500' : 'border-surface-200'}`;
  if (!onClick) return <div className={shell}>{body}</div>;
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={selected}
      className={`${shell} cursor-pointer transition-colors hover:bg-surface-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 ${selected ? '' : 'hover:border-surface-300'}`}
    >
      {body}
    </button>
  );
}
