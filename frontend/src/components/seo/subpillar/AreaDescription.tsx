/**
 * The line under an area's title: what the area looks at, and — once there are results — when the
 * audit behind them ran.
 */
export default function AreaDescription({ about, lastAnalyzed, demo = false }: { about: string; lastAnalyzed?: string; demo?: boolean }) {
  return (
    <>
      {about && (/[.!?]$/.test(about) ? about : `${about}.`)}
      {lastAnalyzed && (
        <>
          {about && ' '}
          {/* Kept together, so a narrow header never breaks the date in two. */}
          <span className="whitespace-nowrap">Last analyzed <span className="font-medium text-surface-800">{lastAnalyzed}</span>.</span>
        </>
      )}
      {/* A seeded fixture is never passed off as a measurement of the merchant's store. */}
      {demo && (
        <span className="ml-1.5 inline-flex items-center rounded-md bg-warning-50 px-1.5 py-0.5 text-[10.5px] font-semibold text-warning-700">
          Demo data
        </span>
      )}
    </>
  );
}
