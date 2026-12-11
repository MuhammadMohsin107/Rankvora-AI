import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ChevronLeft } from 'lucide-react';

/**
 * A page's title, one line saying what the page is, and its actions — the Dashboard's header, used by
 * every page so titles, spacing and button placement cannot differ between them. It lays itself out by
 * the width of its column, so it needs an `@container` ancestor (AppPage and the Dashboard have one).
 */
export default function PageHeader({
  title,
  description,
  actions,
  back,
}: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  /** The page this one belongs to, drawn above the title. */
  back?: { label: string; to: string };
}) {
  return (
    <header className="flex flex-col gap-2.5 @2xl:flex-row @2xl:items-end @2xl:justify-between">
      <div className="min-w-0">
        {back && (
          <Link
            to={back.to}
            className="mb-1 inline-flex items-center gap-0.5 text-[11.5px] font-medium text-surface-500 hover:text-brand-700"
          >
            <ChevronLeft size={13} aria-hidden="true" />
            {back.label}
          </Link>
        )}
        <h1 className="text-[20px] font-semibold tracking-[-0.02em] text-surface-950 [overflow-wrap:anywhere]">{title}</h1>
        {description && <div className="mt-0.5 max-w-[68ch] text-[12px] leading-relaxed text-surface-600">{description}</div>}
      </div>
      {actions && <div className="flex flex-shrink-0 flex-wrap items-center gap-2">{actions}</div>}
    </header>
  );
}
