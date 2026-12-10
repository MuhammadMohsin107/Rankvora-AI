import { useId, type ReactNode, type Ref } from 'react';
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight } from 'lucide-react';
import { cardClass } from './scoreTone';

/**
 * The card every dashboard section is drawn in: a title, a line under it, an optional action at the
 * right, then the content. One shell, so headings, padding and borders cannot differ between cards.
 */
export default function Panel({
  title,
  subtitle,
  actions,
  children,
  className = '',
  ref,
}: {
  title: string;
  subtitle?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
  ref?: Ref<HTMLElement>;
}) {
  const titleId = useId();
  return (
    <section ref={ref} className={`${cardClass} flex min-w-0 flex-col ${className}`.trim()} aria-labelledby={titleId}>
      <div className="flex flex-shrink-0 flex-wrap items-start justify-between gap-x-3 gap-y-2 px-4 pt-3.5">
        <div className="min-w-0">
          <h2 id={titleId} className="text-[13px] font-semibold tracking-[-0.01em] text-surface-950">{title}</h2>
          {subtitle && <p className="mt-0.5 text-[11.5px] leading-snug text-surface-500">{subtitle}</p>}
        </div>
        {actions}
      </div>
      {children}
    </section>
  );
}

/** A change since the last time, with an arrow and a word — never by colour alone. */
export function DeltaChip({ delta, text, since }: { delta: number; text: string; since?: string }) {
  if (delta === 0) {
    return (
      <span className="inline-flex items-center rounded-md bg-surface-100 px-1.5 py-0.5 text-[10.5px] font-semibold text-surface-600">
        No change{since ? ` ${since}` : ''}
      </span>
    );
  }
  const up = delta > 0;
  const Icon = up ? ArrowUp : ArrowDown;
  return (
    <span className={`inline-flex items-center gap-0.5 rounded-md px-1.5 py-0.5 text-[10.5px] font-semibold tabular-nums ${up ? 'bg-success-50 text-success-700' : 'bg-critical-50 text-critical-700'}`}>
      <Icon size={11} strokeWidth={2.5} aria-hidden="true" />
      <span className="sr-only">{up ? 'Up ' : 'Down '}</span>
      {text}
      {since ? ` ${since}` : ''}
    </span>
  );
}

/** Previous / next for a short table. Nothing is drawn when one page holds everything. */
export function Pager({ page, pages, onChange, label }: { page: number; pages: number; onChange: (page: number) => void; label: string }) {
  if (pages <= 1) return null;
  const button =
    'inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-md border border-surface-200 text-surface-700 transition-colors hover:bg-surface-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 disabled:cursor-default disabled:text-surface-300 disabled:hover:bg-transparent';
  return (
    <div className="flex items-center gap-1">
      <button type="button" className={button} disabled={page <= 0} onClick={() => onChange(page - 1)} aria-label={`Previous page of ${label}`}>
        <ChevronLeft size={14} aria-hidden="true" />
      </button>
      <button type="button" className={button} disabled={page >= pages - 1} onClick={() => onChange(page + 1)} aria-label={`Next page of ${label}`}>
        <ChevronRight size={14} aria-hidden="true" />
      </button>
    </div>
  );
}
