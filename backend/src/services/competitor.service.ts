import { and, desc, eq, gte } from 'drizzle-orm';
import { db } from '../db/client.js';
import { onboardingState, promptChecks } from '../db/schema.js';
import { engineOfModel, type EngineId } from '../lib/ai/engines/index.js';
import { competitorTerm } from '../lib/competitor-term.js';
import { checkAddress } from '../link-scan/network-guard.js';
import { ApiError } from '../middleware/error.js';
import { readDocument, writeDocument } from './store-document.service.js';

/**
 * ─── The competitors a merchant names ────────────────────────────────
 * The list itself lives where guided setup put it, `onboarding_state.competitor_domains`, so every
 * reader of it sees an edit made here. When each one was added is kept beside it in a store document:
 * an answer recorded before a competitor was on the list never looked for it, and counting it as "not
 * named" would understate them.
 */

export const MAX_COMPETITORS = 5;
const DOCUMENT = 'competitors';

export interface Competitor {
  domain: string;
  /** The name looked for in answers. Null when the domain's name is too short to identify a company. */
  term: string | null;
  /** Null for one entered in guided setup, which keeps no date. */
  addedAt: string | null;
}

export interface CompetitorStore {
  id: number;
  url: string;
}

async function setupRow(storeId: number) {
  const [row] = await db
    .select({ competitorDomains: onboardingState.competitorDomains, primaryDomain: onboardingState.primaryDomain })
    .from(onboardingState)
    .where(eq(onboardingState.storeId, storeId))
    .limit(1);
  return row ?? null;
}

function domainList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.filter((entry): entry is string => typeof entry === 'string' && entry.trim().length > 0))];
}

async function addedDates(storeId: number): Promise<Record<string, string>> {
  const saved = await readDocument<{ addedAt?: Record<string, string> }>(storeId, DOCUMENT);
  return saved?.addedAt ?? {};
}

export async function listCompetitors(storeId: number): Promise<Competitor[]> {
  const [row, dates] = await Promise.all([setupRow(storeId), addedDates(storeId)]);
  return domainList(row?.competitorDomains).map((domain) => ({
    domain,
    term: competitorTerm(domain),
    addedAt: dates[domain] ?? null,
  }));
}

/**
 * A public website's host name, from whatever the merchant typed: "https://www.Rival.com/shop" is
 * "rival.com". Null for anything that is not one, which includes IP addresses and local names.
 */
export function normalizeDomain(value: string): string | null {
  const text = value.trim().toLowerCase();
  if (!text) return null;
  let host: string;
  try {
    const url = new URL(/^[a-z][a-z0-9+.-]*:\/\//.test(text) ? text : `https://${text}`);
    if (url.username || url.password || url.port) return null;
    host = url.hostname.replace(/\.$/, '').replace(/^www\./, '');
  } catch {
    return null;
  }
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)*\.([a-z]{2,}|xn--[a-z0-9-]+)$/.test(host) || host.length > 253) return null;
  return checkAddress(`https://${host}/`).ok ? host : null;
}

async function ownDomains(store: CompetitorStore): Promise<Set<string>> {
  const row = await setupRow(store.id);
  return new Set(
    [store.url, row?.primaryDomain ?? '']
      .map((value) => normalizeDomain(value))
      .filter((value): value is string => value !== null),
  );
}

async function accept(store: CompetitorStore, input: string, others: string[]): Promise<string> {
  const domain = normalizeDomain(input);
  if (!domain) {
    throw new ApiError(400, 'Enter a website address, for example rival.com.', 'COMPETITOR_DOMAIN_INVALID');
  }
  if ((await ownDomains(store)).has(domain)) {
    throw new ApiError(400, 'That is your own store. Enter a competitor’s website.', 'COMPETITOR_IS_OWN_STORE');
  }
  if (others.includes(domain)) {
    throw new ApiError(409, `${domain} is already on your list.`, 'COMPETITOR_EXISTS');
  }
  return domain;
}

async function save(storeId: number, domains: string[], dates: Record<string, string>): Promise<Competitor[]> {
  await db
    .insert(onboardingState)
    .values({ storeId, competitorDomains: domains })
    .onConflictDoUpdate({ target: onboardingState.storeId, set: { competitorDomains: domains, updatedAt: new Date() } });
  // Only the domains still listed keep a date.
  const kept = Object.fromEntries(Object.entries(dates).filter(([domain]) => domains.includes(domain)));
  await writeDocument(storeId, DOCUMENT, { addedAt: kept });
  return domains.map((domain) => ({ domain, term: competitorTerm(domain), addedAt: kept[domain] ?? null }));
}

const notListed = () => new ApiError(404, 'That competitor is no longer on your list.', 'COMPETITOR_NOT_FOUND');

export async function addCompetitor(store: CompetitorStore, input: string): Promise<Competitor[]> {
  const current = (await listCompetitors(store.id)).map((entry) => entry.domain);
  if (current.length >= MAX_COMPETITORS) {
    throw new ApiError(400, `You can list up to ${MAX_COMPETITORS} competitors. Remove one to add another.`, 'COMPETITOR_LIMIT');
  }
  const domain = await accept(store, input, current);
  const dates = await addedDates(store.id);
  return save(store.id, [...current, domain], { ...dates, [domain]: new Date().toISOString() });
}

export async function updateCompetitor(store: CompetitorStore, existing: string, input: string): Promise<Competitor[]> {
  const current = (await listCompetitors(store.id)).map((entry) => entry.domain);
  const index = current.indexOf(existing);
  if (index < 0) throw notListed();
  const domain = await accept(store, input, current.filter((entry) => entry !== existing));
  if (domain === existing) return listCompetitors(store.id);
  const dates = await addedDates(store.id);
  const next = [...current];
  next[index] = domain;
  return save(store.id, next, { ...dates, [domain]: new Date().toISOString() });
}

export async function removeCompetitor(storeId: number, domain: string): Promise<Competitor[]> {
  const current = (await listCompetitors(storeId)).map((entry) => entry.domain);
  if (!current.includes(domain)) throw notListed();
  return save(storeId, current.filter((entry) => entry !== domain), await addedDates(storeId));
}

// ─── Standing in recorded answers ────────────────────────────────────

/** The columns of one prompt_checks row that standing is read from. */
export interface RecordedAnswer {
  queryId: number;
  model: string;
  mentioned: boolean;
  mentionContext: string | null;
  mentionPosition: unknown;
  brandRank: number | null;
  brandsNamed: number | null;
  competitorsNamed: unknown;
  checkedAt: Date;
}

/** The most rows one read returns, newest first: far beyond what any capped schedule records in a year. */
const MAX_ROWS = 5_000;

export async function recordedAnswers(storeId: number, days: number): Promise<RecordedAnswer[]> {
  const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
  return db
    .select({
      queryId: promptChecks.queryId,
      model: promptChecks.model,
      mentioned: promptChecks.mentioned,
      mentionContext: promptChecks.mentionContext,
      mentionPosition: promptChecks.mentionPosition,
      brandRank: promptChecks.brandRank,
      brandsNamed: promptChecks.brandsNamed,
      competitorsNamed: promptChecks.competitorsNamed,
      checkedAt: promptChecks.checkedAt,
    })
    .from(promptChecks)
    .where(and(eq(promptChecks.storeId, storeId), gte(promptChecks.checkedAt, since)))
    .orderBy(desc(promptChecks.checkedAt))
    .limit(MAX_ROWS);
}

/** The competitor names one row recorded, or null when it was recorded without a list to look for. */
export function namedIn(row: { competitorsNamed: unknown }): Map<string, number> | null {
  if (!Array.isArray(row.competitorsNamed)) return null;
  return new Map(
    row.competitorsNamed
      .filter((entry): entry is { term: string; position: number } => typeof (entry as { term?: unknown })?.term === 'string')
      .map((entry) => [entry.term, Number(entry.position)]),
  );
}

export interface Tally {
  answers: number;
  named: number;
}

export interface CompetitorStandingRow extends Competitor {
  /** Answers that looked for this competitor. */
  answers: number;
  named: number;
  /** Answers naming them and not the store. */
  namedWithoutYou: number;
  /** Answers naming both, theirs first. */
  aheadOfYou: number;
  /** Answers naming the store, among the same answers. */
  youNamed: number;
  byEngine: Partial<Record<EngineId, Tally>>;
}

export function competitorStanding(rows: RecordedAnswer[], competitors: Competitor[]): CompetitorStandingRow[] {
  const answers = rows
    .map((row) => ({ row, named: namedIn(row) }))
    .filter((entry): entry is { row: RecordedAnswer; named: Map<string, number> } => entry.named !== null);

  return competitors.map((competitor) => {
    const standing: CompetitorStandingRow = {
      ...competitor, answers: 0, named: 0, namedWithoutYou: 0, aheadOfYou: 0, youNamed: 0, byEngine: {},
    };
    if (!competitor.term) return standing;
    const since = competitor.addedAt ? Date.parse(competitor.addedAt) : 0;

    for (const { row, named } of answers) {
      if (row.checkedAt.getTime() < since) continue;
      const engine = engineOfModel(row.model);
      const tally = (standing.byEngine[engine] ??= { answers: 0, named: 0 });
      standing.answers += 1;
      tally.answers += 1;
      if (row.mentioned) standing.youNamed += 1;

      const position = named.get(competitor.term);
      if (position === undefined) continue;
      standing.named += 1;
      tally.named += 1;
      if (!row.mentioned) standing.namedWithoutYou += 1;
      else if (row.mentionPosition !== null && position < Number(row.mentionPosition)) standing.aheadOfYou += 1;
    }
    return standing;
  });
}
