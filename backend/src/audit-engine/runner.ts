import { and, eq, inArray, sql } from 'drizzle-orm';
import type { SQLiteInsertValue } from 'drizzle-orm/sqlite-core';
import { db } from '../db/client.js';
import { groupForD1 } from '../db/limits.js';
import { auditScores, audits, findings, jobs, stores } from '../db/schema.js';
import { checkRegistry } from './index.js';
import { jobFailureMessage } from './job-error.js';
import { scoreOverall, scorePillar } from './scoring.js';
import { resolveStoreDataProvider, StoreDataError, type StoreDataProvider, type StoreSnapshot } from './store-data/index.js';
import type { SnapshotProgress, SnapshotStep } from './store-data/types.js';
import { unavailableResult, type AuditCheck, type PillarKey, type SubPillarResult } from './types.js';
import { notifyAnalysisFailed, notifyAuditOutcome, notifyScoreMovement } from '../services/notification.service.js';
import { runPromptSweep, sweepFailureWarning } from '../services/prompt-tracking.service.js';
import { startAutoLinkScan } from '../services/link-scan.service.js';
import { submitToIndexNowAfterAnalysis } from '../services/indexnow.service.js';
import { startFollowUpAudit } from '../services/reaudit-follow-up.service.js';
import { applyShopifyFacts, factsFromShop } from '../services/store-profile.service.js';
import { findingKey, loadCarriedStatuses } from '../services/finding-carryover.service.js';
import { loadCheckSettings } from '../services/check-settings.service.js';
import { settledPageSpeed, startPageSpeedRefresh, type PageSpeedRefresh } from '../services/pagespeed.service.js';
import { describeError } from '../lib/logger.js';

/** Seams for integration tests to drive the worker without a live Shopify shop.
 * Production always uses the defaults. */
export interface RunnerDeps {
  resolveProvider?: (storeId: number) => Promise<StoreDataProvider>;
  checks?: AuditCheck[];
  /** Calls Google, so a run with a stand-in provider does not start one unless a stand-in is given. */
  refreshPageSpeed?: (storeId: number) => PageSpeedRefresh;
}

const PILLAR_ORDER: PillarKey[] = ['seo', 'content', 'speed', 'ai-discovery'];

/**
 * One audit event: "[scorelo-audit] audit.completed {"jobId":12,"storeId":3,…}". Never includes
 * tokens, secrets or credentials — only ids, counts and describeError text.
 *
 * Failures are written at their level. Every event used to go to stdout as INFO, so "audit.failed"
 * sat in pm2's out log beside the successes and never reached its error log, which is where
 * anyone looking for failures looks. The timestamp is on the line prefix (lib/logger.ts), so the
 * `at` field it replaces is gone.
 */
function log(event: string, fields: Record<string, unknown>, level: 'info' | 'warn' | 'error' = 'info') {
  const line = `[scorelo-audit] ${event} ${JSON.stringify(fields)}`;
  if (level === 'error') console.error(line);
  else if (level === 'warn') console.warn(line);
  else console.log(line);
}

/**
 * Where each step of reading the store sits on the job's 0–100 progress bar.
 *
 * The positions are a fixed scale — a bar needs one — weighted towards the steps that take the
 * time: reading products and loading storefront pages. What is NOT fixed is movement along it.
 * The bar only moves when the provider reports work that has actually happened, and within a step
 * only by a real fraction (products read of the count Shopify reported, pages loaded of pages
 * chosen). A step with no known total sits at its start until it finishes. The stage text beside
 * the bar carries the real counts, so nothing shown is estimated.
 */
const STEP_BANDS: Record<SnapshotStep, [number, number]> = {
  shop: [0, 2],
  products: [2, 40],
  collections: [40, 45],
  pages: [45, 48],
  articles: [48, 51],
  policies: [51, 52],
  theme: [52, 55],
  storefront: [55, 57],
  redirects: [57, 62],
  handles: [62, 67],
  crawl: [67, 88],
};
/** Running the checks, then saving. 100 is written only with status 'succeeded'. */
const CHECKS_BAND: [number, number] = [88, 96];
const SAVING_AT = 97;

/**
 * The fewest milliseconds between two progress writes. The merchant's screen polls every few seconds, so
 * writing after every product page, every crawled page and every check only spent database round trips
 * (each one is a request to D1, and a Worker is allowed a limited number of them) on updates nobody
 * could see. A step change, or the end of a phase, is always written at once.
 */
const PROGRESS_MIN_INTERVAL_MS = 1_500;

/**
 * Writes the job's progress and stage, never moving the bar backwards and skipping writes that
 * would change nothing — or that came too soon after the last one. Capped at 99: only a finished,
 * saved audit is 100.
 *
 * What is held back is not lost: the next write that is allowed carries the latest figures, and
 * `force` (a new step, the start of the checks, saving) goes through whatever the clock says.
 */
function progressWriter(jobId: number) {
  let highest = 0;
  let writtenProgress = -1;
  let writtenStage = '';
  let lastWriteAt = 0;
  return async (progress: number, stage: string, force = false) => {
    highest = Math.max(highest, Math.min(99, Math.round(progress)));
    const text = stage.slice(0, 191);
    if (highest === writtenProgress && text === writtenStage) return;
    const at = Date.now();
    if (!force && at - lastWriteAt < PROGRESS_MIN_INTERVAL_MS) return;
    writtenProgress = highest;
    writtenStage = text;
    lastWriteAt = at;
    await db.update(jobs).set({ progress: highest, stage: text }).where(eq(jobs.id, jobId));
  };
}

/** A check slower than this is logged by name, so a slow one is found in the logs rather than by a merchant waiting. */
const SLOW_CHECK_MS = 2_000;

interface PillarOutcome {
  pillar: PillarKey;
  subPillarResults: SubPillarResult[];
  failedChecks: string[];
}

/**
 * Executes every registered check against one shared snapshot.
 *
 * Failure isolation (master prompt C5): a check that throws is recorded as an `unavailable`
 * result for its own sub-pillar and the run continues. One broken check can never discard an
 * entire audit, and its failure is surfaced honestly rather than scored as a zero.
 */
async function runChecks(
  snapshot: StoreSnapshot,
  jobId: number,
  checks: AuditCheck[],
  onProgress: (done: number, total: number) => Promise<void>,
): Promise<PillarOutcome[]> {
  const byPillar = new Map<PillarKey, PillarOutcome>();
  for (const pillar of PILLAR_ORDER) {
    byPillar.set(pillar, { pillar, subPillarResults: [], failedChecks: [] });
  }

  let done = 0;
  const timings: Array<{ check: string; ms: number }> = [];
  for (const check of checks) {
    const outcome = byPillar.get(check.pillar);
    if (!outcome) continue;

    const startedAt = Date.now();
    try {
      outcome.subPillarResults.push(await check.execute(snapshot));
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unknown check failure';
      log('audit.check_failed', { jobId, checkId: check.id, error: describeError(error) }, 'warn');
      outcome.failedChecks.push(check.id);
      outcome.subPillarResults.push(unavailableResult(check.subPillar, `This check could not complete: ${message}`));
    }

    const ms = Date.now() - startedAt;
    timings.push({ check: check.id, ms });
    if (ms >= SLOW_CHECK_MS) log('audit.slow_check', { jobId, checkId: check.id, ms }, 'warn');

    done += 1;
    await onProgress(done, checks.length);
  }

  const slowest = [...timings].sort((a, b) => b.ms - a.ms).slice(0, 3);
  log('audit.checks_done', { jobId, checks: timings.length, totalMs: timings.reduce((sum, entry) => sum + entry.ms, 0), slowest });

  // Only pillars that actually produced results are persisted — an unimplemented pillar is
  // absent rather than present-with-a-zero, so the UI can show "not yet available".
  return [...byPillar.values()].filter((outcome) => outcome.subPillarResults.length > 0);
}

/**
 * How much of the storefront this run could read, saved with the audit so the dashboard can say
 * "0 pages read, the storefront is password-protected" rather than guess a number. `pagesAttempted`
 * is the pages the crawl requested (loaded plus failed), not a count of the store's URLs.
 */
export function crawlSummary(snapshot: StoreSnapshot): { available: boolean; pagesLoaded: number; pagesAttempted: number; reason: string | null; refusedStatus: number | null } {
  const crawl = snapshot.crawl;
  if (!crawl) return { available: false, pagesLoaded: 0, pagesAttempted: 0, reason: 'disabled', refusedStatus: null };
  // What the storefront actually answered when it said "not now" (429, 503...), so the page can say it.
  const refused = crawl.available ? null : crawl.failures.find((failure) => failure.reason === 'temporarily_refused' && failure.status > 0)?.status ?? null;
  return {
    available: crawl.available,
    pagesLoaded: crawl.pages.length,
    pagesAttempted: crawl.pages.length + crawl.failures.length,
    reason: crawl.available ? null : crawl.unavailableReason ?? 'unreachable',
    refusedStatus: refused,
  };
}

async function persistAudit(storeId: number, outcomes: PillarOutcome[], snapshot: StoreSnapshot, checkCount: number): Promise<number> {
  const pillarScores = outcomes.map((outcome) => scorePillar(outcome.subPillarResults));
  const overall = scoreOverall(pillarScores);

  // The new audit's id, found in SQL. Every score and finding row below is written in the SAME batch
  // as the audit row and refers to it through this: the newest audit of this store, which inside the
  // batch is the row its first statement just wrote. (A batch cannot hand one statement's result to
  // the next in code; and only one audit per store runs at a time — jobs_store_active_unique_idx.)
  const auditId = sql<number>`(SELECT MAX(${audits.id}) FROM ${audits} WHERE ${audits.storeId} = ${storeId})`;

  const scoreRows: SQLiteInsertValue<typeof auditScores>[] = [];
  const findingRows: SQLiteInsertValue<typeof findings>[] = [];
  // An issue the merchant ignored or marked reviewed is the same issue when this audit finds it again.
  const decisions = await loadCarriedStatuses(storeId, snapshot.shop.domain);

  for (const [index, outcome] of outcomes.entries()) {
    const pillarScore = pillarScores[index];
    const measured = outcome.subPillarResults.filter((result) => result.status === 'ok');

    scoreRows.push({
      auditId,
      pillar: outcome.pillar,
      subPillar: null,
      score: pillarScore ?? 0,
      checksTotal: measured.reduce((sum, result) => sum + result.analyzedCount, 0),
      checksPassed: measured.reduce((sum, result) => sum + result.healthyCount, 0),
      details: { status: pillarScore === null ? 'unavailable' : 'ok' },
    });

    for (const result of outcome.subPillarResults) {
      scoreRows.push({
        auditId,
        pillar: outcome.pillar,
        subPillar: result.subPillar,
        score: result.score,
        analyzedCount: result.analyzedCount,
        healthyCount: result.healthyCount,
        details: result.details,
      });

      for (const finding of result.findings) {
        const decision = decisions.get(findingKey({ pillar: outcome.pillar, subPillar: result.subPillar, title: finding.title }));
        findingRows.push({
          status: decision?.status ?? 'open',
          statusChangedAt: decision?.statusChangedAt ?? null,
          auditId,
          pillar: outcome.pillar,
          subPillar: result.subPillar,
          title: finding.title,
          severity: finding.severity,
          resolutionType: finding.resolutionType ?? null,
          affectedCount: finding.affectedCount,
          affectedLabel: finding.affectedLabel,
          // `impact` is not written: no check measures one. See the column in db/schema.ts.
          scoreLift: finding.scoreLift,
          why: finding.why,
          recommendation: finding.recommendation,
          problem: finding.problem,
          evidence: finding.evidence,
          evidenceRows: finding.evidenceRows ?? null,
          details: finding.details,
        });
      }
    }
  }

  // ONE BATCH — D1's transaction: the audit and everything in it are saved together, or nothing is,
  // so a half-written audit can never become the store's latest. Scores and findings go in groups
  // that stay within D1's 100-values-per-statement limit (db/limits.ts), measured from the real
  // statements, rather than one statement per row.
  const scoreGroups = groupForD1(scoreRows, (row) => db.insert(auditScores).values(row).toSQL().params.length);
  const findingGroups = groupForD1(findingRows, (row) => db.insert(findings).values(row).toSQL().params.length);

  const [inserted] = await db.batch([
    db
      .insert(audits)
      .values({
        storeId,
        // audits.overall_score is NOT NULL; when nothing was measurable we store 0 but record
        // overallAvailable:false so consumers can render "unavailable" instead of a fake zero.
        overallScore: overall ?? 0,
        source: 'engine',
        metadata: {
          overallAvailable: overall !== null,
          provider: 'shopify',
          shopDomain: snapshot.shop.domain,
          capturedAt: snapshot.capturedAt.toISOString(),
          coverage: snapshot.coverage,
          crawl: crawlSummary(snapshot),
          scope: snapshot.scope,
          resourceCounts: {
            products: snapshot.products.length,
            collections: snapshot.collections.length,
            pages: snapshot.pages.length,
            articles: snapshot.articles.length,
            policies: snapshot.policies.length,
          },
          // Analysed-vs-available, so a partially-scanned catalogue is never presented as a full
          // scan. `exact: false` means Shopify reported the total as AT_LEAST, not a firm number.
          // `available: null` means the total could not be read — which is "unknown", not "equal
          // to analysed", and the UI must not infer 100% coverage from it.
          coverageDetail: {
            products: {
              analyzed: snapshot.products.length,
              available: snapshot.scope.productsAvailable?.count ?? null,
              exact: snapshot.scope.productsAvailable?.exact ?? null,
              truncated: snapshot.scope.productsTruncated,
            },
            collections: {
              analyzed: snapshot.collections.length,
              available: snapshot.scope.collectionsAvailable?.count ?? null,
              exact: snapshot.scope.collectionsAvailable?.exact ?? null,
              truncated: snapshot.scope.collectionsTruncated,
            },
          },
          snapshotWarnings: snapshot.warnings,
          failedChecks: outcomes.flatMap((outcome) => outcome.failedChecks),
          checksRegistered: checkCount,
          // Where the time went and what Shopify charged for it — measured, never estimated — so a
          // slow audit can be explained from its record alone. Absent when a provider has none.
          ...(snapshot.timings ? { timings: snapshot.timings } : {}),
          ...(snapshot.shopifyApi ? { shopifyApi: snapshot.shopifyApi } : {}),
        },
      })
      .returning({ id: audits.id }),
    ...scoreGroups.map((group) => db.insert(auditScores).values(group)),
    ...findingGroups.map((group) => db.insert(findings).values(group)),
  ]);

  const audit = inserted[0];
  if (!audit) throw new Error('Failed to create audit record');
  return audit.id;
}

/**
 * Runs one audit job end to end and owns its lifecycle (running -> succeeded/failed).
 * Fire-and-forget from job.service.ts, so it must never throw: every exit path writes a
 * terminal job status, ensuring a job is never left stuck in `running`.
 */
export async function runAuditJob(jobId: number, deps: RunnerDeps = {}): Promise<void> {
  const checks = deps.checks ?? checkRegistry;
  const resolveProvider = deps.resolveProvider ?? resolveStoreDataProvider;

  const [job] = await db.select().from(jobs).where(eq(jobs.id, jobId)).limit(1);
  if (!job) return;

  const refreshPageSpeed = deps.refreshPageSpeed ?? (deps.resolveProvider ? undefined : startPageSpeedRefresh);
  let speed: PageSpeedRefresh | undefined;
  // When this run began reading the store: a change made after this moment is one it may have missed.
  const startedAt = new Date();

  try {
    // Claim the job: only a still-queued row may start. Workflow steps are at-least-once and a Workflow can
    // begin after the stuck-job sweep closed its row, so a second execution (or a late one) must find nothing
    // to claim and stop here instead of auditing again or reviving a job already closed as failed.
    const claimed = await db
      .update(jobs)
      .set({ status: 'running', startedAt, progress: 0, stage: 'Starting' })
      .where(and(eq(jobs.id, jobId), eq(jobs.status, 'queued')))
      .returning({ id: jobs.id });
    if (claimed.length === 0) {
      log('audit.not_claimed', { jobId, storeId: job.storeId, status: job.status }, 'warn');
      return;
    }
    const writeProgress = progressWriter(jobId);
    log('audit.started', { jobId, storeId: job.storeId });

    const [store] = await db.select().from(stores).where(eq(stores.id, job.storeId)).limit(1);
    if (!store) throw new Error('Store not found');

    // ── Prompt tracking sample ──
    // One assistant answer per tracked question, recorded BEFORE the snapshot is built so this
    // run's observation is included in what the checks read.
    //
    // WHY IT BELONGS IN THE AUDIT: a mention rate needs several real samples before it means
    // anything (see MIN_SAMPLES), and a merchant is not going to press a button five times.
    // Accruing one sample per audit is what turns the feature from a manual curiosity into a
    // trend, at a cost bounded by the tracked-question cap and the store's own audit frequency.
    //
    // It only ever runs when the merchant has added questions, so the cost is opted into by the
    // act of configuring it. Failure is swallowed into a warning: no assistant being reachable
    // must not cost the merchant their entire audit, and nothing is recorded for a failed call.
    let promptWarning: string | null = null;
    try {
      const sweep = await runPromptSweep(job.storeId);
      // Says which assistant failed and why, not only how many: a count cannot tell one expired key from a rate limit on all of them.
      promptWarning = sweepFailureWarning(sweep.failures);
      if (sweep.checked > 0 || sweep.failures.length > 0) {
        log('audit.prompt_sweep', { jobId, storeId: job.storeId, checked: sweep.checked, mentioned: sweep.mentioned, failed: sweep.failures.length, ...(promptWarning ? { why: promptWarning } : {}) });
      }
    } catch (error) {
      // Thrown only when no AI provider is configured, which the check reports on its own.
      promptWarning = `prompt tracking: ${error instanceof Error ? error.message : 'the sweep did not run'}`;
    }

    // Fetch once, normalize once, reuse across every check (master prompt: PERFORMANCE).
    const provider = await resolveProvider(job.storeId);
    // A PageSpeed reading over a day old is taken again beside the analysis, once the store is known to
    // be connected. It cannot fail the run, and is waited for only briefly before the checks.
    speed = refreshPageSpeed?.(job.storeId);
    let currentStep: SnapshotStep | null = null;
    const snapshot = await provider.buildSnapshot(async (update: SnapshotProgress) => {
      const [start, end] = STEP_BANDS[update.step];
      const stepChanged = update.step !== currentStep;
      currentStep = update.step;
      await writeProgress(start + (end - start) * (update.fraction ?? 0), update.label, stepChanged);
    });
    // Surfaced in audit metadata beside every other non-fatal problem, rather than disappearing.
    if (promptWarning) snapshot.warnings.push(promptWarning);
    // What the merchant set in the pages' Settings panels — the lengths and thresholds checks use.
    snapshot.settings = await loadCheckSettings(job.storeId);

    // The audit just read the shop's identity, so the workspace is kept current from it — never
    // overwriting a value the merchant edited. Best-effort: a failed write here must not cost the
    // merchant the audit they asked for.
    if (snapshot.shop.domain) {
      try {
        await applyShopifyFacts(job.storeId, factsFromShop({
          shopDomain: snapshot.shop.domain,
          name: snapshot.shop.name,
          primaryUrl: snapshot.shop.primaryUrl,
          country: snapshot.shop.country,
          currency: snapshot.shop.currency,
          timezone: snapshot.shop.timezone,
        }, snapshot.capturedAt));
      } catch (error) {
        log('audit.store_profile_failed', { jobId, storeId: job.storeId, error: describeError(error) }, 'warn');
      }
    }
    log('audit.snapshot_built', {
      jobId,
      storeId: job.storeId,
      products: snapshot.products.length,
      collections: snapshot.collections.length,
      pages: snapshot.pages.length,
      articles: snapshot.articles.length,
      warnings: snapshot.warnings.length,
      ...(snapshot.timings ? { timings: snapshot.timings } : {}),
      ...(snapshot.shopifyApi ? { shopifyApi: snapshot.shopifyApi } : {}),
    });

    if (speed) snapshot.pageSpeed = await settledPageSpeed(job.storeId, snapshot.pageSpeed, speed);

    const [checksStart, checksEnd] = CHECKS_BAND;
    const outcomes = await runChecks(snapshot, jobId, checks, async (done, total) => {
      await writeProgress(checksStart + (checksEnd - checksStart) * (total === 0 ? 1 : done / total), `Running checks — ${done} of ${total}`, done === 1);
    });

    await writeProgress(SAVING_AT, 'Saving results', true);
    const auditId = await persistAudit(job.storeId, outcomes, snapshot, checks.length);
    await db.update(jobs).set({ status: 'succeeded', progress: 100, stage: 'Complete', auditId, finishedAt: new Date() }).where(and(eq(jobs.id, jobId), eq(jobs.status, 'running')));
    log('audit.completed', { jobId, storeId: job.storeId, auditId, pillars: outcomes.length });

    // An audit runs in the background and can take minutes; the merchant has usually navigated
    // away by the time it lands. Counts are taken from what was just persisted, so the message
    // states a real result rather than "an audit finished".
    //
    // notifyAuditOutcome keeps ONE live notice per kind: re-running an audit on an unchanged store
    // updates the unread notices already in the bell instead of stacking identical ones, and
    // critical issues are announced only when they are new since the previous audit.
    // A 'not checked' record says the engine could not read something; it is not a problem found in the store (types.ts), so it is no part of the count a merchant is told.
    const allFindings = outcomes.flatMap((outcome) => outcome.subPillarResults.flatMap((result) => result.findings.filter((finding) => !finding.details?.notChecked)));
    const critical = outcomes.flatMap((outcome) =>
      outcome.subPillarResults.flatMap((result) =>
        result.findings
          .filter((finding) => finding.severity === 'critical' && !finding.details?.notChecked)
          .map((finding) => ({ pillar: outcome.pillar, subPillar: result.subPillar, title: finding.title })),
      ),
    );

    await notifyAuditOutcome(job.storeId, {
      auditId,
      pillarCount: outcomes.length,
      findingCount: allFindings.length,
      critical,
    });

    // Compares this audit against the previous one and reports the largest pillar move. Gated by
    // `notifyScoreChanges`. Silent when no pillar moved, so an unchanged store adds nothing here.
    await notifyScoreMovement(job.storeId, auditId);

    // The audit's crawl looks at a sample; the link scan reads the whole store. Started here so its results are
    // waiting on the Internal Links page without anyone pressing a button. It runs on its own — this audit is
    // already complete — and never throws.
    await startAutoLinkScan(job.storeId);

    // Opt-in: pages changed since the last submission are sent to IndexNow. Does nothing unless the
    // merchant switched it on, records what happened, and never throws.
    await submitToIndexNowAfterAnalysis(job.storeId);

    // A fix saved, or an image added, while this analysis was running was probably not read by it (it read
    // the catalogue at its start). When the store changed after it began, one more analysis is started so the
    // score ends up describing the store as it is now. Never throws.
    await startFollowUpAudit(job.storeId, startedAt);
  } catch (error) {
    // The LOG line keeps the whole story ("CODE: message" for a StoreDataError, and for a database failure
    // the SQL and the driver's reason rather than drizzle's message with every bound value in it). The job
    // row is what the merchant reads, so it gets a plain sentence about what to do (job-error.ts).
    const detail = describeError(error);
    await db.update(jobs).set({ status: 'failed', error: jobFailureMessage(error), finishedAt: new Date() }).where(and(eq(jobs.id, jobId), inArray(jobs.status, ['queued', 'running'])));
    log('audit.failed', { jobId, storeId: job.storeId, error: detail }, 'error');

    // A failed audit is silent otherwise: the job row records it, and nothing surfaces that until
    // somebody wonders why their scores never updated. Two causes, two notices — a store-data
    // failure is a connection problem, anything else leaves the previous results standing. See
    // analysisFailedNotice for which type, wording and destination each one gets.
    await notifyAnalysisFailed(job.storeId, error instanceof StoreDataError ? 'store-data' : 'other');
  }

  // The run is already recorded; this only keeps a Workflow alive until a measurement still under way is stored.
  await speed?.done;
}
