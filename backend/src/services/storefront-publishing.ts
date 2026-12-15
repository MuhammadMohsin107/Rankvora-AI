import { and, eq, isNull } from 'drizzle-orm';
import { db } from '../db/client.js';
import { shopifyConnections, stores } from '../db/schema.js';
import { env } from '../config/env.js';
import { ApiError } from '../middleware/error.js';
import { mayRequest } from '../link-scan/network-guard.js';
import { resolveShopifyClient } from '../audit-engine/store-data/index.js';
import { fetchShopIdentity } from '../audit-engine/store-data/shopify.queries.js';
import { extractSitemapEntries, isSitemapIndex } from '../audit-engine/storefront/html-parser.js';
import { describeError } from '../lib/logger.js';

/**
 * ─── Reaching a store's public storefront ────────────────────────────
 * What the publishing features (IndexNow, agent files, schema) share: which address the store is
 * on, one careful way to request a page from it, and reading its sitemap.
 *
 * Nothing here sends a credential to a storefront. Every address, including every redirect, is
 * checked against the link scan's network guard before it is requested.
 */

export interface Storefront {
  /** `https://host`, the primary domain visitors use. */
  origin: string;
  host: string;
  /** The `*.myshopify.com` domain, or null when the store has no live Shopify connection. */
  shopDomain: string | null;
}

function originOf(raw: string): URL | null {
  try {
    const url = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
    url.protocol = 'https:';
    return url;
  } catch {
    return null;
  }
}

/** The store's myshopify domain, or null when it is not connected. No request is made. */
export async function connectedShopDomain(storeId: number): Promise<string | null> {
  const [connection] = await db
    .select({ shopDomain: shopifyConnections.shopDomain })
    .from(shopifyConnections)
    .where(and(eq(shopifyConnections.storeId, storeId), isNull(shopifyConnections.uninstalledAt)))
    .limit(1);
  return connection?.shopDomain ?? null;
}

/**
 * The storefront the publishing features act on.
 *
 * Shopify's primary domain is asked for first, because it is the one the sitemap and the canonical
 * URLs use. The address saved on the store is the fallback when Shopify cannot be asked.
 */
export async function resolveStorefront(storeId: number): Promise<Storefront> {
  const shopDomain = await connectedShopDomain(storeId);
  let address: string | null = null;

  if (shopDomain) {
    try {
      const client = await resolveShopifyClient(storeId);
      address = (await fetchShopIdentity(client)).primaryUrl;
    } catch (error) {
      console.warn(`[scorelo-publishing] store=${storeId}: primary domain not read from Shopify, using the saved address — ${describeError(error)}`);
    }
  }

  if (!address) {
    const [store] = await db.select({ url: stores.url }).from(stores).where(eq(stores.id, storeId)).limit(1);
    address = store?.url?.trim() || (shopDomain ? `https://${shopDomain}` : null);
  }

  const url = address ? originOf(address) : null;
  if (!url) {
    throw new ApiError(409, 'This store has no storefront address saved, so nothing can be requested from it.', 'STORE_URL_MISSING');
  }
  // mayRequest, not checkAddress: a name the store's DNS points at a private address is refused too.
  const verdict = await mayRequest(url.origin);
  if (!verdict.ok) {
    throw new ApiError(409, `The storefront address ${url.origin} cannot be requested: ${verdict.why}.`, 'STORE_URL_INVALID');
  }
  return { origin: url.origin, host: url.host, shopDomain };
}

export interface PublicResponse {
  /** 0 when no HTTP answer arrived. */
  status: number;
  finalUrl: string;
  /** Every address a redirect sent the request on to, in order. */
  redirects: string[];
  contentType: string;
  body: string;
  /** The body was longer than the limit asked for and was cut there. */
  truncated: boolean;
  /** The storefront's password gate answered instead of the page. */
  passwordGated: boolean;
  /** Why there is no HTTP answer to reason from. Null when there is one. */
  error: string | null;
}

export interface PublicRequest {
  accept?: string;
  maxBytes?: number;
  maxRedirects?: number;
}

const DEFAULT_MAX_BYTES = 3_000_000;
const DEFAULT_MAX_REDIRECTS = 5;

async function readCapped(response: Response, maxBytes: number): Promise<{ text: string; truncated: boolean }> {
  const reader = response.body?.getReader();
  if (!reader) return { text: '', truncated: false };

  const chunks: Uint8Array[] = [];
  let size = 0;
  let truncated = false;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (size + value.byteLength > maxBytes) {
      chunks.push(value.subarray(0, maxBytes - size));
      truncated = true;
      await reader.cancel().catch(() => {});
      break;
    }
    chunks.push(value);
    size += value.byteLength;
  }
  return { text: Buffer.concat(chunks).toString('utf8'), truncated };
}

const isPasswordPath = (url: string) => {
  try {
    return new URL(url).pathname === '/password';
  } catch {
    return false;
  }
};

/** One GET, following redirects by hand so each hop is checked and recorded. Never throws. */
export async function fetchPublic(url: string, options: PublicRequest = {}): Promise<PublicResponse> {
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
  const maxRedirects = options.maxRedirects ?? DEFAULT_MAX_REDIRECTS;
  const redirects: string[] = [];
  let current = url;

  const noAnswer = (error: string, status = 0): PublicResponse => ({
    status, finalUrl: current, redirects, contentType: '', body: '', truncated: false, passwordGated: false, error,
  });

  for (let hop = 0; hop <= maxRedirects; hop += 1) {
    const verdict = await mayRequest(current);
    if (!verdict.ok) return noAnswer(`it was not requested: ${verdict.why}`);

    try {
      const response = await fetch(current, {
        redirect: 'manual',
        signal: AbortSignal.timeout(env.crawlTimeoutMs),
        headers: { 'User-Agent': env.crawlUserAgent, Accept: options.accept ?? '*/*' },
      });

      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get('location');
        await response.body?.cancel().catch(() => {});
        if (!location) return noAnswer('it redirected without saying where to', response.status);
        current = new URL(location, current).toString();
        redirects.push(current);
        continue;
      }

      const { text, truncated } = await readCapped(response, maxBytes);
      const passwordGated = !isPasswordPath(url) && isPasswordPath(current);
      return {
        status: response.status,
        finalUrl: current,
        redirects,
        contentType: response.headers.get('content-type') ?? '',
        body: passwordGated ? '' : text,
        truncated,
        passwordGated,
        error: null,
      };
    } catch (error) {
      const timedOut = error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError');
      return noAnswer(timedOut ? 'it did not answer in time' : `the request failed (${error instanceof Error ? error.message : 'network error'})`);
    }
  }
  return noAnswer(`it redirected more than ${maxRedirects} times`);
}

export interface SitemapUrl {
  url: string;
  lastmod: string | null;
}

export interface SitemapReading {
  readAt: string;
  urls: SitemapUrl[];
  /** Sitemap files read, the index included. */
  files: number;
  /** Addresses left out because they are not on the storefront's own host. */
  skippedOtherHost: number;
  /** True when a limit was reached and some of the sitemap was not read. */
  truncated: boolean;
  /** Child sitemaps that could not be read, each with the reason. */
  problems: string[];
}

/** Child sitemaps read from one index. Kept low enough for a Worker's per-request fetch limit. */
export const MAX_SITEMAP_FILES = 30;
export const MAX_SITEMAP_URLS = 50_000;
const MAX_SITEMAP_BYTES = 10_000_000;
const SITEMAP_CONCURRENCY = 3;

function sitemapProblem(response: PublicResponse): string | null {
  if (response.passwordGated) return 'the storefront password page was returned';
  if (response.error) return response.error;
  if (response.status !== 200) return `it answered HTTP ${response.status}`;
  if (!/<(urlset|sitemapindex)\b/i.test(response.body)) return 'it is not a sitemap';
  return null;
}

/**
 * Every address in the storefront's sitemap, with the `lastmod` each declares.
 *
 * Throws when /sitemap.xml itself cannot be read. A child that cannot be read is reported in
 * `problems`, so a caller can tell a complete reading from a partial one.
 */
export async function readSitemap(storefront: Storefront): Promise<SitemapReading> {
  const readAt = new Date().toISOString();
  const root = await fetchPublic(`${storefront.origin}/sitemap.xml`, { accept: 'application/xml,text/xml', maxBytes: MAX_SITEMAP_BYTES });
  const rootProblem = sitemapProblem(root);
  if (rootProblem) {
    throw new ApiError(
      root.passwordGated ? 409 : 502,
      root.passwordGated
        ? 'Your storefront is password protected, so its sitemap cannot be read. Remove the password under Online Store → Preferences in Shopify.'
        : `${storefront.origin}/sitemap.xml could not be read: ${rootProblem}.`,
      root.passwordGated ? 'STOREFRONT_PASSWORD' : 'SITEMAP_UNREADABLE',
    );
  }

  const documents: string[] = [];
  const problems: string[] = [];
  let truncated = root.truncated;
  let files = 1;

  if (isSitemapIndex(root.body)) {
    const children = extractSitemapEntries(root.body).map((entry) => entry.loc);
    if (children.length > MAX_SITEMAP_FILES) truncated = true;
    const queue = children.slice(0, MAX_SITEMAP_FILES);
    const worker = async () => {
      for (let child = queue.shift(); child !== undefined; child = queue.shift()) {
        const response = await fetchPublic(child, { accept: 'application/xml,text/xml', maxBytes: MAX_SITEMAP_BYTES });
        const problem = sitemapProblem(response) ?? (isSitemapIndex(response.body) ? 'it is another index, which is not followed' : null);
        if (problem) {
          problems.push(`${child}: ${problem}`);
          continue;
        }
        files += 1;
        if (response.truncated) truncated = true;
        documents.push(response.body);
      }
    };
    await Promise.all(Array.from({ length: SITEMAP_CONCURRENCY }, worker));
  } else {
    documents.push(root.body);
  }

  const found = new Map<string, string | null>();
  let skippedOtherHost = 0;
  for (const document of documents) {
    for (const entry of extractSitemapEntries(document)) {
      let parsed: URL;
      try {
        parsed = new URL(entry.loc);
      } catch {
        continue;
      }
      if (parsed.host !== storefront.host) {
        skippedOtherHost += 1;
        continue;
      }
      if (found.has(entry.loc)) continue;
      if (found.size >= MAX_SITEMAP_URLS) {
        truncated = true;
        break;
      }
      found.set(entry.loc, entry.lastmod);
    }
  }

  return {
    readAt,
    urls: [...found].map(([url, lastmod]) => ({ url, lastmod })),
    files,
    skippedOtherHost,
    truncated,
    problems,
  };
}
