import { pillarOrder } from '../../data/pillarMeta';
import { cardClass } from './scoreTone';

/**
 * The dashboard while it loads: the same column, cards and rough heights as the page, so nothing jumps
 * when the data arrives.
 */
export default function DashboardSkeleton() {
  return (
    <div className="dashboard-shell @container space-y-3" aria-busy="true" aria-label="Loading dashboard">
      <div className="space-y-1.5">
        <div className="skeleton h-6 w-40" />
        <div className="skeleton h-3.5 w-full max-w-lg" />
      </div>

      {/* Score hero */}
      <div className={`${cardClass} grid gap-4 p-4 @3xl:grid-cols-[5fr_7fr]`}>
        <div className="flex flex-col items-center gap-2.5">
          <div className="skeleton h-[112px] w-[220px] rounded-t-full" />
          <div className="skeleton h-4 w-36" />
          <div className="skeleton h-3 w-48" />
          <div className="skeleton h-7 w-28 rounded-lg" />
        </div>
        <div className="@container space-y-3">
          <div className="grid grid-cols-2 gap-2 @sm:grid-cols-3 @lg:grid-cols-4">
            {Array.from({ length: 6 }).map((_, index) => (
              <div key={index} className="skeleton h-[76px] rounded-lg" />
            ))}
          </div>
          <div className="skeleton h-2 w-full rounded-full" />
          <div className="skeleton h-3 w-56" />
        </div>
      </div>

      {/* One placeholder per pillar the customer can see. */}
      <div className="grid grid-cols-1 gap-3 @md:grid-cols-2 @4xl:grid-cols-4">
        {pillarOrder.map((key) => (
          <div key={key} className={`${cardClass} space-y-3 p-3.5`}>
            <div className="skeleton h-4 w-24" />
            <div className="skeleton h-16 w-16 rounded-full" />
            <div className="skeleton h-1.5 w-full rounded-full" />
          </div>
        ))}
      </div>

      <div className="grid grid-cols-1 gap-3 @4xl:grid-cols-3">
        <div className={`${cardClass} space-y-3 p-4 @4xl:col-span-2`}>
          <div className="skeleton h-4 w-32" />
          <div className="skeleton h-[224px] w-full rounded-lg" />
        </div>
        <div className={`${cardClass} space-y-3 p-4`}>
          <div className="skeleton h-4 w-40" />
          <div className="skeleton mx-auto h-[120px] w-[120px] rounded-full" />
          <div className="skeleton h-3 w-full" />
          <div className="skeleton h-3 w-full" />
        </div>
      </div>

      <div className={`${cardClass} space-y-3 p-4`}>
        <div className="skeleton h-4 w-24" />
        <div className="grid grid-cols-1 gap-2.5 @md:grid-cols-2 @4xl:grid-cols-4">
          {Array.from({ length: 4 }).map((_, index) => (
            <div key={index} className="skeleton h-24 rounded-lg" />
          ))}
        </div>
      </div>
    </div>
  );
}
