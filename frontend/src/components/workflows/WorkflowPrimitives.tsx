import type { ReactNode } from 'react';
import { X } from 'lucide-react';
import Badge, { type BadgeTone } from '../polaris/Badge';

/** A heading above a group of cards, set like the Dashboard's card titles. */
export function SectionHeading({ title, description, action }: { title: string; description?: string; action?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-x-3 gap-y-1.5">
      <div className="min-w-0">
        <h2 className="section-title">{title}</h2>
        {description && <p className="section-subtitle max-w-2xl">{description}</p>}
      </div>
      {action && <div className="flex-shrink-0">{action}</div>}
    </div>
  );
}

/** A figure with its name and one line about it, set like the Dashboard's number tiles. `tone` says what
 * kind of figure it is; the tile itself stays neutral so a count is never read as a verdict. */
export function MetricTile({ label, value, detail }: { label: string; value: string | number; detail?: string; tone?: 'neutral' | 'success' | 'warning' | 'critical' | 'info' }) {
  return (
    <div className="min-w-0 rounded-lg border border-surface-200 bg-surface-0 px-2.5 py-2">
      <p className="truncate text-[11px] font-medium leading-tight text-surface-600">{label}</p>
      <p className="mt-1.5 text-[22px] font-semibold leading-none tracking-[-0.02em] text-surface-950 tabular-nums [overflow-wrap:anywhere]">{value}</p>
      {detail && <p className="mt-1 text-[10.5px] leading-snug text-surface-500">{detail}</p>}
    </div>
  );
}

/** A small status label — Polaris's `<s-badge>`, through components/polaris/Badge.tsx. */
export function StatusBadge({ label, tone = 'neutral' }: { label: string; tone?: BadgeTone }) {
  return <Badge tone={tone}>{label}</Badge>;
}

export function Drawer({ open, title, eyebrow, onClose, children }: { open: boolean; title: string; eyebrow?: string; onClose: () => void; children: ReactNode }) {
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50" role="dialog" aria-modal="true" aria-labelledby="workflow-drawer-title">
      <button className="absolute inset-0 bg-slate-950/30 backdrop-blur-[2px]" onClick={onClose} aria-label="Close details" />
      <aside className="absolute right-0 top-0 flex h-full w-full max-w-xl flex-col border-l border-surface-200 bg-surface-0 shadow-2xl">
        <div className="flex items-start justify-between gap-2 border-b border-surface-200 px-4 py-3">
          <div className="min-w-0">
            {eyebrow && <p className="text-[11px] font-medium text-surface-500">{eyebrow}</p>}
            <h2 id="workflow-drawer-title" className="text-[14px] font-semibold leading-tight tracking-[-0.01em] text-surface-950">{title}</h2>
          </div>
          <button onClick={onClose} className="flex-shrink-0 rounded-md p-1.5 text-surface-400 transition hover:bg-surface-100 hover:text-surface-900" aria-label="Close details"><X size={16} /></button>
        </div>
        <div className="flex-1 overflow-y-auto px-4 py-3">{children}</div>
      </aside>
    </div>
  );
}

/** A button — Polaris's `<s-button>`, through components/polaris/Button.tsx. Primary unless told otherwise. */
export { default as Button } from '../polaris/Button';
