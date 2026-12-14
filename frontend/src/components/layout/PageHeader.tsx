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
    <header className="rv-pagehead">
      <div className="min-w-0">
        {back && (
          <Link
            to={back.to}
            className="mb-1 inline-flex items-center gap-0.5 text-[12px] font-medium text-[#616161] hover:text-[#303030]"
          >
            <ChevronLeft size={13} aria-hidden="true" />
            {back.label}
          </Link>
        )}
        <h1>{title}</h1>
        {description && <p>{description}</p>}
      </div>
      {actions && <div className="rv-actions">{actions}</div>}
    </header>
  );
}
