import { card } from './tone';

/**
 * Loading state — mirrors the live layout (score beside the breakdown, findings, evidence) so
 * nothing shifts on arrival. The title and its line are in the page frame (AppPage).
 */
export default function SubPillarSkeleton() {
  return (
    <div className="space-y-3" aria-busy="true" aria-label="Loading analysis">
      <div className="grid grid-cols-1 gap-3 @4xl:grid-cols-12">
        <div className={`${card} flex flex-col gap-4 p-4 @2xl:flex-row @2xl:items-center @4xl:col-span-7`}>
          <div className="flex flex-col items-center gap-2 @2xl:w-5/12">
            <div className="skeleton h-24 w-44 rounded-t-full" />
            <div className="skeleton h-3.5 w-28" />
            <div className="skeleton h-2.5 w-36" />
          </div>
          <div className="grid flex-1 grid-cols-2 gap-2">
            {Array.from({ length: 4 }).map((_, index) => (
              <div key={index} className="space-y-2 rounded-lg border border-surface-200 px-2.5 py-2.5">
                <div className="skeleton h-2.5 w-20" />
                <div className="skeleton h-5 w-10" />
              </div>
            ))}
          </div>
        </div>

        <div className={`${card} space-y-2 p-4 @4xl:col-span-5`}>
          <div className="skeleton h-3.5 w-32" />
          {Array.from({ length: 3 }).map((_, index) => (
            <div key={index} className="space-y-2 rounded-lg border border-surface-200 px-2.5 py-2.5">
              <div className="skeleton h-2.5 w-24" />
              <div className="skeleton h-1.5 w-full rounded-full" />
            </div>
          ))}
        </div>
      </div>

      <div className={`${card} space-y-2 p-4`}>
        <div className="skeleton h-3.5 w-24" />
        {Array.from({ length: 3 }).map((_, index) => (
          <div key={index} className="flex items-center gap-2.5 rounded-lg border border-surface-200 px-2.5 py-2">
            <div className="skeleton h-7 w-7 rounded-full" />
            <div className="skeleton h-3 w-64 max-w-full" />
          </div>
        ))}
      </div>

      <div className={`${card} p-4`}>
        <div className="skeleton h-3.5 w-36" />
        <div className="mt-3 flex flex-wrap gap-2">
          <div className="skeleton h-7 w-56 max-w-full rounded-md" />
          <div className="skeleton h-7 w-32 rounded-md" />
        </div>
        <div className="mt-3">
          {Array.from({ length: 8 }).map((_, index) => (
            <div key={index} className="flex h-9 items-center gap-4 border-b border-surface-200/60 last:border-0">
              <div className="skeleton h-3 w-40" />
              <div className="skeleton h-3 flex-1" />
              <div className="skeleton h-3 w-8" />
              <div className="skeleton h-3.5 w-16" />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
