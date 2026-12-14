import type { ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';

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
    <s-section padding="base">
      <div className="rv-empty flex flex-col items-center text-center">
        <span className={`mb-2.5 flex h-9 w-9 items-center justify-center rounded-lg ${tint}`} aria-hidden="true">
          <Icon size={18} />
        </span>
        <h2 className="rv-h3" style={{ color: '#303030' }}>{title}</h2>
        {children && <div className="mt-1.5 max-w-[60ch] text-[13px] leading-relaxed text-[#616161]">{children}</div>}
        {action && <div className="mt-3 flex flex-wrap justify-center gap-2">{action}</div>}
      </div>
    </s-section>
  );
}
