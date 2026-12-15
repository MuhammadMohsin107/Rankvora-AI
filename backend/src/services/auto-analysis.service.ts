import { eq, sql } from 'drizzle-orm';
import { db } from '../db/client.js';
import { audits, jobs, shopifyConnections, stores } from '../db/schema.js';
import { env } from '../config/env.js';
import { ApiError } from '../middleware/error.js';
import { createAuditJob, STUCK_JOB_ERROR } from './job.service.js';
import { describeError } from '../lib/logger.js';
import { FREQUENCY_DAYS, isAnalysisDue, type ScanWindow } from '../lib/analysisSchedule.js';
import { readOnboardingPreferences } from './onboarding-preferences.service.js';

/**
 * Re-exported so the sweep and everything that reports a schedule share ONE rule. The arithmetic
 * itself lives in lib/analysisSchedule.ts, which has no database of its own — the setup snapshot
 * and the dashboard both need the same answer, and a second copy would be a second schedule.
 */
export { FREQUENCY_DAYS, isAnalysisDue, nextScheduledScanAt, type ScanWindow } from '../lib/analysisSchedule.js';

/**
 * ─── Scheduled re-analysis ───────────────────────────────────────────
 *
 * Runs a store's audit again once its chosen interval has elapsed.
 *
 * THE SETTING ALREADY EXISTED. `stores.auto_analysis` and `stores.analysis_frequency` have been
 * columns since the schema was written, Settings → Analysis has offered the toggle and the
 * frequency dropdown the whole time, and the API has persisted both. Nothing anywhere read them:
 * there was no scheduler, no cron and no interval in the process, so the switch did nothing in
 * either position and "Weekly" described an analysis that never happened. This is what makes it a
 * setting rather than decoration.
 *
 * DUE-NESS IS DERIVED, NOT TRACKED. There is no "last auto-run" column and none is needed — the
 * newest `audits.runAt` for the store IS when it was last analysed, whoever triggered it. So a
 * merchant who presses Refresh on Monday does not also get an automatic run on Tuesday; the clock
 * restarts from the real analysis, not from a separate schedule ticking alongside it.
 *
 * IT REUSES createAuditJob RATHER THAN RUNNING AUDITS ITSELF. That one function already refuses a
 * store with no live Shopify connection, already refuses a second concurrent run, and is already
 * backed by a partial unique index that makes "at most one active job per store" atomic. A
 * scheduler with its own copy of those rules would be a second place for them to drift — and the
 * index means that even two schedulers (a future cluster deployment) cannot double-run a store.
 * Its `userId` argument is the tenancy seam, so the store's own owner is passed: the scheduler
 * gets exactly the access that merchant has, and no more.
 */

/**
 * How many stores whose interval has elapsed one sweep looks at in depth (a settings read each, and a
 * job for those it starts). A sweep is one invocation, and D1 caps the queries of one; the stores
 * not yet due cost nothing beyond the single candidate query, and the due ones go oldest-analysis
 * first, so what a sweep leaves over is reached by the next one rather than never.
 */
const MAX_DUE_STORES_EXAMINED_PER_SWEEP = 100;

/**
 * How long a store whose newest run FAILED is left alone before the sweep tries it again.
 *
 * Due-ness is read from the newest SAVED audit, and a run that fails saves none — so without this a
 * persistently failing store (revoked scope, unreadable catalogue) stays due on every 30-minute tick,
 * pays for a full audit attempt each time and keeps one of the per-sweep slots, starving the stores
 * behind it. A merchant's own Refresh is unaffected; only the scheduler waits.
 */
const FAILED_RUN_BACKOFF_MS = 6 * 60 * 60 * 1000;

// The outer query's store id, written out in full: inside a subquery Drizzle prints a bare "id", which SQLite
// resolves to the SUBQUERY's own table, not to the store being asked about.
const OUTER_STORE_ID = sql.raw('"stores"."id"');

export interface AutoAnalysisSweep {
  /** Stores with auto-analysis switched on. */
  considered: number;
  /** Runs actually queued this sweep. */
  started: number;
  /** Due, but skipped — no connection, a run already in flight, or the per-sweep cap. */
  skipped: number;
}

/**
 * Queues a run for every store whose interval has elapsed.
 *
 * NEVER THROWS. It is called from a timer with no caller to return an error to, and one store's
 * problem must not stop the rest of the sweep or kill the interval.
 */
export async function runDueAutoAnalyses(now: Date = new Date()): Promise<AutoAnalysisSweep> {
  const sweep: AutoAnalysisSweep = { considered: 0, started: 0, skipped: 0 };

  // ONE query for every opted-in store, carrying what the checks below need — the newest REAL audit
  // ('engine' only: a seeded development fixture is not an analysis of this store, and letting one
  // count would hold off the real audit the merchant is waiting for) and whether a live Shopify
  // connection exists. Asking per store cost three queries each, even for a store nowhere near due.
  let candidates: Array<{ store: typeof stores.$inferSelect; lastRunAt: Date | null; connected: boolean; lastAttemptAt: Date | null; lastAttemptFailed: boolean }>;
  try {
    const rows = await db
      .select({
        store: stores,
        lastRunAt: sql<Date | null>`(SELECT MAX(${audits.runAt}) FROM ${audits} WHERE ${audits.storeId} = ${OUTER_STORE_ID} AND ${audits.source} = 'engine')`.mapWith(audits.runAt),
        // The newest audit job of any outcome, and whether that newest one FAILED: an ATTEMPT, which a failed run
        // is and a saved audit is not. A run the stuck-job sweep closed does not count as a failure: it died with
        // its process or Workflow, which says nothing about the store, and the freed store is re-queued the same
        // tick. jobs_store_created_idx serves both.
        lastAttemptAt: sql<Date | null>`(SELECT MAX(${jobs.createdAt}) FROM ${jobs} WHERE ${jobs.storeId} = ${OUTER_STORE_ID} AND ${jobs.type} = 'audit_run')`.mapWith(jobs.createdAt),
        lastAttemptFailed: sql<number>`(SELECT j.status = 'failed' AND COALESCE(j.error, '') <> ${STUCK_JOB_ERROR} FROM jobs j WHERE j.id = (SELECT MAX(j2.id) FROM jobs j2 WHERE j2.store_id = ${OUTER_STORE_ID} AND j2.type = 'audit_run'))`,
        connected: sql<number>`EXISTS (SELECT 1 FROM ${shopifyConnections} WHERE ${shopifyConnections.storeId} = ${OUTER_STORE_ID} AND ${shopifyConnections.uninstalledAt} IS NULL)`,
      })
      .from(stores)
      .where(eq(stores.autoAnalysis, true));
    candidates = rows.map((row) => ({ store: row.store, lastRunAt: row.lastRunAt ?? null,
      connected: Boolean(row.connected),
      lastAttemptAt: row.lastAttemptAt ?? null,
      lastAttemptFailed: Boolean(row.lastAttemptFailed),
    }));
  } catch (error) {
    console.warn(`[scorelo-auto] could not read stores: ${describeError(error)}`);
    return sweep;
  }

  sweep.considered = candidates.length;

  // Least recently attempted first (never attempted leads), so a tick that cannot reach every store
  // always reaches the ones that have waited longest — and a store whose runs keep failing, which
  // saves no audit, falls behind the ones that have not been tried instead of keeping the front.
  const attemptedAt = (c: (typeof candidates)[number]) => Math.max(c.lastRunAt?.getTime() ?? -Infinity, c.lastAttemptAt?.getTime() ?? -Infinity);
  candidates.sort((a, b) => attemptedAt(a) - attemptedAt(b) || a.store.id - b.store.id);

  let examined = 0;
  for (const { store, lastRunAt, connected, lastAttemptAt, lastAttemptFailed } of candidates) {
    try {
      if (!FREQUENCY_DAYS[store.analysisFrequency]) {
        console.warn(`[scorelo-auto] store ${store.id} has an unknown analysis frequency "${store.analysisFrequency}" — skipped`);
        sweep.skipped += 1;
        continue;
      }

      // A disconnected store can never produce an audit, and queueing one would only make a job the
      // worker is guaranteed to fail.
      if (!connected) {
        sweep.skipped += 1;
        continue;
      }

      const latest = lastRunAt ? { runAt: lastRunAt } : undefined;

      // The interval alone, decided here with no query: the preferred hour below can only delay a
      // store this says is due, never make one due. A store that is not due costs nothing more.
      if (!isAnalysisDue(latest?.runAt ?? null, store.analysisFrequency, now)) continue;
      // Its newest run failed a moment ago: wait out the back-off rather than retry on every tick.
      if (lastAttemptFailed && lastAttemptAt && now.getTime() - lastAttemptAt.getTime() < FAILED_RUN_BACKOFF_MS) continue;
      if (examined >= MAX_DUE_STORES_EXAMINED_PER_SWEEP) continue;
      examined += 1;

      /**
       * The merchant's chosen scan hour, in their store's own timezone.
       *
       * Read per store rather than joined, because it lives in the per-store settings row
       * (services/onboarding-preferences.service.ts) — one small indexed read per candidate, and
       * only for stores that already have scheduling switched on. A store that chose no hour gets
       * exactly the behaviour it had before: due is due.
       */
      const preferences = await readOnboardingPreferences(store.id);
      const window: ScanWindow = {
        // 'Unspecified' is what the schema holds when Shopify never reported a zone; UTC is then
        // the honest basis rather than the server's own local time.
        timeZone: store.timezone && store.timezone !== 'Unspecified' ? store.timezone : null,
        preferredHour: preferences.preferredScanHour,
      };

      if (!isAnalysisDue(latest?.runAt ?? null, store.analysisFrequency, now, window)) continue;

      // Counted only against stores that are actually DUE, so the cap throttles real work rather
      // than being spent on stores that needed nothing. Whatever it defers stays due and is
      // picked up by the next sweep.
      if (sweep.started >= env.autoAnalysisMaxPerSweep) {
        sweep.skipped += 1;
        continue;
      }

      await createAuditJob(store.ownerId, store.id);
      sweep.started += 1;
      console.log(
        `[scorelo-auto] queued ${store.analysisFrequency.toLowerCase()} re-analysis for store ${store.id} `
        + `(last analysed ${latest ? latest.runAt.toISOString() : 'never'}`
        + `${window.preferredHour !== null ? `, preferred hour ${window.preferredHour} ${window.timeZone ?? 'UTC'}` : ''})`,
      );
    } catch (error) {
      // AUDIT_RUN_IN_PROGRESS is the expected case when a merchant pressed Refresh moments ago,
      // or a previous sweep's run is still going. Not a fault, and not worth a warning.
      if (error instanceof ApiError && error.code === 'AUDIT_RUN_IN_PROGRESS') {
        sweep.skipped += 1;
        continue;
      }
      sweep.skipped += 1;
      console.warn(`[scorelo-auto] store ${store.id} skipped: ${describeError(error)}`);
    }
  }

  return sweep;
}

let timer: NodeJS.Timeout | null = null;

/**
 * Starts the sweep timer. Safe to call once at boot; calling it twice is a no-op.
 *
 * The first sweep is deliberately delayed rather than run at startup. A deploy restarts the
 * process, and a restart is not a reason to analyse every store — without the delay, redeploying
 * three times in an afternoon would trigger three rounds of audits.
 */
export function startAutoAnalysisScheduler(): void {
  if (!env.autoAnalysisEnabled) {
    console.log('[scorelo-auto] scheduled re-analysis is disabled (AUTO_ANALYSIS_ENABLED=false)');
    return;
  }
  if (timer) return;

  const sweep = () => {
    void runDueAutoAnalyses()
      .then((result) => {
        // Logged only when it did something. A quiet scheduler should be quiet in the logs.
        if (result.started > 0) {
          console.log(`[scorelo-auto] sweep queued ${result.started} run(s) across ${result.considered} store(s)`);
        }
      })
      .catch((error) => console.warn(`[scorelo-auto] sweep failed: ${describeError(error)}`));
  };

  // unref'd, like the interval below: a graceful stop must not wait out the first-sweep delay.
  setTimeout(sweep, env.autoAnalysisStartDelayMs).unref();
  timer = setInterval(sweep, env.autoAnalysisIntervalMs);
  // Never hold the process open for a timer. Without this a shutdown waits on the next sweep.
  timer.unref();

  console.log(
    `[scorelo-auto] scheduled re-analysis active — sweeping every ${Math.round(env.autoAnalysisIntervalMs / 60_000)} min, `
    + `max ${env.autoAnalysisMaxPerSweep} run(s) per sweep`,
  );
}
