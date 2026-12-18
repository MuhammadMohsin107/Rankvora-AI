import { and, asc, count, desc, eq, gt, inArray, isNotNull, isNull, lt, sql, type SQL } from 'drizzle-orm';
import { env } from '../config/env.js';
import { db } from '../db/client.js';
import { isUniqueViolation } from '../db/errors.js';
import { insertReturning } from '../db/returning.js';
import { linkScans, linkScanUrls, shopifyConnections } from '../db/schema.js';
import { hasStoreDataSource } from '../audit-engine/store-data/index.js';
import { runLinkScanToEnd, type ScanSummary } from '../link-scan/engine.js';
import { hostsOf, isStoreHost } from '../link-scan/url.js';
import { describeError, describeErrorWithStack } from '../lib/logger.js';
import { ApiError } from '../middleware/error.js';
import type { LinkScanLinksQuery } from '../schemas/link-scan.schema.js';
import { escapeCsv } from './report.service.js';
import { getCurrentStoreId } from './store.service.js';

/**
 * ─── Link scans: starting, reading and stopping them ─────────────────
 *
 * The engine (link-scan/engine.ts) does the scanning. This is everything around it that a request, an
 * audit or the scheduled sweep needs:
 *
 *   start*            create the scan row and hand it to whatever runs scans here — a loop in this process
 *                     on Node, a Cloudflare Workflow on Workers (worker.ts swaps the starter in).
 *   get* / list*      what the Internal Links page shows: the scan, its totals, the addresses with a
 *                     problem, and the pages that contain each one.
 *   cancel / export   stop one; download its results.
 *   failStuck*        close out scans whose heartbeat stopped.
 *
 * Every read is scoped to the caller's own store (getCurrentStoreId), and a scan id from another
 * merchant's store is a plain 404.
 */

export type LinkScanStarter = (scan: { id: number; storeId: number }) => Promise<void>;

const runInThisProcess: LinkScanStarter = async (scan) => {
  // Fire-and-forget, like an audit: the request returns at once and the page polls. runLinkScanToEnd never
  // throws — it writes any failure on the scan — so this catch is only the net under that.
  void runLinkScanToEnd(scan.id).catch((error) => {
    console.error(`[scorelo-links] scan ${scan.id} (store ${scan.storeId}) crashed outside its own error handling — ${describeErrorWithStack(error)}`);
  });
};

let startScan: LinkScanStarter = runInThisProcess;

/** Replaces how scans are run. Called by worker.ts; Node keeps the in-process default. */
export function useLinkScanStarter(starter: LinkScanStarter): void {
  startScan = starter;
}

type ScanRow = typeof linkScans.$inferSelect;
type UrlRow = typeof linkScanUrls.$inferSelect;

/** A scan as the API shows it. The scan's working state (hosts, robots rules) stays inside. */
export function toPublicScan(scan: ScanRow) {
  return {
    id: scan.id,
    status: scan.status,
    trigger: scan.trigger,
    phase: scan.phase,
    origin: scan.origin,
    progress: scan.progress,
    stage: scan.stage,
    limitReached: scan.limitReached,
    summary: (scan.summary ?? null) as ScanSummary | null,
    error: scan.error,
    startedAt: scan.startedAt,
    finishedAt: scan.finishedAt,
    createdAt: scan.createdAt,
  };
}

function toPublicUrl(row: UrlRow) {
  return {
    id: row.id,
    url: row.url,
    internal: row.internal,
    role: row.role,
    inSitemap: row.inSitemap,
    outcome: row.outcome,
    status: row.status,
    finalUrl: row.finalUrl,
    hops: row.hops,
    reason: row.reason,
    detail: row.detail,
    sourceCount: row.sourceCount,
    checkedAt: row.checkedAt,
  };
}

// ─── Starting ────────────────────────────────────────────────────────

/** Hands a freshly created scan to the runner, or closes it out if it cannot be started — so a scan that never started never blocks the next one. */
async function launch(scan: { id: number; storeId: number }): Promise<void> {
  try {
    await startScan(scan);
  } catch (error) {
    console.error(`[scorelo-links] scan ${scan.id} (store ${scan.storeId}) could not be started — ${describeErrorWithStack(error)}`);
    await db
      .update(linkScans)
      // link_scans.error is shown to the merchant on the Internal Links page, so it holds a fixed sentence; the reason is in the log line above.
      .set({ status: 'failed', error: 'The link scan could not be started. Please try again in a moment.', finishedAt: new Date(), updatedAt: new Date() })
      .where(eq(linkScans.id, scan.id));
    throw new ApiError(503, 'The link scan could not be started. Please try again in a moment.', 'LINK_SCAN_START_FAILED');
  }
}

/** The myshopify.com domain of the shop connected to a store now, or null when there is none. */
async function connectedShop(storeId: number): Promise<string | null> {
  const [connection] = await db
    .select({ shopDomain: shopifyConnections.shopDomain })
    .from(shopifyConnections)
    .where(and(eq(shopifyConnections.storeId, storeId), isNull(shopifyConnections.uninstalledAt)))
    .limit(1);
  return connection?.shopDomain.toLowerCase() ?? null;
}

async function createScan(storeId: number, trigger: 'manual' | 'audit' | 'schedule'): Promise<ScanRow> {
  try {
    return await insertReturning(linkScans, { storeId, trigger, shopDomain: await connectedShop(storeId) });
  } catch (error) {
    // link_scans_store_active_unique_idx: a second active scan for this store, from a request that raced this one.
    if (isUniqueViolation(error)) throw new ApiError(409, 'A link scan is already running for this store', 'LINK_SCAN_IN_PROGRESS');
    throw error;
  }
}

/** Starts a scan for the caller's store. */
export async function startLinkScan(userId: number, storeId?: number) {
  if (!env.linkScanEnabled) throw new ApiError(503, 'Link scans are switched off on this server.', 'LINK_SCAN_DISABLED');
  const resolvedStoreId = await getCurrentStoreId(userId, storeId);
  if (!(await hasStoreDataSource(resolvedStoreId))) {
    throw new ApiError(400, 'Connect a Shopify store before scanning its links', 'STORE_NOT_CONNECTED');
  }
  const [active] = await db
    .select({ id: linkScans.id })
    .from(linkScans)
    .where(and(eq(linkScans.storeId, resolvedStoreId), inArray(linkScans.status, ['queued', 'running'])))
    .limit(1);
  if (active) throw new ApiError(409, 'A link scan is already running for this store', 'LINK_SCAN_IN_PROGRESS');

  const scan = await createScan(resolvedStoreId, 'manual');
  await launch({ id: scan.id, storeId: resolvedStoreId });
  return toPublicScan(scan);
}

/**
 * Starts a scan on the store's behalf when an audit has just finished — so the results are there
 * without anyone pressing a button. Does nothing, and says so by returning false, when scans are off,
 * the store has no live connection, one is already running, or the last one started less than
 * LINK_SCAN_AUTO_MIN_HOURS ago. Never throws: it runs at the end of an audit, which has already succeeded.
 */
export async function startAutoLinkScan(storeId: number): Promise<boolean> {
  if (!env.linkScanEnabled || !env.linkScanAuto) return false;
  try {
    if (!(await hasStoreDataSource(storeId))) return false;
    const [latest] = await db.select().from(linkScans).where(eq(linkScans.storeId, storeId)).orderBy(desc(linkScans.id)).limit(1);
    if (latest && (latest.status === 'queued' || latest.status === 'running')) return false;
    if (latest && Date.now() - latest.createdAt.getTime() < env.linkScanAutoMinHours * 3_600_000) return false;
    const scan = await createScan(storeId, 'audit');
    await launch({ id: scan.id, storeId });
    return true;
  } catch (error) {
    console.warn(`[scorelo-links] could not start the scan after the audit (store ${storeId}) — ${describeError(error)}`);
    return false;
  }
}

// ─── Reading ─────────────────────────────────────────────────────────

async function ownScan(userId: number, scanId: number, storeId?: number): Promise<ScanRow> {
  const resolvedStoreId = await getCurrentStoreId(userId, storeId);
  const [scan] = await db.select().from(linkScans).where(and(eq(linkScans.id, scanId), eq(linkScans.storeId, resolvedStoreId))).limit(1);
  if (!scan) throw new ApiError(404, 'Link scan not found', 'LINK_SCAN_NOT_FOUND');
  return scan;
}

/**
 * The store's newest scan, whatever state it is in — or null when it has never been scanned, which is a
 * state the page shows, not an error. `lastCompleted` is the newest one that finished, so the page can
 * keep showing real results while a new scan is running.
 *
 * Only scans of the shop connected NOW are shown. A store row keeps its history across Disconnect, and a
 * different shop can be connected to it: the old shop's broken links would otherwise be presented as the new
 * one's. With no connection the store's own history is still its own, and is shown as it was.
 */
export async function getLatestLinkScan(userId: number, storeId?: number) {
  const { latest, lastCompleted } = await latestScanRows(userId, storeId);
  return { latest: latest ? toPublicScan(latest) : null, lastCompleted: lastCompleted ? toPublicScan(lastCompleted) : null };
}

/** getLatestLinkScan's two scans as the rows they are, working state included, for code that reads the scan's own hosts. */
async function latestScanRows(userId: number, storeId?: number): Promise<{ latest: ScanRow | null; lastCompleted: ScanRow | null }> {
  const resolvedStoreId = await getCurrentStoreId(userId, storeId);
  const shop = await connectedShop(resolvedStoreId);
  const ofThisStore = shop
    ? and(eq(linkScans.storeId, resolvedStoreId), eq(linkScans.shopDomain, shop))
    : eq(linkScans.storeId, resolvedStoreId);
  const [latest] = await db.select().from(linkScans).where(ofThisStore).orderBy(desc(linkScans.id)).limit(1);
  if (!latest) return { latest: null, lastCompleted: null };
  if (latest.status === 'completed') return { latest, lastCompleted: latest };
  const [completed] = await db
    .select()
    .from(linkScans)
    .where(and(ofThisStore, eq(linkScans.status, 'completed')))
    .orderBy(desc(linkScans.id))
    .limit(1);
  return { latest, lastCompleted: completed ?? null };
}

export async function getLinkScan(userId: number, scanId: number, storeId?: number) {
  return toPublicScan(await ownScan(userId, scanId, storeId));
}

/** SQL for "addresses whose answer is of this kind", for the list and the export. */
function viewCondition(view: LinkScanLinksQuery['view']): SQL | undefined {
  switch (view) {
    case 'broken': return eq(linkScanUrls.outcome, 'broken');
    case 'redirect': return eq(linkScanUrls.outcome, 'redirect');
    case 'unverified': return inArray(linkScanUrls.outcome, ['blocked', 'unverified', 'skipped']);
    case 'ok': return eq(linkScanUrls.outcome, 'ok');
    default: return isNotNull(linkScanUrls.outcome);
  }
}

/** The scan's addresses with the answer asked for: dead ends first, those most pages link to first among them. */
export async function listLinkScanUrls(userId: number, scanId: number, query: LinkScanLinksQuery, storeId?: number) {
  const scan = await ownScan(userId, scanId, storeId);
  const conditions: SQL[] = [eq(linkScanUrls.scanId, scan.id), eq(linkScanUrls.state, 'done')];
  const view = viewCondition(query.view);
  if (view) conditions.push(view);
  if (query.scope !== 'all') conditions.push(eq(linkScanUrls.internal, query.scope === 'internal'));
  // A sitemap document is the scan's own working material, not a link of the store's.
  conditions.push(inArray(linkScanUrls.role, ['page', 'target']));
  // instr(), not LIKE: D1 refuses a LIKE pattern over 50 bytes and a pasted address is longer. instr()
  // reads '%' and '_' as the characters they are; lower() folds ASCII letters, as LIKE did.
  if (query.q) conditions.push(sql`instr(lower(${linkScanUrls.url}), lower(${query.q})) > 0`);
  const where = and(...conditions);

  const offset = (query.page - 1) * query.limit;
  const [items, [{ total }]] = await Promise.all([
    db.select().from(linkScanUrls).where(where).orderBy(desc(linkScanUrls.sourceCount), asc(linkScanUrls.id)).limit(query.limit).offset(offset),
    db.select({ total: count() }).from(linkScanUrls).where(where),
  ]) as [UrlRow[], [{ total: number }]];

  return {
    items: items.map(toPublicUrl),
    pagination: { page: query.page, limit: query.limit, total, totalPages: Math.max(1, Math.ceil(total / query.limit)) },
  };
}

/** The text a page's `outlinks` JSON holds for one address: `["address",` starts that link's [address, anchor] pair, and nothing inside an anchor can spell it (a quote there is escaped). */
function outlinkNeedle(url: string): string {
  return `[${JSON.stringify(url)},`;
}

/** The pages that contain a link to one address, with the text of the link — what lets a merchant find it. */
export async function listLinkSources(userId: number, scanId: number, urlId: number, storeId?: number) {
  const scan = await ownScan(userId, scanId, storeId);
  const [target] = await db.select().from(linkScanUrls).where(and(eq(linkScanUrls.id, urlId), eq(linkScanUrls.scanId, scan.id))).limit(1);
  if (!target) throw new ApiError(404, 'Link not found', 'LINK_NOT_FOUND');

  const needle = outlinkNeedle(target.url);
  const pages = await db
    .select({ url: linkScanUrls.url, outlinks: linkScanUrls.outlinks })
    .from(linkScanUrls)
    .where(and(eq(linkScanUrls.scanId, scan.id), eq(linkScanUrls.role, 'page'), sql`instr(${linkScanUrls.outlinks}, ${needle}) > 0`))
    .orderBy(asc(linkScanUrls.id))
    .limit(50);

  const sources = pages.map((page) => {
    let anchor = '';
    try {
      const pairs = JSON.parse(page.outlinks ?? '[]') as Array<[string, string]>;
      anchor = pairs.find(([address]) => address === target.url)?.[1] ?? '';
    } catch {
      // A damaged row still names the page.
    }
    return { page: page.url, anchor };
  });
  return { url: target.url, inSitemap: target.inSitemap, total: target.sourceCount ?? sources.length, sources };
}

// ─── Links into one page ─────────────────────────────────────────────

export interface InboundLinks {
  /** False when no finished, complete scan can answer. Then `pages` is null and nothing is guessed. */
  measured: boolean;
  /** Why it could not be measured. */
  reason: 'no_scan' | 'partial_scan' | null;
  /** How many other pages of the store link to the address. Null when not measured. */
  pages: number | null;
  scannedAt: string | null;
  /**
   * Present, and true, only when so many pages mention the address that counting stopped at INBOUND_MAX_CANDIDATES of
   * them: `pages` is then "at least this many", not the whole count. Absent when `pages` is exact.
   */
  lowerBound?: boolean;
}

/** Pages examined for one count, at most. A page that links to the address from its header or footer is every page of the store. */
export const INBOUND_MAX_CANDIDATES = 2_000;
/** Pages read from the database in one query while counting. */
const INBOUND_PAGES_PER_READ = 100;

/** The hosts a scan treated as the store: those it recorded, and the one it started on with its `www.` and bare forms. */
function hostsOfScan(scan: ScanRow): string[] {
  const recorded = (scan.hosts as { list?: unknown } | null)?.list;
  const hosts = new Set<string>(Array.isArray(recorded) ? recorded.filter((host): host is string => typeof host === 'string').map((host) => host.toLowerCase()) : []);
  try {
    if (scan.origin) for (const host of hostsOf(new URL(scan.origin).host)) hosts.add(host);
  } catch {
    // An origin that is not an address names no host.
  }
  return [...hosts];
}

/** True for a page's own path, and for that page reached through one collection: /collections/<handle><path>. */
function isPathOfPage(pathname: string, path: string): boolean {
  if (pathname === path) return true;
  const prefix = '/collections/';
  if (!pathname.startsWith(prefix) || !pathname.endsWith(path)) return false;
  const handle = pathname.slice(prefix.length, pathname.length - path.length);
  return handle.length > 0 && !handle.includes('/');
}

/** True when a link's address is on one of the store's hosts and is the page at `path` (any query). */
function linksToPage(address: unknown, hosts: readonly string[], path: string): boolean {
  if (typeof address !== 'string') return false;
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    return false;
  }
  return isStoreHost(hosts, url.host) && isPathOfPage(url.pathname, path);
}

/**
 * How many pages of the store link to one page, counted from the newest finished link scan. A link counts
 * whether or not it goes through a collection (`/collections/x/products/y`) or carries a query (`?variant=`),
 * and the page itself does not count. With no finished scan, or one a safety ceiling cut short, the answer is
 * "not measured" — never a number made up to fill the gap.
 *
 * WHAT COUNTS AS A LINK TO THE PAGE. The pages' saved links are text, and the database can only look for the path inside
 * that text — which finds the same words in another website's address (`partner.example/pages/about`) and at the end of
 * a longer path (`/x/pages/about`) just as well. So it only picks the pages that MENTION the path, and each of those has
 * its links read: a page counts when one of them is on a host the scan treated as the store AND is the page's own path or
 * that path through one collection. At most INBOUND_MAX_CANDIDATES pages are read; if more mention the path, the count is
 * what was found in those and `lowerBound` says it could be more.
 */
export async function countInboundLinks(userId: number, path: string, storeId?: number): Promise<InboundLinks> {
  const { lastCompleted } = await latestScanRows(userId, storeId);
  if (!lastCompleted) return { measured: false, reason: 'no_scan', pages: null, scannedAt: null };
  const scannedAt = lastCompleted.finishedAt ? new Date(lastCompleted.finishedAt).toISOString() : null;
  if (lastCompleted.limitReached) return { measured: false, reason: 'partial_scan', pages: null, scannedAt };

  // Which links are the store's own is the scan's own answer. A scan that recorded no host cannot say, and is not guessed at.
  const hosts = hostsOfScan(lastCompleted);
  if (hosts.length === 0) return { measured: false, reason: 'no_scan', pages: null, scannedAt: null };

  const quoted = JSON.stringify(path).slice(1, -1);
  const mentioning = and(
    eq(linkScanUrls.scanId, lastCompleted.id),
    eq(linkScanUrls.state, 'done'),
    eq(linkScanUrls.role, 'page'),
    sql`(instr(${linkScanUrls.outlinks}, ${`${quoted}",`}) > 0 OR instr(${linkScanUrls.outlinks}, ${`${quoted}?`}) > 0)`,
  );

  let pages = 0;
  let examined = 0;
  let cursor = 0;
  let lastReadWasFull = false;
  while (examined < INBOUND_MAX_CANDIDATES) {
    const size = Math.min(INBOUND_PAGES_PER_READ, INBOUND_MAX_CANDIDATES - examined);
    const chunk = await db
      .select({ id: linkScanUrls.id, url: linkScanUrls.url, outlinks: linkScanUrls.outlinks })
      .from(linkScanUrls)
      .where(and(mentioning, gt(linkScanUrls.id, cursor)))
      .orderBy(asc(linkScanUrls.id))
      .limit(size);
    for (const row of chunk) {
      cursor = row.id;
      examined += 1;
      if (isPageItself(row.url, path)) continue;
      let links: unknown;
      try {
        links = JSON.parse(row.outlinks ?? '[]');
      } catch {
        continue;
      }
      if (Array.isArray(links) && links.some((link) => Array.isArray(link) && linksToPage(link[0], hosts, path))) pages += 1;
    }
    lastReadWasFull = chunk.length === size;
    if (!lastReadWasFull) break;
  }

  // The limit was reached with the last read full: one more page that mentions the path would mean the count is not the whole.
  let moreRemain = false;
  if (examined >= INBOUND_MAX_CANDIDATES && lastReadWasFull) {
    const [next] = await db.select({ id: linkScanUrls.id }).from(linkScanUrls).where(and(mentioning, gt(linkScanUrls.id, cursor))).orderBy(asc(linkScanUrls.id)).limit(1);
    moreRemain = Boolean(next);
  }
  return moreRemain
    ? { measured: true, reason: null, pages, scannedAt, lowerBound: true }
    : { measured: true, reason: null, pages, scannedAt };
}

/** True when a page row's own address is the page being counted, in any of the forms a link to it takes. */
function isPageItself(pageUrl: string, path: string): boolean {
  try {
    return isPathOfPage(new URL(pageUrl).pathname, path);
  } catch {
    return false;
  }
}

// ─── Stopping ────────────────────────────────────────────────────────

export async function cancelLinkScan(userId: number, scanId: number, storeId?: number) {
  const scan = await ownScan(userId, scanId, storeId);
  if (scan.status !== 'queued' && scan.status !== 'running') return toPublicScan(scan);
  const [updated] = await db
    .update(linkScans)
    .set({ status: 'cancelled', stage: 'Cancelled', finishedAt: new Date(), updatedAt: new Date() })
    .where(and(eq(linkScans.id, scan.id), inArray(linkScans.status, ['queued', 'running'])))
    .returning();
  return toPublicScan(updated ?? scan);
}

// ─── Export ──────────────────────────────────────────────────────────

const OUTCOME_WORDS: Record<string, string> = {
  broken: 'Broken',
  redirect: 'Redirects',
  blocked: 'Blocked — could not test',
  unverified: 'Could not verify',
  skipped: 'Not requested',
  ok: 'Works',
};

/** The answers that are problems, in the order the export lists them: dead ends first. */
const PROBLEM_OUTCOMES = ['broken', 'redirect', 'blocked', 'unverified', 'skipped'] as const;

/**
 * What one export will read and write. A scan can hold many thousands of addresses on as many pages, a request may
 * make only a limited number of database queries (50 on a Cloudflare Worker's Free plan) and a Worker has 128 MB — so
 * the export is bounded on both sides. When a limit leaves something out the file SAYS so, in its first rows and in its
 * name (`-partial`); nothing is dropped quietly, and a file that is whole is exactly what it always was.
 */

/** Addresses listed. Over this the most important are kept — dead ends first, then those most pages link to. */
export const EXPORT_MAX_ROWS = 20_000;
/** Pages named for each address in "Found on". The column's header says "first three pages". */
const EXPORT_SOURCES_PER_ROW = 3;
/** Pages whose links are read in one query. */
const EXPORT_PAGES_PER_READ = 100;
/** Most such queries one export makes: 2,000 pages, and about 25 queries in all with everything else it asks. */
export const EXPORT_MAX_PAGE_READS = 20;

const listed = (value: number) => value.toLocaleString('en-US');

/**
 * Every address with a problem — broken, redirecting, blocked, unverified — as a spreadsheet: where it
 * points, what came back, how many pages link to it and the first few of them.
 *
 * Built from at most EXPORT_MAX_ROWS addresses, in the order they matter, and from the links of the scan's pages
 * read in order, a hundred a query, until every address has its three or EXPORT_MAX_PAGE_READS queries have been made.
 * When either limit cuts anything — addresses left out, or an address whose pages were not all reached — a note row
 * under the header says what and how much, every row keeps the header's nine columns so the file is still a valid
 * spreadsheet, and the file name ends in `-partial`. The scan's links are never loaded all at once.
 */
export async function exportLinkScanCsv(userId: number, scanId: number, storeId?: number): Promise<{ csv: string; filename: string }> {
  const scan = await ownScan(userId, scanId, storeId);
  const ofThisScan = and(
    eq(linkScanUrls.scanId, scan.id),
    eq(linkScanUrls.state, 'done'),
    inArray(linkScanUrls.role, ['page', 'target']),
    inArray(linkScanUrls.outcome, [...PROBLEM_OUTCOMES]),
  );

  // Ordered and cut in the database, so what a limit leaves out is the least important, and one more row than the limit
  // is asked for to learn whether anything was left out at all.
  const outcomeRank = sql`CASE ${linkScanUrls.outcome} ${sql.join(PROBLEM_OUTCOMES.map((outcome, rank) => sql`WHEN ${outcome} THEN ${rank}`), sql` `)} ELSE ${PROBLEM_OUTCOMES.length} END`;
  const read = await db
    .select({
      url: linkScanUrls.url,
      outcome: linkScanUrls.outcome,
      internal: linkScanUrls.internal,
      status: linkScanUrls.status,
      detail: linkScanUrls.detail,
      finalUrl: linkScanUrls.finalUrl,
      sourceCount: linkScanUrls.sourceCount,
      inSitemap: linkScanUrls.inSitemap,
    })
    .from(linkScanUrls)
    .where(ofThisScan)
    .orderBy(outcomeRank, desc(sql`coalesce(${linkScanUrls.sourceCount}, 0)`), asc(linkScanUrls.id))
    .limit(EXPORT_MAX_ROWS + 1);
  const rowsCut = read.length > EXPORT_MAX_ROWS;
  const problems = rowsCut ? read.slice(0, EXPORT_MAX_ROWS) : read;
  const totalProblems = rowsCut ? ((await db.select({ total: count() }).from(linkScanUrls).where(ofThisScan))[0]?.total ?? read.length) : read.length;

  // The first three pages that contain each listed address, from the pages' own saved links. An address leaves the set
  // when it has its three; nothing is read once the set is empty, and nothing past the limit on reads.
  const sources = new Map<string, Array<{ page: string; anchor: string }>>();
  const wanted = new Set(problems.map((row) => row.url));
  let cursor = 0;
  let reads = 0;
  let pagesRead = 0;
  let reachedEnd = false;
  while (wanted.size > 0 && reads < EXPORT_MAX_PAGE_READS) {
    const pages = await db
      .select({ id: linkScanUrls.id, url: linkScanUrls.url, outlinks: linkScanUrls.outlinks })
      .from(linkScanUrls)
      .where(and(eq(linkScanUrls.scanId, scan.id), eq(linkScanUrls.state, 'done'), eq(linkScanUrls.role, 'page'), isNotNull(linkScanUrls.outlinks), gt(linkScanUrls.id, cursor)))
      .orderBy(asc(linkScanUrls.id))
      .limit(EXPORT_PAGES_PER_READ);
    reads += 1;
    pagesRead += pages.length;
    for (const page of pages) {
      cursor = page.id;
      let pairs: Array<[string, string]> = [];
      try {
        pairs = JSON.parse(page.outlinks ?? '[]') as Array<[string, string]>;
      } catch {
        continue;
      }
      if (!Array.isArray(pairs)) continue;
      for (const [address, anchor] of pairs) {
        if (!wanted.has(address)) continue;
        const list = sources.get(address) ?? [];
        list.push({ page: page.url, anchor });
        sources.set(address, list);
        if (list.length >= EXPORT_SOURCES_PER_ROW) wanted.delete(address);
      }
    }
    if (pages.length < EXPORT_PAGES_PER_READ) {
      reachedEnd = true;
      break;
    }
  }

  // Stopping at the limit loses something only for an address the scan counted more pages for than were found.
  const shortOfPages = wanted.size > 0 && !reachedEnd
    ? problems.filter((row) => (sources.get(row.url)?.length ?? 0) < Math.min(EXPORT_SOURCES_PER_ROW, row.sourceCount ?? 0)).length
    : 0;

  const notes: string[] = [];
  if (rowsCut) {
    notes.push(`Note: Only the first ${listed(EXPORT_MAX_ROWS)} of ${listed(totalProblems)} addresses with a problem are listed in this file — broken links first, then the ones most pages link to. The rest are on the Internal Links page.`);
  }
  if (shortOfPages > 0) {
    const which = shortOfPages === 1 ? '1 address lists fewer pages than link to it' : `${listed(shortOfPages)} addresses list fewer pages than link to them`;
    notes.push(`Note: "Found on" was read from only the first ${listed(pagesRead)} pages of the scan, so ${which}. "Pages linking to it" counts every page.`);
  }

  const columns = ['Result', 'Points to', 'Link', 'HTTP status', 'What happened', 'Ends at', 'Pages linking to it', 'Listed in sitemap', 'Found on (first three pages)'];
  const lines = [
    columns.map(escapeCsv).join(','),
    // A note is a row of the same nine columns with its sentence in the first, which a spreadsheet shows across the empty ones.
    ...notes.map((note) => [note, ...columns.slice(1).map(() => '')].map(escapeCsv).join(',')),
    ...problems.map((row) =>
      [
        OUTCOME_WORDS[row.outcome ?? ''] ?? row.outcome,
        row.internal ? 'Your store' : 'Another website',
        row.url,
        row.status,
        row.detail,
        row.finalUrl,
        row.sourceCount ?? 0,
        row.inSitemap ? 'Yes' : 'No',
        (sources.get(row.url) ?? []).map((source) => (source.anchor ? `${source.page} ("${source.anchor}")` : source.page)).join(' | '),
      ].map(escapeCsv).join(',')),
  ];
  const stamp = (scan.finishedAt ?? scan.createdAt).toISOString().slice(0, 10);
  return { csv: lines.join('\r\n'), filename: `rankvora-ai-link-scan-${stamp}${notes.length > 0 ? '-partial' : ''}.csv` };
}

// ─── Scans that can no longer be alive ───────────────────────────────

/**
 * Closes out scans whose heartbeat stopped — the Cloudflare counterpart of failInterruptedLinkScans().
 * Every batch writes `updated_at`, so a scan quiet for LINK_SCAN_STUCK_MS is not running any more: its
 * Workflow died without reaching the engine's own error handling. Left alone it would also block every
 * later scan for the store with 409. The results already read stay readable; nothing is lost but the rest of the run.
 */
export async function failStuckLinkScans(now: Date = new Date()): Promise<number> {
  const cutoff = new Date(now.getTime() - env.linkScanStuckMs);
  const stuck = await db
    .update(linkScans)
    .set({ status: 'failed', error: 'The link scan stopped before it finished and was closed out. Run it again.', stage: 'Stopped', finishedAt: now, updatedAt: now })
    .where(and(inArray(linkScans.status, ['queued', 'running']), lt(linkScans.updatedAt, cutoff)))
    .returning({ id: linkScans.id });
  return stuck.length;
}

/** Closes out every scan a previous Node process left running — its loop died with it. Called once at start-up. */
export async function failInterruptedLinkScans(): Promise<number> {
  const interrupted = await db
    .update(linkScans)
    .set({ status: 'failed', error: 'The link scan was interrupted because the Rankvora AI server restarted. Run it again.', stage: 'Stopped', finishedAt: new Date(), updatedAt: new Date() })
    .where(inArray(linkScans.status, ['queued', 'running']))
    .returning({ id: linkScans.id });
  return interrupted.length;
}
