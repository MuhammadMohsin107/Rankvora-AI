import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { TriangleAlert } from 'lucide-react';
import { routeFor } from '../../data/dashboard/dashboard.repository';
import type { PillarKey } from '../../data/dashboard/dashboard.types';
import type { ReportIssue } from '../../data/reports.repository';
import { Pager } from '../dashboard/Panel';
import { cardClass, severityTone } from '../dashboard/scoreTone';
import { STATUS_LABEL, STATUS_TONE } from '../fix-center/model';
import EmptyState from '../layout/EmptyState';
import Badge from '../polaris/Badge';
import Button from '../polaris/Button';
import { affectedText, areaName, pillarName } from './format';

const PAGE_SIZE = 8;

/** Issues as a list, a page at a time, each with its severity and status in words and a way to its area. */
export function IssueList<T extends ReportIssue>({ issues, empty, note }: { issues: T[]; empty: string; note?: (issue: T) => string | null }) {
  const [page, setPage] = useState(0);
  const pages = Math.max(1, Math.ceil(issues.length / PAGE_SIZE));
  const current = Math.min(page, pages - 1);

  if (issues.length === 0) return <p className="py-6 text-center text-[12px] text-surface-500">{empty}</p>;

  return (
    <div>
      <ul>
        {issues.slice(current * PAGE_SIZE, (current + 1) * PAGE_SIZE).map((issue) => {
          const tone = severityTone[issue.severity] ?? severityTone.low;
          const extra = note?.(issue);
          return (
            <li key={issue.id} className="flex items-start gap-2.5 border-b border-surface-200/60 py-2 last:border-0">
              <span className={`mt-px flex-shrink-0 rounded px-1.5 py-px text-[10px] font-semibold ${tone.chip}`}>{tone.label}</span>
              <div className="min-w-0 flex-1">
                <p className="break-words text-[12px] font-medium text-surface-900">{issue.title}</p>
                <p className="mt-0.5 text-[11px] text-surface-500">
                  <Link to={routeFor(issue.pillar as PillarKey, issue.subPillar)} className="text-brand-700 hover:underline">
                    {areaName(issue.pillar, issue.subPillar)}
                  </Link>
                  {` · ${pillarName(issue.pillar)} · ${affectedText(issue)}`}
                </p>
                {extra && <p className="mt-0.5 text-[11px] text-surface-500">{extra}</p>}
              </div>
              <div className="flex-shrink-0">
                <Badge tone={STATUS_TONE[issue.status]}>{STATUS_LABEL[issue.status]}</Badge>
              </div>
            </li>
          );
        })}
      </ul>
      <div className="flex items-center justify-end gap-2 pt-2">
        {pages > 1 && <p className="text-[11px] tabular-nums text-surface-500" aria-live="polite">Page {current + 1} of {pages}</p>}
        <Pager page={current} pages={pages} onChange={setPage} label="issues" />
      </div>
    </div>
  );
}

/**
 * A long table inside a card: it scrolls within a set height, its column names staying at the top, so a
 * report is not many screens tall. Focusable, so the keyboard can scroll it.
 */
export function TableScroll({ label, className = '', children }: { label: string; className?: string; children: ReactNode }) {
  return (
    <div
      role="region"
      aria-label={label}
      // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- a scrollable region must be focusable so a keyboard can scroll it
      tabIndex={0}
      className={`min-w-0 overflow-auto px-4 [scrollbar-color:var(--c-surface-300)_transparent] [scrollbar-width:thin] focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-500 [&_thead_th]:sticky [&_thead_th]:top-0 [&_thead_th]:z-10 [&_thead_th]:bg-surface-0 [&_thead_th]:shadow-[inset_0_-1px_0_var(--c-surface-200)] ${className}`}
    >
      {children}
    </div>
  );
}

/** The report area while it is being read. */
export function ReportSkeleton({ label }: { label: string }) {
  return (
    <div className={`${cardClass} space-y-3 p-4`} role="status" aria-busy="true" aria-label={label}>
      <div className="skeleton h-4 w-40" />
      <div className="skeleton h-24 w-full rounded-lg" />
      <div className="skeleton h-3 w-full" />
      <div className="skeleton h-3 w-2/3" />
    </div>
  );
}

/** Something could not be read: what the server said, and a way to try again or somewhere else. */
export function ReportError({ heading, error, onRetry, children }: { heading: string; error: Error; onRetry: () => void; children?: ReactNode }) {
  return (
    <div role="alert">
      <EmptyState
        icon={TriangleAlert}
        tone="critical"
        title={heading}
        action={(
          <>
            <Button variant="secondary" onClick={onRetry}>Try again</Button>
            {children}
          </>
        )}
      >
        {error.message}
      </EmptyState>
    </div>
  );
}
