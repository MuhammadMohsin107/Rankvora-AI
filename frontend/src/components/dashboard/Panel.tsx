import { useId, type ReactNode, type Ref } from 'react';
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight } from 'lucide-react';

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
    <s-section
      ref={ref as Ref<HTMLElementTagNameMap['s-section']>}
      padding="base"
      accessibilityLabel={title}
    >
      <section className={`rv-card-in ${className}`.trim()} aria-labelledby={titleId}>
        <div className="rv-card-h">
          <div className="rv-card-t">
            <h2 id={titleId} className="m-0 text-[14px] font-semibold text-[#303030]">{title}</h2>
            {subtitle && <s-text color="subdued">{subtitle}</s-text>}
          </div>
          {actions && <div className="rv-card-tools">{actions}</div>}
        </div>
        <div className="rv-card-b flex min-h-0 flex-1 flex-col">{children}</div>
      </section>
    </s-section>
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
