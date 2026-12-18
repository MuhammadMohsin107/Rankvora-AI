import { env } from '../config/env.js';
import { eq } from 'drizzle-orm';
import { db } from '../db/client.js';
import { googleConnections } from '../db/schema.js';
import { ApiError } from '../middleware/error.js';
import {
  extractSitemapEntries,
  extractSitemapLocations,
  isSitemapIndex,
} from '../audit-engine/storefront/html-parser.js';
import { readBoundedText } from '../lib/bounded-body.js';
import { mayRequest } from '../link-scan/network-guard.js';
import {
  getGoogleConnection,
  markIntegrationStatus,
  type GoogleConnection,
} from './google-oauth.service.js';

/**
 * ─── Google index coverage · what Google actually has ────────────────
 *
 * The AI Discovery pillar's other checks read what the store PUBLISHES. This reads what Google
 * CONFIRMS — page by page, from Google's own index, through the URL Inspection API. A page indexed and
 * never shown, and a page never indexed at all, look identical in the performance report; only this
 * call tells them apart.
 *
 * This file is the two outside calls the check is built from: reading the store's sitemap, and
 * inspecting one URL. The check itself — every sitemap page, in batches, kept between visits — is
 * index-coverage.service.ts.
 *
 * ─── No new permission, deliberately ─────────────────────────────────
 * URL Inspection reads through `webmasters.readonly`, which every existing Rankvora AI connection was
 * already granted.
 *
 * ─── What this never does ────────────────────────────────────────────
 * It does not ask Google to index anything. There is no such call: the Indexing API accepts only
 * JobPosting and BroadcastEvent, and using it for products would be both ineffective and against
 * Google's stated terms. This reports; it does not submit.
 */

const INSPECTION_ENDPOINT = 'https://searchconsole.googleapis.com/v1/urlInspection/index:inspect';
const INSPECTION_TIMEOUT_MS = 20_000;

/**
 * How much of a sitemap is read. Each child sitemap is one request, and a Worker may make a limited
 * number of requests per call, so both are bounded; what was left out is reported, never hidden.
 */
export const MAX_CHILD_SITEMAPS = 40;
export const MAX_SITEMAP_URLS = 20_000;
/** Child sitemaps fetched at once. Workers hold six outgoing connections open at a time. */
const SITEMAP_CONCURRENCY = 4;

/** Guards against a pathological sitemap. Matches the crawler's own posture on untrusted bodies. */
const MAX_SITEMAP_BYTES = 5 * 1024 * 1024;
const SITEMAP_TIMEOUT_MS = 15_000;

/**
 * Google's own verdict vocabulary, passed through unchanged.
 *
 * NOT remapped into Rankvora AI's HEALTHY/NEEDS_WORK statuses at this layer. `PARTIAL` and `NEUTRAL`
 * both mean something specific that neither of ours expresses, and flattening them here would put
 * a judgement into the data layer that the merchant can no longer see behind.
 */
export type InspectionVerdict = 'VERDICT_UNSPECIFIED' | 'PASS' | 'PARTIAL' | 'FAIL' | 'NEUTRAL';

export interface InspectedUrl {
  url: string;
  /** Google's top-level verdict for indexing. */
  verdict: InspectionVerdict;
  /**
   * Google's plain-language coverage state, e.g. "Submitted and indexed", "Crawled — currently not
   * indexed", "Discovered — currently not indexed". This is the sentence the merchant needs; the
   * verdict alone does not distinguish "not crawled yet" from "crawled and rejected".
   */
  coverageState: string | null;
  robotsTxtState: string | null;
  indexingState: string | null;
  pageFetchState: string | null;
  /** ISO timestamp of Google's last crawl. Null when Google has never fetched this URL. */
  lastCrawlTime: string | null;
  /** The URL Google treats as canonical, which may not be the one submitted. */
  googleCanonical: string | null;
  userCanonical: string | null;
  /** The same inspection in Search Console, as Google links to it. */
  inspectionLink: string | null;
  /** True only when coverageState says indexed. Derived once, here, so no caller re-derives it. */
  indexed: boolean;
  /** Set when this one URL could not be inspected; the others in the batch still return. */
  error: string | null;
}

interface InspectionResponse {
  inspectionResult?: {
    inspectionResultLink?: string;
    indexStatusResult?: {
      verdict?: string;
      coverageState?: string;
      robotsTxtState?: string;
      indexingState?: string;
      pageFetchState?: string;
      lastCrawlTime?: string;
      googleCanonical?: string;
      userCanonical?: string;
    };
  };
}

/** The connection, refusing early when it cannot serve an inspection. */
export async function requireInspectableConnection(storeId: number): Promise<GoogleConnection & { siteUrl: string }> {
  const connection = await getGoogleConnection(storeId);
  if (!connection) {
    throw new ApiError(409, 'Connect Google Search Console first.', 'GOOGLE_NOT_CONNECTED');
  }
  if (!connection.siteUrl) {
    throw new ApiError(
      409,
      'Choose which Search Console property this store reports on before inspecting URLs.',
      'GSC_SITE_NOT_SELECTED',
    );
  }
  return connection as GoogleConnection & { siteUrl: string };
}

/**
 * Whether a Search Console property covers a URL. A domain property (`sc-domain:example.com`) covers
 * the domain and its subdomains; a URL-prefix property covers addresses that begin with it. Asking
 * Google about anything else is refused, and costs a call to find out.
 */
export function coveredByProperty(siteUrl: string, url: string): boolean {
  if (siteUrl.startsWith('sc-domain:')) {
    const domain = siteUrl.slice('sc-domain:'.length).toLowerCase();
    try {
      const host = new URL(url).hostname.toLowerCase();
      return host === domain || host.endsWith(`.${domain}`);
    } catch {
      return false;
    }
  }
  return url.startsWith(siteUrl);
}

/**
 * One inspection.
 *
 * Errors are RETURNED on the row rather than thrown, so one bad URL in a batch does not discard the
 * others Google answered for. The exceptions are 401, 403 and 429: each describes the connection or
 * the quota rather than the URL, and carrying on with the rest of the batch would be wrong.
 */
export async function inspectOne(
  connection: GoogleConnection,
  accessToken: string,
  siteUrl: string,
  inspectionUrl: string,
): Promise<InspectedUrl> {
  const empty: InspectedUrl = {
    url: inspectionUrl,
    verdict: 'VERDICT_UNSPECIFIED',
    coverageState: null,
    robotsTxtState: null,
    indexingState: null,
    pageFetchState: null,
    lastCrawlTime: null,
    googleCanonical: null,
    userCanonical: null,
    inspectionLink: null,
    indexed: false,
    error: null,
  };

  let response: Response;
  try {
    response = await fetch(INSPECTION_ENDPOINT, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ inspectionUrl, siteUrl, languageCode: 'en-US' }),
      signal: AbortSignal.timeout(INSPECTION_TIMEOUT_MS),
    });
  } catch {
    return { ...empty, error: 'Google did not answer for this URL.' };
  }

  if (response.status === 401) {
    // The grant itself failed. Recorded on the shared connection, where providerHealth() reports it.
    await db
      .update(googleConnections)
      .set({ lastError: 'Reconnect Google to continue.' })
      .where(eq(googleConnections.id, connection.id));
    throw new ApiError(401, 'Reconnect Google to continue.', 'GOOGLE_REAUTH_REQUIRED');
  }

  if (response.status === 429) {
    throw new ApiError(
      429,
      'Google’s URL Inspection limit for this property was reached (about 2,000 a day and 600 a minute, shared by every tool that inspects it).',
      'GSC_INSPECTION_QUOTA',
    );
  }

  if (response.status === 403) {
    const reason =
      'That Google account cannot inspect URLs on this property, or the Search Console API is not enabled for this server.';
    await markIntegrationStatus(connection.storeId, 'search-console', 'needs_attention', reason);
    throw new ApiError(403, reason, 'GSC_ACCESS_DENIED');
  }

  if (!response.ok) {
    // Google's error bodies can name the property and the account, so the body is never surfaced.
    console.error(`[scorelo-google] URL Inspection returned HTTP ${response.status}`);
    return { ...empty, error: `Google returned HTTP ${response.status} for this URL.` };
  }

  // A body that is JSON but not an object (`null`, a number) carries nothing either.
  const parsed: unknown = await response.json().catch(() => null);
  const payload = (parsed && typeof parsed === 'object' ? parsed : {}) as InspectionResponse;
  const status = payload.inspectionResult?.indexStatusResult;
  if (!status) {
    return { ...empty, error: 'Google returned no index status for this URL.' };
  }

  const coverageState = status.coverageState ?? null;

  return {
    url: inspectionUrl,
    verdict: (status.verdict as InspectionVerdict) ?? 'VERDICT_UNSPECIFIED',
    coverageState,
    robotsTxtState: status.robotsTxtState ?? null,
    indexingState: status.indexingState ?? null,
    pageFetchState: status.pageFetchState ?? null,
    lastCrawlTime: status.lastCrawlTime ?? null,
    googleCanonical: status.googleCanonical ?? null,
    userCanonical: status.userCanonical ?? null,
    inspectionLink: payload.inspectionResult?.inspectionResultLink ?? null,
    // Read off coverageState rather than the verdict. A PASS verdict accompanies several states
    // that are NOT "in the index" — most importantly "Crawled — currently not indexed", which is
    // the single most common real problem this feature exists to surface.
    indexed: coverageState ? /\bindexed\b/i.test(coverageState) && !/not indexed/i.test(coverageState) : false,
    error: null,
  };
}

const MAX_SITEMAP_REDIRECTS = 5;

/** An address as it is written in the log: host and path. A query string can carry a token, so it is never kept. */
function whereIs(url: string): string {
  try {
    const { host, pathname } = new URL(url);
    return `${host}${pathname.length > 120 ? `${pathname.slice(0, 120)}…` : pathname}`;
  } catch {
    return 'an invalid address';
  }
}

/** What went wrong with a request that threw, in a few words: a timeout, or a network failure with its code (ECONNRESET …). */
function whyItThrew(error: unknown): string {
  if (error instanceof Error) {
    if (error.name === 'TimeoutError' || error.name === 'AbortError') return 'timed out';
    const code = (error as { cause?: { code?: unknown } }).cause?.code;
    if (typeof code === 'string' && /^[A-Z0-9_]{2,40}$/.test(code)) return /TIMEOUT|TIMEDOUT/.test(code) ? `timed out (${code})` : `network error ${code}`;
  }
  return 'network error';
}

/**
 * Says, in one line, that a sitemap was not read, and why. An empty answer would otherwise look the same whether the
 * store has no sitemap, refused ours, or the connection dropped — and nothing else records which it was. The answer
 * itself stays null: what could not be read is reported by the caller, never filled in.
 */
function unread(url: string, why: string): null {
  console.warn(`[scorelo-google] sitemap not read (${why}): ${whereIs(url)}`);
  return null;
}

/**
 * Fetches one URL as text, bounded in both time and size. The address, and every redirect hop, goes
 * through the link scan's network guard: a sitemap is merchant-controlled, so a child <loc> or a
 * redirect must not be able to aim this server at a private address.
 *
 * Size is bounded as the body ARRIVES: it is read up to MAX_SITEMAP_BYTES and the rest is never downloaded, so a
 * server that streams on without end cannot make this hold more than that in memory (`response.text()` would have
 * read all of it first, and only then been cut down).
 */
async function fetchText(url: string): Promise<{ body: string; cut: boolean } | null> {
  let current = url;
  try {
    for (let hop = 0; hop <= MAX_SITEMAP_REDIRECTS; hop += 1) {
      const verdict = await mayRequest(current);
      if (!verdict.ok) return unread(current, `refused, ${verdict.why}`);
      const response = await fetch(current, {
        signal: AbortSignal.timeout(SITEMAP_TIMEOUT_MS),
        headers: { 'User-Agent': env.crawlUserAgent },
        redirect: 'manual',
      });
      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get('location');
        await response.body?.cancel().catch(() => {});
        if (!location) return unread(current, `HTTP ${response.status} with no address to go to`);
        let next: string;
        try {
          next = new URL(location, current).toString();
        } catch {
          return unread(current, `HTTP ${response.status} to an invalid address`);
        }
        current = next;
        continue;
      }
      if (!response.ok) {
        await response.body?.cancel().catch(() => {});
        return unread(current, `HTTP ${response.status}`);
      }
      const { text, truncated } = await readBoundedText(response, MAX_SITEMAP_BYTES);
      return { body: text, cut: truncated };
    }
    return unread(current, 'too many redirects');
  } catch (error) {
    return unread(current, whyItThrew(error));
  }
}

export interface SitemapRead {
  /** Distinct page URLs, in the order the sitemap lists them. */
  urls: string[];
  /** Child sitemaps that could not be read, so their pages are missing. */
  failedSitemaps: number;
  /** Why the list may be shorter than the sitemap, or null when it is all of it. */
  truncated: boolean;
}

const isWebAddress = (value: string) => /^https?:\/\//i.test(value);

/**
 * Every page URL in the store's sitemap, following one level of sitemap index.
 *
 * Shopify publishes an INDEX at /sitemap.xml pointing at per-resource children, so a reader that
 * stopped at the top level would find zero page URLs on essentially every Shopify store.
 */
export async function readSitemap(origin: string): Promise<SitemapRead> {
  const root = await fetchText(new URL('/sitemap.xml', origin).toString());
  if (!root) return { urls: [], failedSitemaps: 0, truncated: false };

  const found: string[] = [];
  let failedSitemaps = 0;
  let truncated = root.cut;
  const add = (xml: string) => {
    for (const entry of extractSitemapEntries(xml)) if (isWebAddress(entry.loc)) found.push(entry.loc);
  };

  if (!isSitemapIndex(root.body)) {
    add(root.body);
  } else {
    const all = extractSitemapLocations(root.body).filter(isWebAddress);
    const children = all.slice(0, MAX_CHILD_SITEMAPS);
    truncated ||= all.length > children.length;
    const bodies: Array<{ body: string; cut: boolean } | null> = new Array(children.length);
    let cursor = 0;
    const worker = async () => {
      while (cursor < children.length) {
        const index = cursor++;
        bodies[index] = await fetchText(children[index]!);
      }
    };
    await Promise.all(Array.from({ length: Math.min(SITEMAP_CONCURRENCY, children.length) }, worker));
    for (const child of bodies) {
      // A child that is itself an index lists sitemaps, not pages, and is not followed further.
      if (!child || isSitemapIndex(child.body)) {
        failedSitemaps += 1;
        continue;
      }
      truncated ||= child.cut;
      add(child.body);
    }
  }

  const urls = [...new Set(found)];
  return { urls: urls.slice(0, MAX_SITEMAP_URLS), failedSitemaps, truncated: truncated || urls.length > MAX_SITEMAP_URLS };
}

/**
 * The list reordered so that every leading part of it is spread across the whole sitemap.
 *
 * Sitemaps are ordered, and the first URLs of a Shopify sitemap are the oldest products — the ones
 * most likely to be indexed. A check that stops part-way (Google's daily limit) would otherwise have
 * looked only at those, and report a flattering, consistently wrong picture.
 */
export function spreadOrder<T>(items: readonly T[]): T[] {
  // Start, half-way, quarters, eighths and so on: the positions are 0, 1/2, 1/4, 3/4, 1/8 … (each
  // count with its binary digits reversed), taken once each.
  const bits = Math.ceil(Math.log2(Math.max(1, items.length)));
  const size = 2 ** bits;
  const taken = new Set<number>();
  const ordered: T[] = [];
  for (let count = 0; count < size && ordered.length < items.length; count += 1) {
    let reversed = 0;
    for (let bit = 0; bit < bits; bit += 1) reversed |= ((count >> bit) & 1) << (bits - 1 - bit);
    const index = Math.floor((reversed * items.length) / size);
    if (!taken.has(index)) {
      taken.add(index);
      ordered.push(items[index]!);
    }
  }
  return ordered;
}
