import { and, desc, eq, gte, sql } from 'drizzle-orm';
import { db } from '../db/client.js';
import { onboardingState, promptChecks } from '../db/schema.js';
import { engineOfModel, type EngineId } from '../lib/ai/engines/index.js';
import { competitorTerm } from '../lib/competitor-term.js';
import { describeError } from '../lib/logger.js';
import { checkAddress } from '../link-scan/network-guard.js';
import { ApiError } from '../middleware/error.js';
import { readDocument, updateDocument } from './store-document.service.js';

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

type Dates = Record<string, string>;
type DatesDocument = { addedAt?: Dates };

async function addedDates(storeId: number): Promise<Dates> {
  const saved = await readDocument<DatesDocument>(storeId, DOCUMENT);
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

/** The host name to list, from what the merchant typed. Refuses what is not a public site, and the store's own. */
async function parse(store: CompetitorStore, input: string): Promise<string> {
  const domain = normalizeDomain(input);
  if (!domain) {
    throw new ApiError(400, 'Enter a website address, for example rival.com.', 'COMPETITOR_DOMAIN_INVALID');
  }
  if ((await ownDomains(store)).has(domain)) {
    throw new ApiError(400, 'That is your own store. Enter a competitor’s website.', 'COMPETITOR_IS_OWN_STORE');
  }
  return domain;
}

const notListed = () => new ApiError(404, 'That competitor is no longer on your list.', 'COMPETITOR_NOT_FOUND');
const alreadyListed = (domain: string) => new ApiError(409, `${domain} is already on your list.`, 'COMPETITOR_EXISTS');
const listIsFull = () => new ApiError(400, `You can list up to ${MAX_COMPETITORS} competitors. Remove one to add another.`, 'COMPETITOR_LIMIT');

const listedDomains = async (storeId: number) => domainList((await setupRow(storeId))?.competitorDomains);

// ─── Changing the list ───────────────────────────────────────────────
//
// The list and the dates are two stores: a column of onboarding_state and a store document. They cannot
// be written as one. A db.batch would make the two writes all-or-nothing, but not conditional on the
// list still being what was read, and the limit and the "already listed" check have to be made on the
// list as it is when it is written. So each is changed on its own, from what is stored when it is
// written, and the ORDER decides what a failure between the two can leave behind:
//
//   adding     the date first, then the list. A date for someone who is not on the list is never read.
//              The other way round, a failure would leave a competitor on the list with no date, and
//              answers recorded before it was added would be counted as answers that did not name it.
//   removing   the list first, then the date. If the date were removed first and the list write then
//              failed, the competitor would still be listed with no date, which is the same harm.
//
// A date left behind is overwritten the next time that domain is added through here.

const LIST_ATTEMPTS = 8;

/**
 * Changes the list from what is stored when the write is made. updateDocument does this for a
 * document; the list lives in a column, so the same compare-and-swap is done here: the new list is
 * written only if the column still holds exactly what `change` was shown, and otherwise `change` is
 * shown the new value and tried again. It may therefore run more than once, so it must have no side
 * effects. It throws to refuse.
 */
async function changeList(storeId: number, change: (domains: string[]) => string[]): Promise<void> {
  for (let attempt = 0; attempt < LIST_ATTEMPTS; attempt += 1) {
    const [row] = await db
      .select({ raw: sql<string | null>`${onboardingState.competitorDomains}`, value: onboardingState.competitorDomains })
      .from(onboardingState)
      .where(eq(onboardingState.storeId, storeId))
      .limit(1);
    const domains = change(domainList(row?.value));
    const written = row
      ? await db
        .update(onboardingState)
        .set({ competitorDomains: domains, updatedAt: new Date() })
        .where(and(eq(onboardingState.storeId, storeId), sql`${onboardingState.competitorDomains} IS ${row.raw}`))
        .returning({ id: onboardingState.id })
      : await db
        .insert(onboardingState)
        .values({ storeId, competitorDomains: domains })
        .onConflictDoNothing({ target: onboardingState.storeId })
        .returning({ id: onboardingState.id });
    if (written.length > 0) return;
  }
  throw new ApiError(409, 'This changed at the same time somewhere else. Try again.', 'DOCUMENT_CONFLICT');
}

/** Records when a competitor was added. Only that entry changes: the others stay as they are stored. */
function setDate(storeId: number, domain: string): Promise<void> {
  return updateDocument<DatesDocument, void>(storeId, DOCUMENT, (saved) => ({
    write: { addedAt: { ...saved?.addedAt, [domain]: new Date().toISOString() } },
    result: undefined,
  }));
}

/**
 * Removes the date of someone who is no longer on the list. A date nobody reads is no reason to fail a
 * removal that has been made, so a failure here is logged and not raised.
 */
async function forgetDate(storeId: number, domain: string): Promise<void> {
  try {
    await updateDocument<DatesDocument, void>(storeId, DOCUMENT, (saved) => {
      if (!saved?.addedAt || !(domain in saved.addedAt)) return { write: null, result: undefined };
      return { write: { addedAt: Object.fromEntries(Object.entries(saved.addedAt).filter(([name]) => name !== domain)) }, result: undefined };
    });
  } catch (error) {
    console.warn(`[scorelo-competitors] could not clear the date of ${domain} (store ${storeId}): ${describeError(error)}`);
  }
}

export async function addCompetitor(store: CompetitorStore, input: string): Promise<Competitor[]> {
  // Looked at first, so a refusal changes nothing. It is looked at again when the list is written,
  // and that is the check that counts: it is made on the list as stored then, so two additions at the
  // same moment cannot both take the last place.
  const current = await listedDomains(store.id);
  if (current.length >= MAX_COMPETITORS) throw listIsFull();
  const domain = await parse(store, input);
  if (current.includes(domain)) throw alreadyListed(domain);

  await setDate(store.id, domain);
  await changeList(store.id, (domains) => {
    if (domains.length >= MAX_COMPETITORS) throw listIsFull();
    if (domains.includes(domain)) throw alreadyListed(domain);
    return [...domains, domain];
  });
  return listCompetitors(store.id);
}

export async function updateCompetitor(store: CompetitorStore, existing: string, input: string): Promise<Competitor[]> {
  const current = await listedDomains(store.id);
  if (!current.includes(existing)) throw notListed();
  const domain = await parse(store, input);
  if (domain === existing) return listCompetitors(store.id);
  if (current.includes(domain)) throw alreadyListed(domain);

  await setDate(store.id, domain);
  await changeList(store.id, (domains) => {
    const index = domains.indexOf(existing);
    if (index < 0) throw notListed();
    if (domains.includes(domain)) throw alreadyListed(domain);
    return domains.map((entry, position) => (position === index ? domain : entry));
  });
  await forgetDate(store.id, existing);
  return listCompetitors(store.id);
}

export async function removeCompetitor(storeId: number, domain: string): Promise<Competitor[]> {
  await changeList(storeId, (domains) => {
    if (!domains.includes(domain)) throw notListed();
    return domains.filter((entry) => entry !== domain);
  });
  await forgetDate(storeId, domain);
  return listCompetitors(storeId);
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
