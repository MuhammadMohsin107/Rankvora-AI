import { and, eq, max } from 'drizzle-orm';
import { db } from '../db/client.js';
import { onboardingState, promptChecks, promptQueries } from '../db/schema.js';
import { env } from '../config/env.js';
import { anyEngineConfigured, askEngine, engineFailureSentence, engineOfModel, type EngineId } from '../lib/ai/engines/index.js';
import { competitorTerm } from '../lib/competitor-term.js';
import { ApiError } from '../middleware/error.js';
import { activeEngines } from './ai-engines.service.js';

/**
 * ─── Prompt tracking · asking, and recording what came back ──────────
 * The one place a tracked question is actually put to an assistant, and the only writer of
 * `prompt_checks`. A question is asked of every engine the store chose (services/ai-engines.service.ts),
 * with web search where the engine offers it, one row per answer.
 *
 * ─── EVERY ROW IT WRITES IS A REAL ANSWER ────────────────────────────
 * A call that fails writes NOTHING. That matters more than it looks: recording a failed call as
 * `mentioned: false` would quietly convert an outage, a rate limit or an expired key into evidence
 * that the store is never recommended — and it would do so invisibly, because the row would be
 * indistinguishable from a real negative. A failure is reported to the caller and leaves no trace
 * in the data.
 *
 * ─── THE QUESTION IS ASKED WITHOUT STEERING ──────────────────────────
 * The model gets the merchant's question and nothing else: no system prompt, no store name, no
 * hint that a particular shop is of interest. Mentioning the merchant in the prompt would produce
 * the mention being counted, which is the difference between a measurement and a performance.
 *
 * ─── WHAT COUNTS AS A MENTION ────────────────────────────────────────
 * The brand term appearing in the answer, matched on word boundaries so "Arc" does not match
 * "architecture". This is deliberately literal: a model-judged "did this answer really recommend
 * them?" would make the measurement depend on a second non-deterministic call, and two stacked
 * coin flips are not a better instrument than one.
 */

/** Context quoted around a mention, so the merchant sees what counted. */
const CONTEXT_CHARS = 320;

/** The most searches one tracked answer may run. */
const SEARCHES_PER_ANSWER = 3;

/**
 * The competitor names to look for in an answer, derived from the domains the merchant entered
 * during onboarding.
 *
 * ─── WHY DERIVED FROM A DOMAIN AND NOT INVENTED ──────────────────────
 * `onboarding_state.competitor_domains` is the only competitor data this product has, and it is
 * the merchant's own typing. A domain is not a brand name, so the registrable label is taken and
 * its separators turned into spaces: `aurora-coffee.co.uk` is looked for as "aurora coffee".
 *
 * That IS a derivation, and it is the narrowest one available: nothing is guessed from the answer
 * text, no competitor list is fetched from anywhere, and a name that does not appear literally is
 * never counted. Where the derivation is wrong — a company trading under a name unlike its
 * domain — it under-reports, which is the safe direction: a missed competitor understates the
 * merchant's competition, while an invented one would put a company in their market that is not
 * in it.
 *
 * The matched term is stored on every observation, so the merchant can always see which string
 * produced a hit rather than having to trust the derivation.
 */
async function getCompetitorTerms(storeId: number): Promise<string[]> {
  const [row] = await db
    .select({ competitorDomains: onboardingState.competitorDomains })
    .from(onboardingState)
    .where(eq(onboardingState.storeId, storeId))
    .limit(1);

  // `competitor_domains` is a json column, so the driver hands it back as `unknown`. Narrowed here
  // rather than cast: a row written by an older build could hold anything, and a bad value must
  // produce no competitor terms rather than a crash mid-sweep.
  const raw: unknown = row?.competitorDomains;
  const domains: unknown[] = Array.isArray(raw) ? raw : [];

  const terms = domains
    .filter((domain): domain is string => typeof domain === 'string')
    .map(competitorTerm)
    .filter((term): term is string => term !== null);

  return [...new Set(terms)];
}

/**
 * The alternative names the merchant gave their brand in guided setup ("Northstar" for "Northstar
 * Nutrition"), so an answer naming any of them counts as naming the store.
 *
 * Narrowed rather than cast, like the competitor list above: the column is json and a row written
 * by an older build could hold anything. A bad value yields no aliases, never a crash mid-sweep.
 */
async function getBrandAliases(storeId: number): Promise<string[]> {
  const [row] = await db
    .select({ brandedTerms: onboardingState.brandedTerms })
    .from(onboardingState)
    .where(eq(onboardingState.storeId, storeId))
    .limit(1);

  const raw: unknown = row?.brandedTerms;
  const terms: unknown[] = Array.isArray(raw) ? raw : [];
  return [
    ...new Set(
      terms
        .filter((term): term is string => typeof term === 'string')
        .map((term) => term.trim())
        // Two characters cannot identify a brand and would match inside ordinary words.
        .filter((term) => term.length >= 3),
    ),
  ];
}

export interface PromptCheckOutcome {
  queryId: number;
  query: string;
  engine: EngineId;
  mentioned: boolean;
  model: string;
  checkedAt: string;
  /** 1-based ordinal among tracked brands named. Null without a configured comparison set. */
  brandRank: number | null;
  brandsNamed: number | null;
}

export interface PromptSweepResult {
  checked: number;
  mentioned: number;
  /** Answers that could not be got, with why. Never recorded as negative observations. */
  failures: Array<{ queryId: number; query: string; engine: EngineId; detail: string }>;
  /** Question-and-engine pairs left for a later run, because of the call cap or the time budget. */
  skipped: number;
}

/**
 * The note an analysis keeps in its metadata when some answers could not be collected: how many, and why — one
 * clause for each distinct reason, with a count when several answers hit it. `detail` is already a plain sentence
 * naming the assistant ("Claude: Its service had an error."), and the vendor's own text is in the log, so this adds
 * nothing that was not already safe to show. Null when every answer was collected.
 *
 * A bare count ("3 answers could not be collected") cannot tell an expired key on one assistant from a rate limit
 * on all of them, and that is the first thing anybody looking at a thin result asks.
 */
export function sweepFailureWarning(failures: PromptSweepResult['failures']): string | null {
  if (failures.length === 0) return null;
  const counts = new Map<string, number>();
  for (const failure of failures) counts.set(failure.detail, (counts.get(failure.detail) ?? 0) + 1);
  const reasons = [...counts].map(([detail, count]) => (count > 1 ? `${detail} (${count} answers)` : detail));
  const answers = failures.length === 1 ? '1 answer could not be collected and was' : `${failures.length} answers could not be collected and were`;
  return `prompt tracking: ${answers} not recorded. ${reasons.join(' ')}`;
}

export interface SweepPair {
  queryId: number;
  engine: EngineId;
}

export interface SweepOptions {
  /** The most engine calls this run may make. Defaults to PROMPT_SWEEP_MAX_CALLS. */
  maxCalls?: number;
  /** No new call is started after this long. Defaults to PROMPT_SWEEP_BUDGET_MS. */
  budgetMs?: number;
  /** Ask exactly these, instead of every question of every engine. */
  pairs?: SweepPair[];
}

/**
 * Escapes a brand term for use inside a RegExp.
 *
 * The term is merchant-supplied free text and goes straight into a pattern. Without escaping,
 * a perfectly reasonable brand like "M+S" or "Toys (UK)" would either throw or silently match
 * something else entirely — which would be a wrong measurement rather than an error.
 */
function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * The first character offset at which a term appears in an answer, or null.
 *
 * Word boundaries are applied only where the term starts and ends with a word character — a brand
 * written "M&S" or "+Beauty" has no boundary to anchor against, and demanding one would make it
 * unmatchable.
 */
function firstIndexOfTerm(answer: string, term: string): number | null {
  const trimmed = term.trim();
  if (!trimmed) return null;

  const escaped = escapeRegExp(trimmed);
  const leading = /^\w/.test(trimmed) ? '\\b' : '';
  const trailing = /\w$/.test(trimmed) ? '\\b' : '';
  const match = new RegExp(`${leading}${escaped}${trailing}`, 'i').exec(answer);
  return match ? match.index : null;
}

/**
 * Where the brand term appears in an answer, with surrounding context, or null.
 *
 * Kept as its own export because the mention rate is the pillar's primary measurement and several
 * tests pin its behaviour directly.
 */
export function findMention(answer: string, brandTerm: string): string | null {
  const term = brandTerm.trim();
  const index = firstIndexOfTerm(answer, term);
  if (index === null) return null;

  // Quoted verbatim from the answer, trimmed to a readable window around the hit.
  const start = Math.max(0, index - CONTEXT_CHARS / 2);
  const end = Math.min(answer.length, index + term.length + CONTEXT_CHARS / 2);
  const prefix = start > 0 ? '…' : '';
  const suffix = end < answer.length ? '…' : '';
  return `${prefix}${answer.slice(start, end).trim()}${suffix}`;
}

/** One tracked brand found in an answer, and where. */
export interface NamedBrand {
  /** The exact term that matched — the merchant's own string, never one Rankvora AI invented. */
  term: string;
  /** Offset as a fraction of the answer's length, 0 (first character) to 1 (last). */
  position: number;
}

export interface AnswerPlacement {
  /** Quoted context around the store's own brand, or null when it was not named. */
  mentionContext: string | null;
  /** The store's own position, 0-1. Null when it was not named. */
  mentionPosition: number | null;
  /**
   * The store's 1-based ordinal among every tracked brand named in this answer.
   *
   * NULL WHEN NO COMPETITORS ARE CONFIGURED. "1 of 1" is not a rank, it is the absence of a
   * comparison — reporting it as a rank would show every store winning every answer it appears in,
   * which is the most flattering possible lie this feature could tell.
   */
  brandRank: number | null;
  /** How many tracked brands were named. Null for the same reason as brandRank. */
  brandsNamed: number | null;
  /** Competitors named, in the order they appear. Empty = none named; null = none configured. */
  competitorsNamed: NamedBrand[] | null;
}

/**
 * ─── Placement within one answer ─────────────────────────────────────
 *
 * Turns one model answer into the observations the ranking view is built from. Everything here is
 * READ OFF THE ANSWER — an offset, an ordering, a count. Nothing is inferred, scored or weighted.
 *
 * WHY POSITION IS A FRACTION: answers vary wildly in length, so a raw offset of 400 characters is
 * near the top of a long answer and near the bottom of a short one. The fraction is comparable
 * across samples; the offset is not.
 *
 * WHY COMPETITORS ARE ONLY EVER THE MERCHANT'S OWN TERMS: extracting brand names from free prose
 * would invent companies and attribute them to the merchant's market, and nobody — not the
 * merchant, not us — could tell which were real. So a competitor is matched exactly, by the same
 * rule the brand term is, or it is not counted at all.
 *
 * WHAT THIS IS NOT: a ranking in ChatGPT, or in any assistant. It is the store's position among
 * named brands in ONE answer to ONE question, and an assistant's answer is non-deterministic. Only
 * the distribution across many real samples means anything, which is why nothing here returns a
 * score and why the aggregate is always reported with its sample count.
 */
export function placementInAnswer(
  answer: string,
  brandTerm: string,
  competitorTerms: string[],
  brandAliases: string[] = [],
): AnswerPlacement {
  const length = answer.length;

  /**
   * The store is "named" when its brand term OR any alias the merchant gave appears. An assistant
   * writes "Northstar" for "Northstar Nutrition" all the time, and counting only the registered
   * string would under-report every one of those while looking perfectly healthy.
   *
   * ONE term is the store's hit: whichever appears FIRST in the answer. Position and the rank among
   * competitors are read off that single occurrence, so the three numbers still describe one
   * reading of one answer. Every alias is the merchant's own string — nothing is derived.
   */
  let ownTerm = brandTerm;
  let ownIndex = firstIndexOfTerm(answer, brandTerm);
  for (const alias of brandAliases) {
    const term = alias.trim();
    if (!term || term.toLowerCase() === brandTerm.trim().toLowerCase()) continue;
    const index = firstIndexOfTerm(answer, term);
    if (index !== null && (ownIndex === null || index < ownIndex)) {
      ownTerm = term;
      ownIndex = index;
    }
  }
  const mentionContext = ownIndex === null ? null : findMention(answer, ownTerm);

  // Guarded: a zero-length answer would divide by zero and produce NaN, which serialises to null
  // and renders as a blank where a position belongs.
  const toFraction = (index: number): number =>
    length > 0 ? Math.min(1, Math.max(0, index / length)) : 0;

  const configured = competitorTerms.map((term) => term.trim()).filter(Boolean);

  // No competitors configured is a DIFFERENT fact from none being named, and the two are never
  // merged: without a comparison set there is no rank to report.
  if (configured.length === 0) {
    return {
      mentionContext,
      mentionPosition: ownIndex === null ? null : toFraction(ownIndex),
      brandRank: null,
      brandsNamed: null,
      competitorsNamed: null,
    };
  }

  const competitorsNamed: NamedBrand[] = [];
  for (const term of configured) {
    const index = firstIndexOfTerm(answer, term);
    if (index !== null) competitorsNamed.push({ term, position: toFraction(index) });
  }
  competitorsNamed.sort((a, b) => a.position - b.position);

  if (ownIndex === null) {
    // Not named. There is no rank to hold — reporting "last" would assert a placement that was
    // never observed. `brandsNamed` still carries what the answer did name, which is the useful
    // half: the merchant learns who was recommended instead of them.
    return {
      mentionContext: null,
      mentionPosition: null,
      brandRank: null,
      brandsNamed: competitorsNamed.length,
      competitorsNamed,
    };
  }

  const ownPosition = toFraction(ownIndex);
  // 1-based ordinal: how many tracked brands were named ahead of this one, plus itself.
  const ahead = competitorsNamed.filter((competitor) => competitor.position < ownPosition).length;

  return {
    mentionContext,
    mentionPosition: ownPosition,
    brandRank: ahead + 1,
    brandsNamed: competitorsNamed.length + 1,
    competitorsNamed,
  };
}

/**
 * The answer as a reader sees it: the addresses hidden behind markdown links are removed, so a store is
 * not counted as named because its name sits inside a link nobody reads.
 */
export function readableText(answer: string): string {
  return answer.replace(/\]\(https?:\/\/[^)\s]+\)/g, ']');
}

/**
 * Asks one tracked question of one engine and records the answer.
 *
 * `ok: false` when the call failed — the caller decides what to report, and nothing is written.
 */
export async function runPromptCheck(
  storeId: number,
  query: { id: number; query: string; brandTerm: string },
  engine: EngineId,
  competitorTerms: string[] = [],
  brandAliases: string[] = [],
): Promise<{ ok: true; outcome: PromptCheckOutcome } | { ok: false; detail: string }> {
  const result = await askEngine(engine, query.query, { search: true, maxSearches: SEARCHES_PER_ANSWER });
  if (!result.ok) {
    // Deliberately NOT written as a negative observation. See the header.
    return { ok: false, detail: engineFailureSentence(engine, result.reason) };
  }

  // One pass over the answer produces the mention, the position and the competitor placements
  // together, so the three can never describe different readings of the same text.
  const placement = placementInAnswer(readableText(result.answer.text), query.brandTerm, competitorTerms, brandAliases);
  const checkedAt = new Date();

  await db.insert(promptChecks).values({
    queryId: query.id,
    storeId,
    model: result.answer.model.slice(0, 64),
    mentioned: placement.mentionContext !== null,
    mentionContext: placement.mentionContext,
    // drizzle's `numeric` column takes and returns a string (SQLite keeps the number itself), so the
    // position is written as a fixed-precision string and read back as a number by toNumber().
    mentionPosition: placement.mentionPosition === null ? null : placement.mentionPosition.toFixed(4),
    brandRank: placement.brandRank,
    brandsNamed: placement.brandsNamed,
    competitorsNamed: placement.competitorsNamed,
    checkedAt,
  });

  return {
    ok: true,
    outcome: {
      queryId: query.id,
      query: query.query,
      engine,
      mentioned: placement.mentionContext !== null,
      model: result.answer.model,
      checkedAt: checkedAt.toISOString(),
      brandRank: placement.brandRank,
      brandsNamed: placement.brandsNamed,
    },
  };
}

/**
 * Every question of every engine, those asked longest ago (or never) first, so that a run cut short by
 * its cap is made up by the next one instead of always asking the same few.
 */
async function pairsByStaleness(storeId: number, queryIds: number[], engines: EngineId[]): Promise<SweepPair[]> {
  const seen = await db
    .select({ queryId: promptChecks.queryId, model: promptChecks.model, at: max(promptChecks.checkedAt) })
    .from(promptChecks)
    .where(eq(promptChecks.storeId, storeId))
    .groupBy(promptChecks.queryId, promptChecks.model);

  const latest = new Map<string, number>();
  for (const row of seen) {
    const key = `${row.queryId}:${engineOfModel(row.model)}`;
    latest.set(key, Math.max(latest.get(key) ?? 0, row.at?.getTime() ?? 0));
  }

  return queryIds
    .flatMap((queryId) => engines.map((engine) => ({ queryId, engine })))
    .map((pair, order) => ({ pair, order, at: latest.get(`${pair.queryId}:${pair.engine}`) ?? 0 }))
    .sort((a, b) => a.at - b.at || a.order - b.order)
    .map((entry) => entry.pair);
}

const NOTHING_CONFIGURED =
  'No AI assistant is set up, so no question can be asked. Add an API key for at least one of ChatGPT, Gemini, Claude or Perplexity.';

/**
 * Asks the store's active questions of its chosen engines, once each, within a cap.
 *
 * One lane per engine: a vendor is asked one question at a time, which is what its rate limit expects,
 * while different vendors are asked side by side. Each answer is recorded as it arrives, so a run that
 * stops early leaves real rows for what it did ask.
 */
export async function runPromptSweep(storeId: number, options: SweepOptions = {}): Promise<PromptSweepResult> {
  const queries = await db
    .select()
    .from(promptQueries)
    .where(and(eq(promptQueries.storeId, storeId), eq(promptQueries.active, true)))
    .orderBy(promptQueries.id);

  const result: PromptSweepResult = { checked: 0, mentioned: 0, failures: [], skipped: 0 };
  // Nothing tracked means nothing to ask, whether or not an assistant is set up: the audit runs this for every
  // store, and only a store that opted in by adding questions should hear that no assistant is configured.
  if (queries.length === 0) return result;

  if (!anyEngineConfigured()) throw new ApiError(400, NOTHING_CONFIGURED, 'AI_NOT_CONFIGURED');

  const engines = await activeEngines(storeId);
  if (engines.length === 0) {
    throw new ApiError(400, 'None of the assistants you chose is set up. Choose another on the AI visibility page.', 'AI_NOT_CONFIGURED');
  }

  const byId = new Map(queries.map((query) => [query.id, query]));
  if (options.pairs?.some((pair) => !byId.has(pair.queryId) || !engines.includes(pair.engine))) {
    throw new ApiError(400, 'A question or assistant in this run is no longer tracked. Reload the page.', 'PAIR_NOT_TRACKED');
  }
  const all = options.pairs ?? (await pairsByStaleness(storeId, queries.map((query) => query.id), engines));
  const planned = all.slice(0, Math.max(0, options.maxCalls ?? env.promptSweepMaxCalls));
  result.skipped = all.length - planned.length;

  // Read once for the whole sweep rather than per question: it is the same list for every query,
  // and a per-question read would be N identical round trips for a value that cannot change
  // mid-sweep.
  const competitorTerms = await getCompetitorTerms(storeId);
  const brandAliases = await getBrandAliases(storeId);

  const deadline = Date.now() + (options.budgetMs ?? env.promptSweepBudgetMs);
  const lane = async (engine: EngineId) => {
    for (const pair of planned.filter((entry) => entry.engine === engine)) {
      if (Date.now() >= deadline) {
        result.skipped += 1;
        continue;
      }
      const query = byId.get(pair.queryId)!;
      const outcome = await runPromptCheck(storeId, query, engine, competitorTerms, brandAliases);
      if (!outcome.ok) {
        result.failures.push({ queryId: query.id, query: query.query, engine, detail: outcome.detail });
        continue;
      }
      result.checked += 1;
      if (outcome.outcome.mentioned) result.mentioned += 1;
    }
  };
  await Promise.all(engines.map(lane));

  return result;
}
