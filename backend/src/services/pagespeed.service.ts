import { and, desc, eq, isNull, notLike, or, sql, type AnyColumn } from 'drizzle-orm';
import { db } from '../db/client.js';
import { pagespeedReports, shopifyConnections, stores } from '../db/schema.js';
import { env, pagespeedKeyed } from '../config/env.js';
import { ApiError } from '../middleware/error.js';
import { describeError } from '../lib/logger.js';
import { markConnectorState, markConnectorSynced, readConnectorRow } from './integration.service.js';
import { readDocument, withStoreClaim, writeDocument } from './store-document.service.js';
import { storedFacts } from './store-profile.service.js';
import type { SnapshotPageSpeed } from '../audit-engine/store-data/types.js';

/**
 * ─── PageSpeed Insights · measuring the real storefront ──────────────
 *
 * Every number this service returns was produced by Google's PageSpeed Insights API in the run
 * that produced it. Nothing here estimates, interpolates or carries a value forward: a store that
 * has never been measured has no report, and a metric Google did not return is null — never zero,
 * and never a stand-in from the other half of the response.
 *
 * ─── The two halves of a measurement, and why they never substitute ──
 *
 *   FIELD (CrUX)  What real visitors actually experienced, over Google's trailing 28-day window.
 *                 This is what Core Web Vitals ARE and what Search ranks on. It exists only for
 *                 urls with enough real traffic, so a new or quiet store has none — which is a
 *                 fact about sample size, not about speed, and is reported as such.
 *
 *   LAB           One Lighthouse run, right now, on Google's emulated Moto G Power over a
 *                 throttled connection. Always available, reproducible, and deliberately
 *                 pessimistic. It diagnoses; it does not describe anyone's experience.
 *
 * They are stored in separate columns and rendered as separate things. Presenting a lab LCP as
 * "your LCP" would be inventing a user experience nobody had, and INP makes the point sharper
 * still: it CANNOT be measured in a lab, because it needs a real person interacting. Lighthouse
 * reports Total Blocking Time instead. TBT is not INP and is never labelled as it.
 *
 * ─── No account, no OAuth ────────────────────────────────────────────
 * PageSpeed Insights measures a public url and asks for no merchant credential, so there is
 * nothing to connect and no token to store. The only server-side setting is an optional API key,
 * which buys quota (see env.pagespeedKeyed) and nothing else.
 */

const ENDPOINT = 'https://www.googleapis.com/pagespeedonline/v5/runPagespeed';

/** Google emulates a different device per strategy. The two are separate measurements, not views. */
export const PAGESPEED_STRATEGIES = ['mobile', 'desktop'] as const;
export type PageSpeedStrategy = (typeof PAGESPEED_STRATEGIES)[number];

/**
 * Which kind of storefront page a measurement is of. The home page is what the connector measures;
 * the merchant can add one product and one collection page, which read from the same rows — the
 * kind is the path of the URL measured, so there is no column to keep in step with it.
 */
export type PageSpeedPageKind = 'home' | 'product' | 'collection';

export function pageKindOf(url: string): PageSpeedPageKind {
  if (url.includes('/products/')) return 'product';
  return url.includes('/collections/') ? 'collection' : 'home';
}

/** How many Lighthouse opportunities to keep. Enough to act on, short of a wall of audit ids. */
const OPPORTUNITY_LIMIT = 8;

/** Google's own least saving worth reporting. Below this the audit is noise on a rerun. */
const MIN_SAVING_MS = 1;

// ─── The shape of a stored measurement ───────────────────────────────

/**
 * Lab metrics from THIS Lighthouse run. Every field is nullable because a run can complete with
 * some audits unable to produce a value, and an absent metric is absent, not zero.
 */
export interface PageSpeedLab {
  /** Largest Contentful Paint, milliseconds. */
  lcpMs: number | null;
  /** Cumulative Layout Shift — unitless, as Lighthouse reports it (0.1 is the "good" threshold). */
  cls: number | null;
  /** Total Blocking Time, milliseconds. Lighthouse's lab proxy for responsiveness. NOT INP. */
  tbtMs: number | null;
  /** First Contentful Paint, milliseconds. */
  fcpMs: number | null;
  /** Speed Index, milliseconds. */
  speedIndexMs: number | null;
  /** Time to Interactive, milliseconds. */
  ttiMs: number | null;
  /** Server response time (lab TTFB), milliseconds. */
  serverResponseMs: number | null;
  /**
   * The largest scripts, stylesheets and fonts this run downloaded, with the bytes that crossed the
   * network. Absent on reports stored before this was kept, and when Lighthouse listed none.
   */
  resources?: PageSpeedResource[];
}

export interface PageSpeedResource {
  url: string;
  bytes: number;
  type: 'script' | 'stylesheet' | 'font';
}

/** One CrUX metric: the 75th-percentile value Google reports, plus its own verdict on it. */
export interface PageSpeedFieldMetric {
  /** The 75th percentile across real visits. Milliseconds, except CLS which is unitless. */
  p75: number;
  /** Google's bucket for that value. */
  rating: 'good' | 'needs-improvement' | 'poor';
}

/**
 * Real-user metrics from the Chrome UX Report.
 *
 * `scope` is load-bearing: Google falls back to the whole ORIGIN when a single url has too few
 * visits, and origin numbers describe every page on the domain rather than the one measured.
 * Reporting the fallback as if it were the page's own would attribute the homepage's experience
 * to a product page nobody has visited.
 */
export interface PageSpeedField {
  scope: 'url' | 'origin';
  /** Google's overall verdict for this url or origin. */
  overall: 'good' | 'needs-improvement' | 'poor' | null;
  /** Largest Contentful Paint. */
  lcp: PageSpeedFieldMetric | null;
  /** Interaction to Next Paint. Field-only — there is no lab equivalent. */
  inp: PageSpeedFieldMetric | null;
  /** Cumulative Layout Shift. */
  cls: PageSpeedFieldMetric | null;
  /** First Contentful Paint. */
  fcp: PageSpeedFieldMetric | null;
  /** Time to First Byte. */
  ttfb: PageSpeedFieldMetric | null;
}

/** A Lighthouse opportunity with a real estimated saving, exactly as Google ranked it. */
export interface PageSpeedOpportunity {
  /** Lighthouse audit id, e.g. `render-blocking-resources`. */
  id: string;
  title: string;
  /** Google's estimated saving, milliseconds. Only opportunities above MIN_SAVING_MS are kept. */
  savingsMs: number;
  /** Google's own summary line, e.g. "Potential savings of 1,200 ms". Null when it gave none. */
  displayValue: string | null;
}

export interface PageSpeedReport {
  strategy: PageSpeedStrategy;
  /** Absent means the home page. */
  page?: PageSpeedPageKind;
  requestedUrl: string;
  /** Where Lighthouse ended up after redirects — the page the numbers actually describe. */
  finalUrl: string | null;
  /** Lighthouse performance category, 0–100. Null when the run produced no category score. */
  performanceScore: number | null;
  lab: PageSpeedLab;
  /** Null when Google has no sufficient real-user sample. Never a zeroed stand-in. */
  field: PageSpeedField | null;
  opportunities: PageSpeedOpportunity[];
  lighthouseVersion: string | null;
  /** When Google ran the analysis. */
  analyzedAt: string | null;
  /** When Rankvora AI stored it. */
  fetchedAt: string;
}

export interface PageSpeedStatus {
  /**
   * Whether runs go against Google's keyed quota. False still means the connector WORKS — Google
   * answers anonymous calls — so this is shown as a quota note, never as "not available".
   */
  keyed: boolean;
  /** The storefront url measurements are run against. Null = no store connected, nothing to measure. */
  storefrontUrl: string | null;
  /** The most recent successful measurement of the home page per strategy. Absent until one has been made. */
  reports: PageSpeedReport[];
  /** The most recent product-page and collection-page measurements of this storefront, per strategy. */
  pageReports: PageSpeedReport[];
  /** When the last successful measurement completed. Null = never measured. */
  lastMeasuredAt: string | null;
  /** Why the last attempt failed. Null = no failure on record. */
  lastError: string | null;
}

// ─── Google's response, as far as this service reads it ──────────────

interface CruxMetric {
  percentile?: number;
  category?: string;
}

interface LoadingExperience {
  metrics?: Record<string, CruxMetric>;
  overall_category?: string;
  origin_fallback?: boolean;
}

interface LighthouseAudit {
  numericValue?: number;
  displayValue?: string;
  title?: string;
  details?: { type?: string; overallSavingsMs?: number; items?: Array<{ url?: unknown; transferSize?: unknown; resourceType?: unknown }> };
}

interface PageSpeedResponse {
  id?: string;
  analysisUTCTimestamp?: string;
  loadingExperience?: LoadingExperience;
  originLoadingExperience?: LoadingExperience;
  lighthouseResult?: {
    requestedUrl?: string;
    finalUrl?: string;
    finalDisplayedUrl?: string;
    lighthouseVersion?: string;
    runtimeError?: { code?: string; message?: string };
    audits?: Record<string, LighthouseAudit>;
    categories?: { performance?: { score?: number | null } };
  };
  error?: { code?: number; message?: string; status?: string };
}

// ─── Parsing ─────────────────────────────────────────────────────────

/** A finite number, or null. Google omits a metric it could not produce; `0` would be a claim. */
function numeric(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function ratingOf(category: string | undefined): PageSpeedFieldMetric['rating'] | null {
  switch (category) {
    case 'FAST': return 'good';
    case 'AVERAGE': return 'needs-improvement';
    case 'SLOW': return 'poor';
    default: return null;
  }
}

/**
 * One CrUX metric, or null when Google reported none for it.
 *
 * CLS ARRIVES MULTIPLIED BY 100. The CrUX API carries percentiles as integers, so a real CLS of
 * 0.05 comes back as `5`. Storing it raw would report every store as catastrophically unstable —
 * `scale` is what undoes it, and it is why CLS is not read by the same path as the millisecond
 * metrics.
 */
function fieldMetric(metrics: Record<string, CruxMetric> | undefined, keys: string[], scale = 1): PageSpeedFieldMetric | null {
  for (const key of keys) {
    const metric = metrics?.[key];
    const percentile = numeric(metric?.percentile);
    const rating = ratingOf(metric?.category);
    if (percentile === null || !rating) continue;
    return { p75: percentile / scale, rating };
  }
  return null;
}

function overallOf(experience: LoadingExperience): PageSpeedField['overall'] {
  return ratingOf(experience.overall_category);
}

/**
 * The real-user half of the response, or null when there is none.
 *
 * Google sends `loadingExperience` for the url and `originLoadingExperience` for the whole domain,
 * and when the url itself has too few visits it copies the origin data into the first with
 * `origin_fallback` set. Either way the SCOPE is recorded, because origin numbers are not this
 * page's numbers. When neither half carries metrics there is no field data — which is the normal
 * state for a new store and is reported as "not enough real visits yet", not as a failure.
 */
function parseField(payload: PageSpeedResponse): PageSpeedField | null {
  const urlLevel = payload.loadingExperience;
  const originLevel = payload.originLoadingExperience;

  const useOrigin = !urlLevel?.metrics || Object.keys(urlLevel.metrics).length === 0 || urlLevel.origin_fallback === true;
  const experience = useOrigin ? (originLevel ?? urlLevel) : urlLevel;
  if (!experience?.metrics || Object.keys(experience.metrics).length === 0) return null;

  const metrics = experience.metrics;
  const field: PageSpeedField = {
    scope: useOrigin ? 'origin' : 'url',
    overall: overallOf(experience),
    lcp: fieldMetric(metrics, ['LARGEST_CONTENTFUL_PAINT_MS']),
    // Google renamed this metric when INP left the experimental stage; connections measured by
    // either vintage of the API have to read the same.
    inp: fieldMetric(metrics, ['INTERACTION_TO_NEXT_PAINT', 'EXPERIMENTAL_INTERACTION_TO_NEXT_PAINT']),
    cls: fieldMetric(metrics, ['CUMULATIVE_LAYOUT_SHIFT_SCORE'], 100),
    fcp: fieldMetric(metrics, ['FIRST_CONTENTFUL_PAINT_MS']),
    ttfb: fieldMetric(metrics, ['EXPERIMENTAL_TIME_TO_FIRST_BYTE', 'TIME_TO_FIRST_BYTE']),
  };

  // Metrics were present but none of the ones Rankvora AI reads. Nothing to show is not "all good".
  if (!field.lcp && !field.inp && !field.cls && !field.fcp && !field.ttfb) return null;
  return field;
}

/** How many downloaded files are kept per run: the heaviest, which are the ones to act on. */
const RESOURCE_LIMIT = 30;

/** Lighthouse's `network-requests` audit: one entry per file the page load asked for. */
function parseResources(audits: Record<string, LighthouseAudit> | undefined): PageSpeedResource[] {
  return (audits?.['network-requests']?.details?.items ?? [])
    .flatMap((item): PageSpeedResource[] => {
      const type = typeof item.resourceType === 'string' ? item.resourceType.toLowerCase() : '';
      const bytes = numeric(item.transferSize);
      if (type !== 'script' && type !== 'stylesheet' && type !== 'font') return [];
      // An inline `data:` file costs no request, and a size of zero came from the browser's cache.
      if (typeof item.url !== 'string' || !/^https?:\/\//i.test(item.url) || item.url.length > 600 || bytes === null || bytes <= 0) return [];
      return [{ url: item.url, bytes, type }];
    })
    .sort((a, b) => b.bytes - a.bytes)
    .slice(0, RESOURCE_LIMIT);
}

function parseLab(audits: Record<string, LighthouseAudit> | undefined): PageSpeedLab {
  const value = (id: string) => numeric(audits?.[id]?.numericValue);
  const resources = parseResources(audits);
  return {
    ...(resources.length > 0 ? { resources } : {}),
    lcpMs: value('largest-contentful-paint'),
    cls: value('cumulative-layout-shift'),
    tbtMs: value('total-blocking-time'),
    fcpMs: value('first-contentful-paint'),
    speedIndexMs: value('speed-index'),
    ttiMs: value('interactive'),
    serverResponseMs: value('server-response-time'),
  };
}

/**
 * The opportunities Lighthouse costed, biggest saving first.
 *
 * Only audits Lighthouse itself typed as an `opportunity` and gave a saving to. Every other audit
 * in the response is a diagnostic with no estimated gain, and ranking those by an invented number
 * would be the report telling a merchant what to do first on no evidence.
 */
function parseOpportunities(audits: Record<string, LighthouseAudit> | undefined): PageSpeedOpportunity[] {
  if (!audits) return [];
  return Object.entries(audits)
    .filter(([, audit]) => audit.details?.type === 'opportunity')
    // The saving is read BEFORE the row is built, so an opportunity Lighthouse costed at nothing
    // — or did not cost at all — is dropped rather than constructed with a zero that a later
    // filter has to catch. No number in the result is one this function chose.
    .flatMap(([id, audit]): PageSpeedOpportunity[] => {
      const savings = numeric(audit.details?.overallSavingsMs);
      if (savings === null || savings < MIN_SAVING_MS) return [];
      return [{
        id,
        title: audit.title ?? id,
        savingsMs: Math.round(savings),
        displayValue: audit.displayValue ?? null,
      }];
    })
    .sort((a, b) => b.savingsMs - a.savingsMs)
    .slice(0, OPPORTUNITY_LIMIT);
}

// ─── Calling Google ──────────────────────────────────────────────────

/**
 * Why a run failed, in words that name the remedy.
 *
 * Google's own message is not relayed verbatim: it is written for API developers, frequently
 * quotes the url back, and for quota errors reads as though the merchant's site were at fault.
 * The mapping is on Google's STATUS, which is stable, rather than on its prose.
 */
function describeApiFailure(status: number, googleStatus: string | undefined, subject: string): string {
  if (status === 429 || googleStatus === 'RESOURCE_EXHAUSTED') {
    // Shown to the merchant, who can do nothing about this server’s key or quota, so neither is named.
    // `npm run verify:pagespeed` tells the operator whether a key is set.
    return 'Google’s speed test is not available right now because Google rate-limited the request. Try again later.';
  }
  if (status === 400 || googleStatus === 'INVALID_ARGUMENT') {
    return `Google could not load ${subject} to measure it. It must be reachable from the public internet — check that it is not password-protected, blocked to bots, or behind a redirect loop.`;
  }
  if (status === 403 || googleStatus === 'PERMISSION_DENIED') {
    return 'Google refused this server’s PageSpeed Insights key. Check that the key is valid and that the PageSpeed Insights API is enabled on its Google Cloud project.';
  }
  if (status >= 500) {
    return 'Google’s PageSpeed Insights service could not complete the measurement. Try again shortly.';
  }
  return `Google’s PageSpeed Insights API refused the measurement (HTTP ${status}).`;
}

/**
 * What a Lighthouse run that started and then failed means, in the merchant's terms.
 *
 * A runtime error arrives with HTTP 200 and an otherwise well-formed body, so it has to be read
 * explicitly. Treated as success, it would store a report whose every metric is null and show it
 * as a measurement that found nothing wrong.
 */
function describeRuntimeError(code: string | undefined, subject: string): string {
  switch (code) {
    case 'NO_FCP':
      return `Google loaded ${subject} but nothing ever rendered, so there was nothing to measure. This usually means the page failed to paint within the timeout, or its content is blocked to Google’s browser.`;
    case 'ERRORED_DOCUMENT_REQUEST':
    case 'FAILED_DOCUMENT_REQUEST':
      return `Google could not load ${subject} at all. Check that the address exists, is reachable from the public internet and is not refusing requests from Google.`;
    case 'DNS_FAILURE':
      return 'Google could not resolve your storefront’s domain.';
    case 'NO_SPEEDLINE_FRAMES':
      return `Google loaded ${subject} but captured no frames to measure. Try the measurement again.`;
    default:
      return 'Google started the measurement but could not complete it. Try again shortly.';
  }
}

/** Shopify serves its "Restrict access" gate at /password for every url on a closed storefront. */
function isPasswordGate(url: string | null): boolean {
  if (!url) return false;
  try {
    return new URL(url).pathname.replace(/\/+$/, '').endsWith('/password');
  } catch {
    return false;
  }
}

/** The product or collection a URL names, ignoring host, language prefix, query and trailing slash. */
function resourceOf(url: string): string | null {
  try {
    const match = /\/(products|collections)\/([^/]+)\/?$/.exec(new URL(url).pathname);
    return match ? `${match[1]}/${decodeURIComponent(match[2]!).toLowerCase()}` : null;
  } catch {
    return null;
  }
}

const samePage = (requested: string, final: string) => resourceOf(requested) !== null && resourceOf(requested) === resourceOf(final);

/** A failed run, carrying the sentence the merchant should read. */
class PageSpeedRunError extends Error {}

/**
 * One measurement of one url on one strategy.
 *
 * Google loads the page in a real headless browser on its own hardware, so this is slow by nature
 * — tens of seconds is normal. The timeout is generous for that reason; cutting it short would
 * report a measurement that was about to succeed as a failure.
 */
async function measure(url: string, strategy: PageSpeedStrategy): Promise<PageSpeedReport> {
  const subject = pageKindOf(url) === 'home' ? 'your storefront' : 'that page';
  const endpoint = new URL(ENDPOINT);
  endpoint.searchParams.set('url', url);
  endpoint.searchParams.set('strategy', strategy);
  endpoint.searchParams.set('category', 'performance');
  if (env.pagespeedApiKey) endpoint.searchParams.set('key', env.pagespeedApiKey);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), env.pagespeedTimeoutMs);

  let response: Response;
  try {
    response = await fetch(endpoint, { signal: controller.signal });
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') {
      throw new PageSpeedRunError(
        `Google did not finish measuring your storefront within ${Math.round(env.pagespeedTimeoutMs / 1000)} seconds. A very heavy page can exceed this — try again, and if it keeps happening the page itself is the finding.`,
      );
    }
    throw new PageSpeedRunError('Could not reach Google’s PageSpeed Insights API from this server.');
  } finally {
    clearTimeout(timer);
  }

  const parsed: unknown = await response.json().catch(() => null);
  const payload = (parsed && typeof parsed === 'object' ? parsed : {}) as PageSpeedResponse;

  if (!response.ok) {
    // The key travels in the query string, so nothing from this request is ever logged whole.
    console.error(`[scorelo-pagespeed] ${strategy} run failed: HTTP ${response.status} ${payload.error?.status ?? ''}`.trim());
    throw new PageSpeedRunError(describeApiFailure(response.status, payload.error?.status, subject));
  }

  const lighthouse = payload.lighthouseResult;
  if (lighthouse?.runtimeError?.code) {
    throw new PageSpeedRunError(describeRuntimeError(lighthouse.runtimeError.code, subject));
  }
  if (!lighthouse) {
    throw new PageSpeedRunError('Google returned no Lighthouse result for your storefront.');
  }

  const finalUrl = lighthouse.finalDisplayedUrl ?? lighthouse.finalUrl ?? null;

  // The gate serves HTTP 200 for every url, so Lighthouse measures the password screen and scores
  // it well. Storing that as the storefront's performance would be a fabricated measurement of a
  // page no customer ever sees.
  if (isPasswordGate(finalUrl)) {
    throw new PageSpeedRunError(
      'Your storefront is password-protected, so Google measured the password screen instead of your store. Remove the storefront password (Shopify admin → Online Store → Preferences) to measure the real pages.',
    );
  }

  // A product that has gone, or a URL redirect, would otherwise file another page's numbers as this one's.
  if (pageKindOf(url) !== 'home' && finalUrl && !samePage(url, finalUrl)) {
    throw new PageSpeedRunError(`Google was redirected to ${finalUrl}, so it did not measure the page you gave. Use the address that page has now.`);
  }

  const score = numeric(lighthouse.categories?.performance?.score);

  return {
    strategy,
    page: pageKindOf(url),
    requestedUrl: url,
    finalUrl,
    // Lighthouse reports the category as a 0–1 fraction; 0–100 is how it is read everywhere else.
    performanceScore: score === null ? null : Math.round(score * 100),
    lab: parseLab(lighthouse.audits),
    field: parseField(payload),
    opportunities: parseOpportunities(lighthouse.audits),
    lighthouseVersion: lighthouse.lighthouseVersion ?? null,
    analyzedAt: payload.analysisUTCTimestamp ?? null,
    fetchedAt: new Date().toISOString(),
  };
}

// ─── Store lookup ────────────────────────────────────────────────────

const bareHost = (host: string) => host.toLowerCase().replace(/^www\./, '');

/** An http or https address as a URL; null for anything else. */
function webAddress(value: string | null | undefined): URL | null {
  if (!value) return null;
  try {
    const parsed = new URL(value.trim());
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * The public storefront url to measure.
 *
 * It comes from what SHOPIFY reported about the shop, never from a field the merchant can type into.
 * The store record's own address (`stores.url`) can be edited in Settings and typed in guided setup,
 * and the reading is shown as "your store's performance": measuring whatever sits there would let a
 * merchant point that number at any site on the internet. The addresses Shopify reported are
 *
 *   · the shop's primary domain as Shopify last gave it (`stores.shopify_profile`) — ignored when it was
 *     read from a different shop than the one now connected, because it describes someone else's store;
 *   · the connected shop's own myshopify address.
 *
 * `stores.url` is used only when its host is one of those (a leading "www." aside). That is what it holds
 * for a store whose address was filled in from Shopify and left alone, so those keep their readings. Any
 * other address there is ignored and the first of Shopify's is measured instead.
 *
 * No connected shop and no profile means Shopify has reported nothing: no storefront, so nothing to measure.
 */
async function storefrontUrlFor(storeId: number): Promise<string | null> {
  const [[store], [connection]] = await Promise.all([
    db.select({ url: stores.url, profile: stores.shopifyProfile }).from(stores).where(eq(stores.id, storeId)).limit(1),
    db
      .select({ shopDomain: shopifyConnections.shopDomain })
      .from(shopifyConnections)
      .where(and(eq(shopifyConnections.storeId, storeId), isNull(shopifyConnections.uninstalledAt)))
      .limit(1),
  ]);
  if (!store) return null;

  const facts = storedFacts(store.profile);
  const fromShopify = [
    facts && (!connection || facts.shopDomain.toLowerCase() === connection.shopDomain.toLowerCase()) ? webAddress(facts.url) : null,
    connection ? webAddress(`https://${connection.shopDomain}`) : null,
  ].filter((address): address is URL => address !== null);
  if (fromShopify.length === 0) return null;

  const saved = webAddress(store.url);
  if (saved && fromShopify.some((address) => bareHost(address.host) === bareHost(saved.host))) return saved.origin;
  return fromShopify[0]!.origin;
}

function rowToReport(row: typeof pagespeedReports.$inferSelect): PageSpeedReport {
  return {
    strategy: row.strategy as PageSpeedStrategy,
    page: pageKindOf(row.requestedUrl),
    requestedUrl: row.requestedUrl,
    finalUrl: row.finalUrl,
    performanceScore: row.performanceScore,
    // Every insert writes a lab object, so this is a guard rather than a path in use. Null-filled
    // rather than defaulted: if a row ever lacked one, the honest reading is "no lab metric", and
    // a zero would report a page that paints instantly.
    lab: (row.lab as PageSpeedLab | null) ?? {
      lcpMs: null, cls: null, tbtMs: null, fcpMs: null, speedIndexMs: null, ttiMs: null, serverResponseMs: null,
    },
    field: (row.field as PageSpeedField | null) ?? null,
    opportunities: (row.opportunities as PageSpeedOpportunity[] | null) ?? [],
    lighthouseVersion: row.lighthouseVersion,
    analyzedAt: row.analyzedAt?.toISOString() ?? null,
    fetchedAt: row.fetchedAt.toISOString(),
  };
}

/**
 * The newest measurement of the HOME PAGE for each strategy.
 *
 * One query per strategy rather than a window function: the table is append-only and the index is
 * (store, strategy, fetched_at), so each of these is a single index seek, and it keeps the audit
 * engine's read identical to the card's.
 *
 * OF THIS STOREFRONT ONLY. A store keeps its readings when a different shop is connected or its
 * address changes, and the old site's LCP, layout shift and score must not be graded or shown as the
 * current one's (latestPageReports does the same for product and collection pages). With no usable
 * storefront there is nothing to match, so there is no reading.
 */
export async function latestPageSpeedReports(storeId: number, knownStorefrontUrl?: string | null): Promise<PageSpeedReport[]> {
  const storefrontUrl = knownStorefrontUrl === undefined ? await storefrontUrlFor(storeId) : knownStorefrontUrl;
  if (!storefrontUrl) return [];
  const rows = await Promise.all(
    PAGESPEED_STRATEGIES.map(async (strategy) => {
      const [row] = await db
        .select()
        .from(pagespeedReports)
        .where(and(
          eq(pagespeedReports.storeId, storeId),
          eq(pagespeedReports.strategy, strategy),
          or(eq(pagespeedReports.requestedUrl, storefrontUrl), startsWith(pagespeedReports.requestedUrl, `${storefrontUrl}/`)),
          // A product or collection run is not the storefront's own reading.
          notLike(pagespeedReports.requestedUrl, '%/products/%'),
          notLike(pagespeedReports.requestedUrl, '%/collections/%'),
        ))
        .orderBy(desc(pagespeedReports.fetchedAt))
        .limit(1);
      return row ?? null;
    }),
  );
  return rows.filter((row): row is NonNullable<typeof row> => row !== null).map(rowToReport);
}

/**
 * `column` starts with `prefix`. Not LIKE: D1 refuses a LIKE pattern over 50 bytes, and a storefront
 * address plus "/collections/%" passes that for an ordinary long shop handle. substr() takes any length.
 */
function startsWith(column: AnyColumn, prefix: string) {
  return sql`substr(${column}, 1, ${[...prefix].length}) = ${prefix}`;
}

/**
 * The newest product-page and collection-page readings per strategy — of THIS storefront only, so a
 * page of a shop that was connected earlier is never shown as one of this shop's.
 */
export async function latestPageReports(storeId: number, storefrontUrl: string): Promise<PageSpeedReport[]> {
  const found = await Promise.all(
    (['products', 'collections'] as const).map(async (folder) => {
      const rows = await db
        .select()
        .from(pagespeedReports)
        .where(and(eq(pagespeedReports.storeId, storeId), startsWith(pagespeedReports.requestedUrl, `${storefrontUrl}/${folder}/`)))
        .orderBy(desc(pagespeedReports.fetchedAt))
        .limit(10);
      const latest = PAGESPEED_STRATEGIES.map((strategy) => rows.find((row) => row.strategy === strategy));
      // Both devices of one page: the other device's older reading of a different page is not shown beside it.
      const page = rows[0]?.requestedUrl;
      return latest.filter((row): row is NonNullable<typeof row> => row !== undefined && row.requestedUrl === page);
    }),
  );
  return found.flat().map(rowToReport);
}

/** What an audit reads: every stored measurement of the storefront and why the last home-page run failed. */
export async function pageSpeedInputs(storeId: number): Promise<{ reports: PageSpeedReport[]; pageReports: PageSpeedReport[]; lastError: string | null }> {
  const storefrontUrl = await storefrontUrlFor(storeId);
  const [reports, pageReports, connector] = await Promise.all([
    latestPageSpeedReports(storeId, storefrontUrl),
    storefrontUrl ? latestPageReports(storeId, storefrontUrl) : Promise.resolve([]),
    readConnectorRow(storeId, 'pagespeed'),
  ]);
  return { reports, pageReports, lastError: connector?.notice ?? null };
}

// ─── The two operations the connector offers ─────────────────────────

export async function getPageSpeedStatus(storeId: number): Promise<PageSpeedStatus> {
  // The address is worked out once, so the readings below are read for the same address that is reported.
  const address = storefrontUrlFor(storeId);
  const [storefrontUrl, reports, connector] = await Promise.all([
    address,
    address.then((url) => latestPageSpeedReports(storeId, url)),
    readConnectorRow(storeId, 'pagespeed'),
  ]);

  return {
    keyed: pagespeedKeyed(),
    storefrontUrl,
    reports,
    pageReports: storefrontUrl ? await latestPageReports(storeId, storefrontUrl) : [],
    // From the rows themselves, so a stored measurement and the time attributed to it can never
    // disagree — rather than from the connector row, which is display state.
    lastMeasuredAt: reports.reduce(
      (latest: string | null, report: PageSpeedReport) => (latest === null || report.fetchedAt > latest ? report.fetchedAt : latest),
      null as string | null,
    ),
    lastError: connector?.notice ?? null,
  };
}

/** Runs one URL on both strategies and stores whatever Google returned. */
async function measureAndStore(storeId: number, url: string): Promise<{ measured: number; failures: string[] }> {
  const settled = await Promise.allSettled(
    PAGESPEED_STRATEGIES.map((strategy) => measure(url, strategy)),
  );

  const measured: PageSpeedReport[] = [];
  const failures: string[] = [];
  settled.forEach((result, index) => {
    if (result.status === 'fulfilled') measured.push(result.value);
    else {
      const reason = result.reason instanceof PageSpeedRunError
        ? result.reason.message
        : 'The measurement could not be completed.';
      failures.push(`${PAGESPEED_STRATEGIES[index]}: ${reason}`);
    }
  });

  if (measured.length > 0) {
    await db.insert(pagespeedReports).values(
      measured.map((report) => ({
        storeId,
        requestedUrl: report.requestedUrl,
        finalUrl: report.finalUrl,
        strategy: report.strategy,
        performanceScore: report.performanceScore,
        lab: report.lab,
        field: report.field,
        opportunities: report.opportunities,
        lighthouseVersion: report.lighthouseVersion,
        analyzedAt: report.analyzedAt ? new Date(report.analyzedAt) : null,
        fetchedAt: new Date(report.fetchedAt),
      })),
    );
  }

  return { measured: measured.length, failures };
}

/** The home page run, recorded on the connector's row as well. */
async function measureStorefront(storeId: number, storefrontUrl: string) {
  const outcome = await measureAndStore(storeId, storefrontUrl);
  const { measured, failures } = outcome;

  // The row records exactly what happened: a clean run clears the notice, a partial run keeps the
  // half that failed on screen beside the half that worked, and a total failure says so.
  if (measured === PAGESPEED_STRATEGIES.length) {
    await markConnectorSynced(storeId, 'pagespeed', storefrontUrl);
  } else if (measured > 0) {
    await markConnectorSynced(storeId, 'pagespeed', storefrontUrl, failures.join(' '));
  } else {
    await markConnectorState(storeId, 'pagespeed', 'needs_attention', failures.join(' '));
  }
  return outcome;
}

async function requireStorefront(storeId: number): Promise<string> {
  const storefrontUrl = await storefrontUrlFor(storeId);
  if (!storefrontUrl) {
    throw new ApiError(
      409,
      'No storefront to measure. Connect your Shopify store first — PageSpeed Insights measures the public storefront.',
      'PAGESPEED_NO_STOREFRONT',
    );
  }
  return storefrontUrl;
}

/**
 * The store's claim on "a speed test is running", shared by the home page test and the product or
 * collection page test: each costs the same two calls to Google on the same quota. It is a stored row,
 * not a variable in this process, because the app runs as several Workers and a double click can land
 * on two of them. Without it a double click, or a second tab, ran the pair twice — twice the quota, and
 * two near-identical readings stored.
 *
 * The time limit is only for a test that died without giving the claim back. It is a little longer than
 * a test can take (both measurements are cut off after `pagespeedTimeoutMs`), so one that is still waiting
 * on Google never loses its claim.
 *
 * Only the merchant's own button takes it. The refresh beside an analysis (startPageSpeedRefresh) does
 * not: it measures at most once a day, and an analysis must not go without its reading because the
 * merchant happened to press the button.
 */
const RUN_CLAIM_KEY = 'pagespeed-run-lock';
const runClaimTtlMs = () => env.pagespeedTimeoutMs + 60_000;

function withRunClaim<T>(storeId: number, task: () => Promise<T>): Promise<T> {
  return withStoreClaim(
    storeId,
    RUN_CLAIM_KEY,
    runClaimTtlMs(),
    () => new ApiError(409, 'A speed test is already running for this store. Wait for it to finish.', 'PAGESPEED_RUN_IN_PROGRESS'),
    task,
  );
}

/**
 * Measures the storefront on both strategies and stores what Google returned.
 *
 * BOTH ARE ATTEMPTED INDEPENDENTLY and a partial result is kept. Mobile and desktop are separate
 * measurements of separate emulated devices; one failing says nothing about the other, and
 * discarding a good mobile measurement because desktop hit a quota limit would throw away the
 * more important of the two.
 */
export async function runPageSpeedMeasurement(storeId: number): Promise<PageSpeedStatus> {
  const storefrontUrl = await requireStorefront(storeId);
  const { measured, failures } = await withRunClaim(storeId, () => measureStorefront(storeId, storefrontUrl));

  if (measured === 0) {
    // Every strategy failed for the same underlying reason often enough that relaying one of them
    // is more useful than a generic line. 502: Rankvora AI is fine, Google's answer was not.
    throw new ApiError(502, failures[0] ?? 'The measurement could not be completed.', 'PAGESPEED_RUN_FAILED');
  }

  return getPageSpeedStatus(storeId);
}

// ─── One product page, one collection page ───────────────────────────

/**
 * The storefront URL of the product or collection the merchant named.
 *
 * The merchant may paste a whole address or just its path, but only the HANDLE is taken from it:
 * the URL measured is built on the store's own storefront, and an address on any other site is
 * refused, so a "your store's performance" number can never be aimed somewhere else.
 */
async function pageUrlFor(storeId: number, storefrontUrl: string, kind: 'product' | 'collection', address: string): Promise<string> {
  const invalid = (message: string) => new ApiError(422, message, 'PAGESPEED_PAGE_INVALID');
  const example = kind === 'product' ? '/products/your-product' : '/collections/your-collection';

  let parsed: URL;
  try {
    const typed = address.trim();
    // "www.store.com/products/x" is how an address is often copied; read it as the full address it means.
    parsed = new URL(/^[^/]+\.[a-z]{2,}\//i.test(typed) ? `https://${typed}` : typed, storefrontUrl);
  } catch {
    throw invalid(`Enter the address of a ${kind} page on your store, such as ${example}.`);
  }

  const own = new Set([bareHost(new URL(storefrontUrl).host)]);
  const [connection] = await db
    .select({ shopDomain: shopifyConnections.shopDomain })
    .from(shopifyConnections)
    .where(and(eq(shopifyConnections.storeId, storeId), isNull(shopifyConnections.uninstalledAt)))
    .limit(1);
  if (connection) own.add(bareHost(connection.shopDomain));
  if (!own.has(bareHost(parsed.host))) throw invalid(`That address is not on your store. Enter a ${kind} page of ${storefrontUrl}.`);

  // Shopify also serves a product under its collection, and every page under a language prefix.
  const path = kind === 'product'
    ? /^(?:\/[a-z]{2}(?:-[a-z]{2})?)?(?:\/collections\/[^/]+)?\/products\/([^/]+)\/?$/i
    : /^(?:\/[a-z]{2}(?:-[a-z]{2})?)?\/collections\/([^/]+)\/?$/i;
  const segment = path.exec(parsed.pathname)?.[1];
  let handle = '';
  try {
    handle = segment ? decodeURIComponent(segment) : '';
  } catch {
    handle = '';
  }
  if (!handle || handle.length > 255 || /[\s/?#\\]/.test(handle)) {
    throw invalid(`That is not a ${kind} page address. It looks like ${example}.`);
  }
  return `${storefrontUrl}/${kind}s/${encodeURIComponent(handle)}`;
}

/** Measures one product or collection page on both strategies. */
export async function runPageSpeedPageMeasurement(storeId: number, kind: 'product' | 'collection', address: string): Promise<PageSpeedStatus> {
  const storefrontUrl = await requireStorefront(storeId);
  const url = await pageUrlFor(storeId, storefrontUrl, kind, address);
  // The connector's own verdict is about the storefront; a page that cannot be measured is told to the caller.
  const { measured, failures } = await withRunClaim(storeId, () => measureAndStore(storeId, url));
  if (measured === 0) throw new ApiError(502, failures[0] ?? 'The measurement could not be completed.', 'PAGESPEED_RUN_FAILED');
  return getPageSpeedStatus(storeId);
}

// ─── Keeping readings current around an analysis ─────────────────────

/** A reading older than this is taken again when the store is next analysed. */
export const PAGESPEED_REFRESH_AFTER_MS = 24 * 60 * 60 * 1000;

/** When the app last tried on its own — so a run that fails is not retried by every analysis (quota). */
const AUTO_ATTEMPT_DOCUMENT = 'pagespeed-auto';

export type PageSpeedRefreshOutcome = 'not-needed' | 'measured' | 'failed';

export interface PageSpeedRefresh {
  /** Settles when the home page has been dealt with. Never rejects. */
  home: Promise<PageSpeedRefreshOutcome>;
  /** Settles when every run this refresh started has finished. Never rejects. */
  done: Promise<void>;
}

/**
 * The pages whose readings are older than a day: the home page (also when it has never been
 * measured), and the product and collection pages the merchant chose to measure.
 */
async function stalePages(storeId: number, now: number): Promise<{ page: PageSpeedPageKind; url: string }[]> {
  const storefrontUrl = await storefrontUrlFor(storeId);
  if (!storefrontUrl) return [];
  const [home, pages] = await Promise.all([latestPageSpeedReports(storeId, storefrontUrl), latestPageReports(storeId, storefrontUrl)]);
  const freshSince = new Date(now - PAGESPEED_REFRESH_AFTER_MS).toISOString();
  const stale = (reports: PageSpeedReport[]) =>
    PAGESPEED_STRATEGIES.some((strategy) => !reports.some((report) => report.strategy === strategy && report.fetchedAt > freshSince));

  const targets: { page: PageSpeedPageKind; url: string }[] = [];
  if (stale(home)) targets.push({ page: 'home', url: storefrontUrl });
  for (const page of ['product', 'collection'] as const) {
    const readings = pages.filter((report) => report.page === page);
    if (readings[0] && stale(readings)) targets.push({ page, url: readings[0].requestedUrl });
  }
  return targets;
}

/**
 * Starts re-measuring whatever is stale and returns at once. Failure is recorded the way a manual
 * run records it and otherwise only logged — an analysis must never fail, or wait long, for Google.
 *
 * Pages are measured one after another (two devices at a time), so the refresh holds at most two of
 * a Worker's six simultaneous connections while the analysis is reading the store.
 */
export function startPageSpeedRefresh(storeId: number): PageSpeedRefresh {
  let homeSettled!: (outcome: PageSpeedRefreshOutcome) => void;
  const home = new Promise<PageSpeedRefreshOutcome>((resolve) => { homeSettled = resolve; });
  const failed = (error: unknown) =>
    console.warn(`[scorelo-pagespeed] refresh for store ${storeId} did not complete — ${describeError(error)}`);

  const done = (async () => {
    const now = Date.now();
    const targets = await stalePages(storeId, now);
    if (targets.length === 0) return;
    const last = await readDocument<{ attemptedAt?: string }>(storeId, AUTO_ATTEMPT_DOCUMENT);
    if (last?.attemptedAt && now - Date.parse(last.attemptedAt) < PAGESPEED_REFRESH_AFTER_MS) return;
    await writeDocument(storeId, AUTO_ATTEMPT_DOCUMENT, { attemptedAt: new Date(now).toISOString() });

    if (targets[0]!.page !== 'home') homeSettled('not-needed');
    for (const target of targets) {
      try {
        if (target.page === 'home') {
          const { measured } = await measureStorefront(storeId, target.url);
          homeSettled(measured > 0 ? 'measured' : 'failed');
        } else {
          await measureAndStore(storeId, target.url);
        }
      } catch (error) {
        failed(error);
        if (target.page === 'home') homeSettled('failed');
      }
    }
  })()
    .catch(failed)
    // Whatever happened above, nobody is left waiting. A promise settles once; this is a no-op after the first.
    .finally(() => homeSettled('not-needed'));

  return { home, done };
}

/** How long an analysis that is otherwise ready waits for a measurement already under way. */
export const PAGESPEED_GRACE_MS = 10_000;

/**
 * The readings an analysis should score while a refresh runs beside it: what the refresh stored, if
 * it gets there within `graceMs`; otherwise `current`, marked as still being measured. Never throws.
 */
export async function settledPageSpeed(
  storeId: number,
  current: SnapshotPageSpeed | undefined,
  refresh: PageSpeedRefresh,
  graceMs = PAGESPEED_GRACE_MS,
): Promise<SnapshotPageSpeed | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const outcome = await Promise.race([
    refresh.home,
    new Promise<'pending'>((resolve) => { timer = setTimeout(() => resolve('pending'), graceMs); }),
  ]);
  clearTimeout(timer);

  if (outcome === 'pending') return current && { ...current, measuring: true };
  if (outcome === 'not-needed') return current;
  try {
    return await pageSpeedInputs(storeId);
  } catch (error) {
    console.warn(`[scorelo-pagespeed] store ${storeId}: the new reading could not be read back — ${describeError(error)}`);
    return current;
  }
}
