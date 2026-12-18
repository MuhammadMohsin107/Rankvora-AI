/**
 * ─── Index coverage · every sitemap page, in batches ─────────────────
 *
 * Asks Google's URL Inspection API about every page in the store's sitemap, keeps what it answers, and
 * lets the merchant filter, export and check pages again.
 *
 * ─── Why in batches, driven by the screen ────────────────────────────
 * Google allows about 2,000 inspections per property per day and 600 per minute, and a Worker may make
 * a limited number of requests per call. So one call inspects a handful of pages and records them; the
 * screen calls again until there is nothing left, and can stop at any point and carry on later. Nothing
 * is lost between calls, and nothing runs while nobody has asked for it.
 *
 * Google's own limit is the final word. What Rankvora AI has used is counted here so it stops before
 * the limit rather than running into it, but other tools share the same allowance, so Google may
 * refuse earlier; that is recorded as a stop, never as a result for a page.
 *
 * ─── How it is kept ──────────────────────────────────────────────────
 * Per-store documents (store-document.service.ts): one summary, and the pages split into groups so no
 * single row grows too large for D1. No new table.
 *
 * ONE LISTING IS SAVED WHOLE OR NOT AT ALL. The summary and its groups are separate documents, written one
 * at a time, so a failure part-way would leave them disagreeing. Each listing of the sitemap therefore gets
 * a generation: its groups are stored under names that carry it, and the summary that names it is written
 * LAST. Until that write the screen still reads the earlier listing, untouched; if anything fails first,
 * the groups written so far are removed. A reader never stitches together what disagrees (see readGroups).
 *
 * Every figure is read back from what Google answered. A page not yet inspected is "not checked", one
 * Google did not answer for is "no answer", and neither is ever counted as not indexed.
 */
import { randomUUID } from 'node:crypto';
import { clearGoogleRefusal, getGoogleConnection, getValidGoogleAccessToken } from './google-oauth.service.js';
import { fetchPublic } from './storefront-publishing.js';
import { deleteDocument, readDocument, readDocuments, withStoreClaim, writeDocument } from './store-document.service.js';
import {
  coveredByProperty,
  inspectOne,
  readSitemap,
  requireInspectableConnection,
  spreadOrder,
  type InspectedUrl,
  type SitemapRead,
} from './url-inspection.service.js';
import { chunkForD1 } from '../db/limits.js';
import { csvFile } from '../lib/csv.js';
import { describeError } from '../lib/logger.js';
import { ApiError } from '../middleware/error.js';

export const DAILY_LIMIT = 2000;
/** Under Google's 600 a minute, so a run does not trip it. */
export const MINUTE_LIMIT = 500;
export const BATCH_SIZE = 20;
const CONCURRENCY = 5;
/** Pages per stored document. */
export const PAGES_PER_DOCUMENT = 400;
const RUN_HISTORY_LIMIT = 30;
const PAGE_CHANGE_LIMIT = 5;
const DAY_MS = 24 * 60 * 60 * 1000;
const MINUTE_MS = 60 * 1000;
/** Long enough for the slowest sitemap read or batch; a request that died cannot hold the check for longer. */
const LOCK_MS = 3 * 60 * 1000;

const SUMMARY_KEY = 'index-coverage';
const LOCK_KEY = 'index-coverage:lock';
/**
 * Where one group of pages is kept. The name carries the generation of the listing it belongs to, so a new
 * listing never writes over the groups the saved summary still points at. A check saved before listings had
 * a generation has none, and its groups keep their old names until the next listing replaces them.
 */
const pagesKey = (generation: string | undefined, index: number) =>
  generation ? `index-coverage:pages:${generation}:${index}` : `index-coverage:pages:${index}`;

export type PageStatus = 'pending' | 'indexed' | 'not-indexed' | 'unanswered';
export type RunKind = 'all' | 'not-indexed' | 'unanswered' | 'selected';
export type CoverageFilter = 'all' | PageStatus;

/** One page as it is stored. Absent means null; a canonical equal to the page's own address is '='. */
interface StoredPage {
  url: string;
  status: PageStatus;
  due?: boolean;
  reason?: string;
  checkedAt?: string;
  lastCrawlTime?: string;
  googleCanonical?: string;
  userCanonical?: string;
  robotsTxtState?: string;
  indexingState?: string;
  pageFetchState?: string;
  inspectionLink?: string;
  /** Why the last attempt got no answer. The earlier answer, if any, is kept beside it. */
  error?: string;
  /** Each time Google's answer changed, newest first. */
  changes?: Array<{ at: string; status: 'indexed' | 'not-indexed'; reason: string | null }>;
}

/** One page as it is sent to the screen. */
export interface CoveragePage {
  url: string;
  status: PageStatus;
  /** Waiting to be checked in the current run. */
  due: boolean;
  reason: string | null;
  checkedAt: string | null;
  lastCrawlTime: string | null;
  googleCanonical: string | null;
  userCanonical: string | null;
  robotsTxtState: string | null;
  indexingState: string | null;
  pageFetchState: string | null;
  inspectionLink: string | null;
  error: string | null;
  /** Set when the latest answer moved the page in or out of the index. */
  change: 'now-indexed' | 'dropped' | null;
  changes: Array<{ at: string; status: 'indexed' | 'not-indexed'; reason: string | null }>;
}

interface GroupCounts {
  total: number;
  due: number;
  indexed: number;
  notIndexed: number;
  unanswered: number;
  pending: number;
}

interface Run {
  kind: RunKind;
  startedAt: string;
  total: number;
  done: number;
  failed: number;
}

export interface RunRecord {
  finishedAt: string;
  kind: RunKind;
  checked: number;
  failed: number;
  pages: number;
  indexed: number;
  notIndexed: number;
  unanswered: number;
}

interface Summary {
  siteUrl: string;
  listedAt: string;
  sitemapUrlCount: number;
  outsideProperty: number;
  notes: string[];
  /** The listing this summary describes. Its groups are stored under it, and each says so. Absent in checks saved before this existed. */
  generation?: string;
  groups: GroupCounts[];
  run: Run | null;
  history: RunRecord[];
  /** [time, inspections asked], for the last 24 hours. */
  usage: Array<[number, number]>;
}

/** One group of pages as it is stored: the listing it was written for, and its pages. */
interface StoredGroup {
  generation?: string;
  pages: StoredPage[];
}

export interface CoverageView {
  connection: { connected: boolean; siteUrl: string | null };
  quota: { used: number; limit: number };
  check: null | {
    siteUrl: string;
    /** True when the property chosen now is not the one these results are from. */
    propertyChanged: boolean;
    listedAt: string;
    pages: number;
    sitemapUrlCount: number;
    outsideProperty: number;
    notes: string[];
    counts: { indexed: number; notIndexed: number; unanswered: number; pending: number };
    run: (Run & { remaining: number }) | null;
    reasons: Array<{ reason: string; status: PageStatus; count: number }>;
    history: RunRecord[];
  };
  results: { items: CoveragePage[]; total: number; page: number; pageSize: number };
}

export interface BatchOutcome {
  /** Pages asked about in this call. */
  checked: number;
  remaining: number;
  total: number;
  done: number;
  finished: boolean;
  /** Why no more should be asked now. Null while there is simply more to do. */
  stopped: 'daily-limit' | 'google-limit' | 'no-answers' | null;
  /** How long to wait before the next call, when the per-minute limit is near. */
  retryAfterMs: number | null;
}

// ─── Storage ─────────────────────────────────────────────────────────

const readSummary = (storeId: number) => readDocument<Summary>(storeId, SUMMARY_KEY);

/** The pages of a stored group, or null when it is missing or was written for another listing than the summary's. */
const pagesOf = (summary: Summary, group: StoredGroup | null): StoredPage[] | null =>
  group && group.generation === summary.generation && Array.isArray(group.pages) ? group.pages : null;

/**
 * Every group of the saved check, or null when they cannot be trusted as ONE listing: a group is missing, or
 * belongs to another listing than the summary. A group that is simply left out would read as "no pages", and
 * the screen would show what remains as if it were the whole check. Callers treat null as "no usable check".
 */
async function readGroups(storeId: number, summary: Summary): Promise<StoredPage[][] | null> {
  const stored = await readDocuments<StoredGroup>(storeId, summary.groups.map((_, index) => pagesKey(summary.generation, index)));
  const groups = stored.map((group) => pagesOf(summary, group));
  return groups.every((pages): pages is StoredPage[] => pages !== null) ? groups : null;
}

const writeGroup = (storeId: number, generation: string | undefined, index: number, pages: StoredPage[]) =>
  writeDocument(storeId, pagesKey(generation, index), generation ? { generation, pages } : { pages });

/**
 * Removes the groups of one listing. It runs when a listing failed part-way, or after another has replaced
 * it, so it cannot be allowed to fail the request: a group that is left behind is only unused storage, and
 * nothing reads it.
 */
async function forgetGroups(storeId: number, generation: string | undefined, count: number): Promise<void> {
  for (let index = 0; index < count; index += 1) {
    try {
      await deleteDocument(storeId, pagesKey(generation, index));
    } catch (error) {
      console.warn(`[scorelo-index-coverage] store ${storeId}: a group of saved pages could not be removed — ${describeError(error)}`);
    }
  }
}

const incompleteCheck = () => new ApiError(409, 'The saved check is incomplete. Check the sitemap again.', 'CHECK_INCOMPLETE');

function countGroup(pages: StoredPage[]): GroupCounts {
  const counts: GroupCounts = { total: pages.length, due: 0, indexed: 0, notIndexed: 0, unanswered: 0, pending: 0 };
  for (const page of pages) {
    if (page.due) counts.due += 1;
    if (page.status === 'indexed') counts.indexed += 1;
    else if (page.status === 'not-indexed') counts.notIndexed += 1;
    else if (page.status === 'unanswered') counts.unanswered += 1;
    else counts.pending += 1;
  }
  return counts;
}

const total = (groups: GroupCounts[], key: keyof GroupCounts) => groups.reduce((sum, group) => sum + group[key], 0);

const usedSince = (usage: Summary['usage'], since: number) => usage.reduce((sum, [at, count]) => (at > since ? sum + count : sum), 0);

/**
 * One check at a time per store. Gives back only this request's own lock: one that ran longer than LOCK_MS has
 * already lost it to the next request (see withStoreClaim).
 */
function withCheckLock<T>(storeId: number, task: () => Promise<T>): Promise<T> {
  return withStoreClaim(
    storeId,
    LOCK_KEY,
    LOCK_MS,
    () => new ApiError(409, 'This check is already running, perhaps in another window. Try again in a moment.', 'CHECK_BUSY'),
    task,
  );
}

/**
 * Why a sitemap that gave no pages was not actually read, or null when it was read and lists nothing.
 *
 * readSitemap returns the same empty list for a store that did not answer and for a sitemap with nothing in it,
 * and the merchant must be told which: "nothing to inspect" sends them to fix a sitemap that may be fine, while a
 * store that did not answer is only worth trying again. So when nothing came back, the sitemap is asked for once
 * more and the answer read: no answer, or an error status, means it was not read; any page that answers, whatever
 * it holds (a password page included), means it was read and is empty. 404 and 410 are the exception among the error
 * statuses: they say the store has no sitemap there, which is an answer, not a failure to get one, and trying again
 * would not change it. A sitemap index whose files could not be read counts as unread too, because the pages it should
 * list are missing.
 *
 * The reason is a short phrase for the log. It holds no address and no query string.
 */
async function whySitemapUnread(origin: string, read: SitemapRead): Promise<string | null> {
  if (read.failedSitemaps > 0) return `${read.failedSitemaps} of the sitemaps listed in /sitemap.xml could not be read`;
  // Only the status matters, so only the start of the page is taken.
  const answer = await fetchPublic(new URL('/sitemap.xml', origin).toString(), { accept: 'application/xml,text/xml', maxBytes: 1024 });
  if (answer.error) return answer.error;
  if (answer.status === 404 || answer.status === 410) return null;
  return answer.status >= 200 && answer.status < 300 ? null : `the store answered HTTP ${answer.status}`;
}

// ─── Reading ─────────────────────────────────────────────────────────

const sameOr = (value: string | undefined, url: string) => (value === '=' ? url : value ?? null);

function toPage(page: StoredPage): CoveragePage {
  const [latest, before] = page.changes ?? [];
  const change = latest && before && latest.status !== before.status ? (latest.status === 'indexed' ? 'now-indexed' : 'dropped') : null;
  return {
    url: page.url,
    status: page.status,
    due: Boolean(page.due),
    reason: page.reason ?? null,
    checkedAt: page.checkedAt ?? null,
    lastCrawlTime: page.lastCrawlTime ?? null,
    googleCanonical: sameOr(page.googleCanonical, page.url),
    userCanonical: sameOr(page.userCanonical, page.url),
    robotsTxtState: page.robotsTxtState ?? null,
    indexingState: page.indexingState ?? null,
    pageFetchState: page.pageFetchState ?? null,
    inspectionLink: page.inspectionLink ?? null,
    error: page.error ?? null,
    change,
    changes: page.changes ?? [],
  };
}

/** The sentence a page is grouped under: Google's reason, or why there is none. */
const reasonOf = (page: StoredPage): string | null =>
  page.status === 'pending' ? null : page.status === 'unanswered' ? page.error ?? 'No answer' : page.reason ?? 'No reason given';

export interface CoverageQuery {
  filter?: CoverageFilter;
  reason?: string;
  search?: string;
  page?: number;
  pageSize?: number;
}

function matching(pages: StoredPage[], query: CoverageQuery): StoredPage[] {
  const search = query.search?.trim().toLowerCase();
  const order: Record<PageStatus, number> = { 'not-indexed': 0, unanswered: 1, indexed: 2, pending: 3 };
  return pages
    .filter((page) => (!query.filter || query.filter === 'all' || page.status === query.filter)
      && (!query.reason || reasonOf(page) === query.reason)
      && (!search || page.url.toLowerCase().includes(search)))
    .sort((a, b) => order[a.status] - order[b.status] || a.url.localeCompare(b.url));
}

/** Everything the screen shows. Calls Google for nothing. */
export async function getIndexCoverage(storeId: number, query: CoverageQuery = {}, now = Date.now()): Promise<CoverageView> {
  const [connection, summary] = await Promise.all([getGoogleConnection(storeId), readSummary(storeId)]);
  const pageSize = Math.max(1, Math.min(100, query.pageSize ?? 25));
  const view: CoverageView = {
    connection: { connected: Boolean(connection), siteUrl: connection?.siteUrl ?? null },
    quota: { used: summary ? usedSince(summary.usage, now - DAY_MS) : 0, limit: DAILY_LIMIT },
    check: null,
    results: { items: [], total: 0, page: 1, pageSize },
  };
  if (!summary) return view;

  const groups = await readGroups(storeId, summary);
  if (!groups) {
    // Not shown: what is left of a half-written check is not a result. Checking the sitemap again replaces it.
    console.warn(`[scorelo-index-coverage] store ${storeId}: the saved check is missing a group of pages or has one from another listing, so none of it is shown`);
    return view;
  }
  const pages = groups.flat();
  const reasons = new Map<string, { reason: string; status: PageStatus; count: number }>();
  for (const page of pages) {
    const reason = reasonOf(page);
    if (reason === null) continue;
    const key = `${page.status}:${reason}`;
    const entry = reasons.get(key) ?? { reason, status: page.status, count: 0 };
    entry.count += 1;
    reasons.set(key, entry);
  }

  const counts = {
    indexed: total(summary.groups, 'indexed'),
    notIndexed: total(summary.groups, 'notIndexed'),
    unanswered: total(summary.groups, 'unanswered'),
    pending: total(summary.groups, 'pending'),
  };
  view.check = {
    siteUrl: summary.siteUrl,
    propertyChanged: Boolean(connection?.siteUrl) && connection!.siteUrl !== summary.siteUrl,
    listedAt: summary.listedAt,
    pages: pages.length,
    sitemapUrlCount: summary.sitemapUrlCount,
    outsideProperty: summary.outsideProperty,
    notes: summary.notes,
    counts,
    run: summary.run ? { ...summary.run, remaining: total(summary.groups, 'due') } : null,
    reasons: [...reasons.values()].sort((a, b) => b.count - a.count || a.reason.localeCompare(b.reason)),
    history: summary.history,
  };

  const found = matching(pages, query);
  const pageCount = Math.max(1, Math.ceil(found.length / pageSize));
  const number = Math.max(1, Math.min(pageCount, query.page ?? 1));
  view.results = { items: found.slice((number - 1) * pageSize, number * pageSize).map(toPage), total: found.length, page: number, pageSize };
  return view;
}

// ─── Starting, and checking again ────────────────────────────────────

/**
 * Reads the sitemap and queues every page the property covers. Pages already checked keep their
 * answers and their history until Google is asked again.
 */
export async function startIndexCheck(storeId: number, origin: string): Promise<{ pages: number }> {
  const connection = await requireInspectableConnection(storeId);
  return withCheckLock(storeId, async () => {
    const sitemap = await readSitemap(origin);
    if (sitemap.urls.length === 0) {
      const unread = await whySitemapUnread(origin, sitemap);
      if (unread) {
        console.warn(`[scorelo-index-coverage] store ${storeId}: the sitemap could not be read (${unread})`);
        throw new ApiError(502, 'We could not read your sitemap right now. Try again in a moment.', 'SITEMAP_UNREADABLE');
      }
      throw new ApiError(
        422,
        'No URLs could be read from this store’s sitemap, so there is nothing to inspect. Check that the storefront is public and /sitemap.xml returns XML.',
        'SITEMAP_EMPTY',
      );
    }
    const covered = sitemap.urls.filter((url) => coveredByProperty(connection.siteUrl, url));
    if (covered.length === 0) {
      throw new ApiError(
        409,
        `The Search Console property “${connection.siteUrl}” does not cover the pages in your sitemap (for example ${sitemap.urls[0]}). Choose the property for your storefront’s domain on the Integrations page.`,
        'PROPERTY_MISMATCH',
      );
    }

    const previous = await readSummary(storeId);
    const sameProperty = previous?.siteUrl === connection.siteUrl;
    const known = new Map<string, StoredPage>();
    if (previous && sameProperty) {
      // A saved check that cannot be read whole keeps no answers: its pages are asked about again, and its
      // history and usage (which live in the summary) are kept.
      for (const page of (await readGroups(storeId, previous))?.flat() ?? []) known.set(page.url, page);
    }

    const queued = spreadOrder(covered).map((url): StoredPage => ({ ...(known.get(url) ?? { url, status: 'pending' }), due: true }));
    const groups = chunkForD1(queued, PAGES_PER_DOCUMENT);

    const notes: string[] = [];
    if (sitemap.failedSitemaps > 0) {
      notes.push(`${sitemap.failedSitemaps} of the sitemaps listed in /sitemap.xml could not be read, so their pages are not included.`);
    }
    if (sitemap.truncated) notes.push('The sitemap is larger than this check reads, so not every page is included.');

    const generation = randomUUID();
    const now = new Date().toISOString();
    const summary: Summary = {
      siteUrl: connection.siteUrl,
      listedAt: now,
      sitemapUrlCount: sitemap.urls.length,
      outsideProperty: sitemap.urls.length - covered.length,
      notes,
      generation,
      groups: groups.map(countGroup),
      run: { kind: 'all', startedAt: now, total: queued.length, done: 0, failed: 0 },
      history: sameProperty ? previous!.history : [],
      usage: sameProperty ? previous!.usage : [],
    };

    // The groups go under this listing's own names, and the summary that names them goes in LAST: that one write
    // is the moment the screen switches from the earlier listing to this one. A failure before it leaves the
    // earlier check exactly as it was, and what was written for this listing is taken away again.
    try {
      for (const [index, pages] of groups.entries()) await writeGroup(storeId, generation, index, pages);
      await writeDocument(storeId, SUMMARY_KEY, summary);
    } catch (error) {
      await forgetGroups(storeId, generation, groups.length);
      throw error;
    }
    if (previous) await forgetGroups(storeId, previous.generation, previous.groups.length);
    return { pages: queued.length };
  });
}

/** Queues some of the pages already listed to be asked about again. */
export async function recheckPages(storeId: number, scope: Exclude<RunKind, 'all'>, urls: string[] = []): Promise<{ queued: number }> {
  const connection = await requireInspectableConnection(storeId);
  return withCheckLock(storeId, async () => {
    const summary = await readSummary(storeId);
    if (!summary) throw new ApiError(409, 'Check the sitemap first.', 'NO_CHECK');
    if (summary.siteUrl !== connection.siteUrl) {
      throw new ApiError(409, 'The Search Console property has changed since these results. Check all pages again.', 'PROPERTY_CHANGED');
    }
    const wanted = new Set(urls);
    const picks = (page: StoredPage) => (scope === 'selected'
      ? wanted.has(page.url)
      : scope === 'not-indexed' ? page.status === 'not-indexed' : page.status === 'unanswered' || page.error !== undefined);

    const groups = await readGroups(storeId, summary);
    if (!groups) throw incompleteCheck();
    let queued = 0;
    for (const [index, pages] of groups.entries()) {
      let changed = false;
      for (const page of pages) {
        if (!picks(page)) continue;
        queued += 1;
        changed ||= !page.due;
        page.due = true;
      }
      if (changed) await writeGroup(storeId, summary.generation, index, pages);
    }
    if (queued === 0) throw new ApiError(422, 'There are no pages like that to check.', 'NOTHING_TO_CHECK');

    summary.groups = groups.map(countGroup);
    summary.run = { kind: scope, startedAt: new Date().toISOString(), total: total(summary.groups, 'due'), done: 0, failed: 0 };
    await writeDocument(storeId, SUMMARY_KEY, summary);
    return { queued };
  });
}

// ─── One batch ───────────────────────────────────────────────────────

function applyAnswer(page: StoredPage, answer: InspectedUrl, at: string): void {
  page.due = false;
  if (answer.error) {
    page.error = answer.error;
    if (page.status === 'pending') page.status = 'unanswered';
    return;
  }
  const status = answer.indexed ? 'indexed' : 'not-indexed';
  const latest = page.changes?.[0];
  if (!latest || latest.status !== status || latest.reason !== answer.coverageState) {
    page.changes = [{ at, status, reason: answer.coverageState } as const, ...(page.changes ?? [])].slice(0, PAGE_CHANGE_LIMIT);
  }
  const canonical = (value: string | null) => (value === null ? undefined : value === page.url ? '=' : value);
  page.status = status;
  page.checkedAt = at;
  page.reason = answer.coverageState ?? undefined;
  page.lastCrawlTime = answer.lastCrawlTime ?? undefined;
  page.googleCanonical = canonical(answer.googleCanonical);
  page.userCanonical = canonical(answer.userCanonical);
  page.robotsTxtState = answer.robotsTxtState ?? undefined;
  page.indexingState = answer.indexingState ?? undefined;
  page.pageFetchState = answer.pageFetchState ?? undefined;
  // Kept for the pages there is something to look into.
  page.inspectionLink = status === 'not-indexed' ? answer.inspectionLink ?? undefined : undefined;
  page.error = undefined;
}

/** Asks Google about the next few queued pages and records the answers. */
export async function runIndexBatch(storeId: number): Promise<BatchOutcome> {
  const connection = await requireInspectableConnection(storeId);
  return withCheckLock(storeId, async () => {
    const summary = await readSummary(storeId);
    if (!summary) throw new ApiError(409, 'Check the sitemap first.', 'NO_CHECK');
    if (summary.siteUrl !== connection.siteUrl) {
      throw new ApiError(409, 'The Search Console property has changed since these results. Check all pages again.', 'PROPERTY_CHANGED');
    }

    const now = Date.now();
    summary.usage = summary.usage.filter(([at]) => at > now - DAY_MS);
    const outcome = (extra: Partial<BatchOutcome>): BatchOutcome => {
      const remaining = total(summary.groups, 'due');
      const pages = summary.run?.total ?? remaining;
      return { checked: 0, remaining, total: pages, done: pages - remaining, finished: remaining === 0, stopped: null, retryAfterMs: null, ...extra };
    };

    const group = summary.groups.findIndex((counts) => counts.due > 0);
    if (group === -1) return outcome({});

    const usedToday = usedSince(summary.usage, now - DAY_MS);
    if (usedToday >= DAILY_LIMIT) return outcome({ stopped: 'daily-limit' });
    const usedThisMinute = usedSince(summary.usage, now - MINUTE_MS);
    if (usedThisMinute >= MINUTE_LIMIT) {
      const oldest = Math.min(...summary.usage.filter(([at]) => at > now - MINUTE_MS).map(([at]) => at));
      return outcome({ retryAfterMs: Math.max(1000, oldest + MINUTE_MS - now) });
    }

    // Only the group being worked on is read, however large the sitemap is.
    const pages = pagesOf(summary, await readDocument<StoredGroup>(storeId, pagesKey(summary.generation, group)));
    if (!pages) throw incompleteCheck();
    const size = Math.min(BATCH_SIZE, DAILY_LIMIT - usedToday, MINUTE_LIMIT - usedThisMinute);
    const targets = pages.filter((page) => page.due).slice(0, size);

    // Resolved once: workers refreshing it separately would race each other with the same refresh token.
    const accessToken = await getValidGoogleAccessToken(connection);
    const checkedAt = new Date(now).toISOString();
    let cursor = 0;
    let asked = 0;
    let answered = 0;
    let failed = 0;
    let stop: ApiError | null = null;
    const worker = async () => {
      while (!stop && cursor < targets.length) {
        const page = targets[cursor++]!;
        asked += 1;
        try {
          const answer = await inspectOne(connection, accessToken, connection.siteUrl, page.url);
          applyAnswer(page, answer, checkedAt);
          if (answer.error) failed += 1;
          else answered += 1;
        } catch (error) {
          if (!(error instanceof ApiError)) throw error;
          // The page stays queued: it was not answered for, and the reason is not about the page.
          stop = error;
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(CONCURRENCY, targets.length) }, worker));

    // Read back through a variable TypeScript knows can change inside the workers.
    const stopped = stop as ApiError | null;
    summary.usage.push([now, asked]);
    summary.groups[group] = countGroup(pages);
    if (summary.run) {
      summary.run.done += answered + failed;
      summary.run.failed += failed;
    }
    const remaining = total(summary.groups, 'due');
    const run = summary.run;
    if (remaining === 0 && run) {
      summary.history = [
        {
          finishedAt: new Date().toISOString(),
          kind: run.kind,
          checked: run.done,
          failed: run.failed,
          pages: total(summary.groups, 'total'),
          indexed: total(summary.groups, 'indexed'),
          notIndexed: total(summary.groups, 'notIndexed'),
          unanswered: total(summary.groups, 'unanswered'),
        },
        ...summary.history,
      ].slice(0, RUN_HISTORY_LIMIT);
      summary.run = null;
    }

    // The group first and the summary after it: if the second write fails, the answers are already saved and only
    // the counts are behind, which the next batch puts right by counting this group again.
    await writeGroup(storeId, summary.generation, group, pages);
    await writeDocument(storeId, SUMMARY_KEY, summary);

    // Google answered, so a refusal recorded earlier no longer describes this connection.
    if (answered > 0) await clearGoogleRefusal(storeId, 'search-console');

    if (stopped && stopped.code !== 'GSC_INSPECTION_QUOTA') throw stopped;

    return outcome({
      checked: answered + failed,
      total: run?.total ?? answered + failed,
      done: run?.done ?? answered + failed,
      stopped: stopped ? 'google-limit' : failed > 0 && answered === 0 && remaining > 0 ? 'no-answers' : null,
    });
  });
}

// ─── Export ──────────────────────────────────────────────────────────

const STATUS_WORDS: Record<PageStatus, string> = {
  indexed: 'Indexed',
  'not-indexed': 'Not indexed',
  unanswered: 'No answer from Google',
  pending: 'Not checked yet',
};

export async function exportIndexCoverageCsv(storeId: number, query: CoverageQuery): Promise<{ csv: string; filename: string }> {
  const summary = await readSummary(storeId);
  if (!summary) throw new ApiError(404, 'There is nothing to export yet. Check the sitemap first.', 'NO_CHECK');
  const groups = await readGroups(storeId, summary);
  if (!groups) throw incompleteCheck();
  const pages = matching(groups.flat(), query).map(toPage);
  const csv = csvFile(
    ['URL', 'Status', 'Google’s reason', 'Checked', 'Last crawled by Google', 'Google’s canonical', 'Your canonical', 'Robots.txt', 'Indexing', 'Page fetch', 'Change', 'Error'],
    pages.map((page) => [
      page.url,
      STATUS_WORDS[page.status],
      page.reason,
      page.checkedAt,
      page.lastCrawlTime,
      page.googleCanonical,
      page.userCanonical,
      page.robotsTxtState,
      page.indexingState,
      page.pageFetchState,
      page.change === 'now-indexed' ? 'Newly indexed' : page.change === 'dropped' ? 'Dropped from the index' : '',
      page.error,
    ]),
  );
  return { csv, filename: `rankvora-ai-index-coverage-${new Date().toISOString().slice(0, 10)}.csv` };
}
