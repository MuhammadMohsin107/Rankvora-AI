import { eq } from 'drizzle-orm';
import { db } from '../db/client.js';
import { promptQueries } from '../db/schema.js';
import { env } from '../config/env.js';
import { CRITICAL_RATE, HEALTHY_RATE, MIN_SAMPLES } from '../audit-engine/checks/ai-discovery/prompt-tracking.js';
import { ENGINE_IDS, engineOfModel, type EngineId } from '../lib/ai/engines/index.js';
import { ApiError } from '../middleware/error.js';
import { describeEngines, getSelectedEngines, type EngineStatus } from './ai-engines.service.js';
import { MAX_PROMPT_QUERIES } from './ai-discovery.service.js';
import {
  competitorStanding,
  listCompetitors,
  namedIn,
  recordedAnswers,
  type CompetitorStandingRow,
  type RecordedAnswer,
} from './competitor.service.js';
import { runPromptSweep, type PromptSweepResult, type SweepPair } from './prompt-tracking.service.js';
import { withStoreClaim } from './store-document.service.js';

/**
 * ─── Prompt tracking, engine by engine ───────────────────────────────
 * The recorded answers read three ways: each engine's mention rate, a question-by-engine matrix, and a
 * history — plus where each competitor stands in the same answers. Every number is a count of real rows;
 * an engine never asked has a null rate, not a zero.
 */

/** The most engine calls one request from the page makes, and per engine inside it. */
export const RUN_BATCH_MAX = 8;
const RUN_BATCH_PER_ENGINE = 2;

const WEEKLY_THRESHOLD_DAYS = 120;

export interface Rate {
  samples: number;
  mentions: number;
  /** Null when never asked. */
  rate: number | null;
  provisional: boolean;
}

export interface VisibilityCell extends Rate {
  engine: EngineId;
  latest: {
    mentioned: boolean;
    checkedAt: string;
    mentionContext: string | null;
    brandRank: number | null;
    brandsNamed: number | null;
    competitors: string[];
    model: string;
  } | null;
}

export interface Visibility {
  days: number;
  granularity: 'day' | 'week';
  engines: Array<EngineStatus & Rate & { lastCheckedAt: string | null }>;
  questions: Array<{ queryId: number; query: string; brandTerm: string; active: boolean; cells: VisibilityCell[] }>;
  history: Array<{ date: string; engines: Partial<Record<EngineId, { samples: number; mentions: number }>> }>;
  overall: Rate;
  competitors: CompetitorStandingRow[];
  caps: {
    /** Calls in one request from the page. */
    batchSize: number;
    /** Calls one analysis may make; the rest wait for the next one. */
    callsPerAnalysis: number;
    /** Active questions × engines that will be asked: one full round. */
    callsPerRound: number;
    maxQuestions: number;
  };
  minSamples: number;
  healthyRate: number;
  criticalRate: number;
}

function rate(rows: Array<{ mentioned: boolean }>): Rate {
  const mentions = rows.filter((row) => row.mentioned).length;
  return {
    samples: rows.length,
    mentions,
    rate: rows.length > 0 ? mentions / rows.length : null,
    provisional: rows.length < MIN_SAMPLES,
  };
}

const isoDate = (date: Date) => date.toISOString().slice(0, 10);

function weekStart(date: Date): string {
  const copy = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  copy.setUTCDate(copy.getUTCDate() - ((copy.getUTCDay() + 6) % 7));
  return isoDate(copy);
}

export async function getVisibility(storeId: number, days = 90): Promise<Visibility> {
  const window = Math.max(7, Math.min(365, Math.trunc(days) || 90));
  const granularity = window > WEEKLY_THRESHOLD_DAYS ? 'week' : 'day';
  const [selected, queries, rows, competitors] = await Promise.all([
    getSelectedEngines(storeId),
    db.select().from(promptQueries).where(eq(promptQueries.storeId, storeId)).orderBy(promptQueries.id),
    recordedAnswers(storeId, window),
    listCompetitors(storeId),
  ]);

  // Rows arrive newest first, so the first of any group is its latest.
  const byEngine = new Map<EngineId, RecordedAnswer[]>();
  const byCell = new Map<string, RecordedAnswer[]>();
  const buckets = new Map<string, Visibility['history'][number]['engines']>();
  for (const row of rows) {
    const engine = engineOfModel(row.model);
    byEngine.set(engine, [...(byEngine.get(engine) ?? []), row]);
    const cellKey = `${row.queryId}:${engine}`;
    const cell = byCell.get(cellKey);
    if (cell) cell.push(row);
    else byCell.set(cellKey, [row]);

    const date = granularity === 'week' ? weekStart(row.checkedAt) : isoDate(row.checkedAt);
    const bucket = buckets.get(date) ?? {};
    const tally = (bucket[engine] ??= { samples: 0, mentions: 0 });
    tally.samples += 1;
    if (row.mentioned) tally.mentions += 1;
    buckets.set(date, bucket);
  }

  const engines = describeEngines(selected).map((status) => {
    const answers = byEngine.get(status.id) ?? [];
    return { ...status, ...rate(answers), lastCheckedAt: answers[0]?.checkedAt.toISOString() ?? null };
  });
  // The columns of the matrix: every engine the store asks, and any other it has answers from.
  const columns = ENGINE_IDS.filter((id) => engines.some((entry) => entry.id === id && ((entry.selected && entry.configured) || entry.samples > 0)));
  const asked = engines.filter((entry) => entry.selected && entry.configured).length;

  return {
    days: window,
    granularity,
    engines,
    questions: queries.map((query) => ({
      queryId: query.id,
      query: query.query,
      brandTerm: query.brandTerm,
      active: query.active,
      cells: columns.map((engine) => {
        const answers = byCell.get(`${query.id}:${engine}`) ?? [];
        const latest = answers[0];
        return {
          engine,
          ...rate(answers),
          latest: latest
            ? {
                mentioned: latest.mentioned,
                checkedAt: latest.checkedAt.toISOString(),
                mentionContext: latest.mentionContext,
                brandRank: latest.brandRank,
                brandsNamed: latest.brandsNamed,
                competitors: [...(namedIn(latest)?.keys() ?? [])],
                model: latest.model,
              }
            : null,
        };
      }),
    })),
    history: [...buckets.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([date, tallies]) => ({ date, engines: tallies })),
    overall: rate(rows),
    competitors: competitorStanding(rows, competitors),
    caps: {
      batchSize: Math.min(RUN_BATCH_MAX, Math.max(1, asked) * RUN_BATCH_PER_ENGINE),
      callsPerAnalysis: env.promptSweepMaxCalls,
      callsPerRound: queries.filter((query) => query.active).length * asked,
      maxQuestions: MAX_PROMPT_QUERIES,
    },
    minSamples: MIN_SAMPLES,
    healthyRate: HEALTHY_RATE,
    criticalRate: CRITICAL_RATE,
  };
}

// ─── Asking the tracked questions from the page ──────────────────────

/**
 * The store's claim on "its questions are being asked of the assistants right now". It is a stored row,
 * not a variable in this process, because the app runs as several Workers and a double click can land on
 * two of them. Without it a double click, or a second tab, asked the same questions twice: twice the bill
 * (every call is paid for) and two answers recorded for one question.
 *
 * The time limit is only for a check that died without giving the claim back. A check starts no call
 * after its time budget and every call is cut off after `aiSearchTimeoutMs`, so this is a little more
 * than the longest a check can take: one that is still waiting on an assistant never loses its claim.
 *
 * Only this page's run takes it. The sweep itself is shared with the analysis and with the older "check
 * all now" route, and neither of those may be refused because of a click here.
 */
const RUN_CLAIM_KEY = 'visibility-run-lock';
const runClaimTtlMs = () => env.promptSweepBudgetMs + env.aiSearchTimeoutMs + 60_000;

/** Asks exactly these question-and-assistant pairs, for one check per store at a time. */
export function runVisibilityPairs(storeId: number, pairs: SweepPair[]): Promise<PromptSweepResult> {
  return withStoreClaim(
    storeId,
    RUN_CLAIM_KEY,
    runClaimTtlMs(),
    () => new ApiError(409, 'A check is already running for this store. Wait for it to finish.', 'VISIBILITY_RUN_IN_PROGRESS'),
    () => runPromptSweep(storeId, { pairs, maxCalls: pairs.length }),
  );
}
