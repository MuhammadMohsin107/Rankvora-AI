// Loading / empty / error states shared by the five pillar dashboards.
//
// The empty state is the important one. These pages used to fill their layout with hard-coded
// scores when no audit existed, which read as a real measurement of the merchant's store. An
// unaudited store now says so.

import { AlertCircle, type LucideIcon } from 'lucide-react';
import Button from '../../components/polaris/Button';
import EmptyState from '../layout/EmptyState';
import { cardClass } from '../dashboard/scoreTone';

/** The page while it loads: the same cards in the same places and at about the same heights. */
export function PillarDashboardSkeleton({ title, areas }: { title: string; areas: number }) {
  const areaColumns = areas % 4 !== 0 && areas % 3 === 0 ? '@3xl:grid-cols-3' : '@4xl:grid-cols-4';
  return (
    <div className="space-y-3" aria-busy="true">
      <div className={`${cardClass} grid gap-4 p-4 @3xl:grid-cols-[5fr_7fr]`}>
        <div className="flex flex-col items-center gap-2.5">
          <div className="skeleton h-[112px] w-[220px] max-w-full rounded-t-full" />
          <div className="skeleton h-4 w-36" />
          <div className="skeleton h-3 w-48" />
        </div>
        <div className="flex flex-col justify-center gap-3">
          <div className="grid grid-cols-2 gap-2">
            {Array.from({ length: 4 }).map((_, index) => (
              <div key={index} className="skeleton h-[76px] rounded-lg" />
            ))}
          </div>
          <div className="skeleton h-2 w-full rounded-full" />
        </div>
      </div>

      <div className={`grid grid-cols-1 gap-3 @md:grid-cols-2 ${areaColumns}`}>
        {Array.from({ length: areas }).map((_, index) => (
          <div key={index} className={`${cardClass} space-y-3 p-3.5`}>
            <div className="skeleton h-4 w-28" />
            <div className="skeleton h-16 w-16 rounded-full" />
            <div className="skeleton h-1.5 w-full rounded-full" />
            <div className="skeleton h-3 w-full" />
          </div>
        ))}
      </div>

      <div className="grid grid-cols-1 gap-3 @4xl:grid-cols-3">
        {['@4xl:col-span-2', ''].map((span) => (
          <div key={span} className={`${cardClass} space-y-2.5 p-4 ${span}`}>
            <div className="skeleton h-4 w-32" />
            {Array.from({ length: 4 }).map((_, index) => (
              <div key={index} className="skeleton h-12 w-full rounded-lg" />
            ))}
          </div>
        ))}
      </div>

      <span className="sr-only">Loading {title} analysis…</span>
    </div>
  );
}

/**
 * Shown when the store has no audit for this pillar. Deliberately carries no score, no chart
 * and no placeholder digits — there is nothing measured to show, and saying so is the point.
 */
export function PillarDashboardEmpty({ title, icon }: { title: string; icon: LucideIcon }) {
  return (
    <EmptyState
      icon={icon}
      title={`No ${title} audit yet`}
      action={<Button variant="primary" to="/">Run an audit</Button>}
    />
  );
}

export function PillarDashboardError({ title, onRetry }: { title: string; onRetry: () => void }) {
  return (
    <EmptyState
      icon={AlertCircle}
      tone="critical"
      title={`Unable to load ${title}`}
      action={<Button variant="primary" onClick={onRetry}>Try again</Button>}
    />
  );
}

/** Marks seeded demo fixtures so they can never be mistaken for a measurement of a real store. */
export function SeedDataNotice() {
  return (
    <p className="flex items-start gap-1.5 rounded-lg bg-warning-50 px-2.5 py-1.5 text-[11.5px] text-surface-700">
      <AlertCircle size={13} className="mt-0.5 flex-shrink-0 text-warning-700" aria-hidden="true" />
      <span>
        <span className="font-semibold">Demo data.</span> Not a measurement of your store.
      </span>
    </p>
  );
}
