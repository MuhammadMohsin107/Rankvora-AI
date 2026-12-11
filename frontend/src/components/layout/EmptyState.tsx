import type { ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import { cardClass } from '../dashboard/scoreTone';

/** A card for a page or section with nothing to show yet, or that could not be read: what it is, why,
 * and what to do about it. */
export default function EmptyState({
  icon: Icon,
  title,
  children,
  action,
  tone = 'brand',
}: {
  icon: LucideIcon;
  title: ReactNode;
  children?: ReactNode;
  action?: ReactNode;
  tone?: 'brand' | 'critical' | 'neutral';
}) {
  const tint = {
    brand: 'bg-brand-50 text-brand-700',
    critical: 'bg-viz-critical/10 text-viz-critical-ink',
    neutral: 'bg-surface-100 text-surface-600',
  }[tone];

  return (
    <div className={`${cardClass} flex flex-col items-center px-4 py-8 text-center`}>
      <span className={`mb-2.5 flex h-9 w-9 items-center justify-center rounded-lg ${tint}`} aria-hidden="true">
        <Icon size={18} />
      </span>
      <h2 className="text-[13px] font-semibold text-surface-950">{title}</h2>
      {children && <div className="mt-1 max-w-md text-[12px] leading-relaxed text-surface-600">{children}</div>}
      {action && <div className="mt-3 flex flex-wrap justify-center gap-2">{action}</div>}
    </div>
  );
}
