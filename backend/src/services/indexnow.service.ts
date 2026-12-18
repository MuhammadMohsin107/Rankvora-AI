import { randomUUID } from 'node:crypto';
import { env } from '../config/env.js';
import { ApiError } from '../middleware/error.js';
import { describeError } from '../lib/logger.js';
import { getAiDiscoveryConfig } from './ai-discovery.service.js';
import { readDocument, updateDocument } from './store-document.service.js';
import { fetchPublic, readSitemap, resolveStorefront, type SitemapReading, type SitemapUrl, type Storefront } from './storefront-publishing.js';

/**
 * ─── IndexNow submission ─────────────────────────────────────────────
 * Tells Bing, Yandex, Naver, Seznam and Yep that pages changed, through api.indexnow.org.
 *
 * Protocol (indexnow.org/documentation): a JSON POST of { host, key, keyLocation, urlList } with at
 * most 10,000 URLs. The key file at keyLocation must contain the key; a file at the site root
 * authorises every URL on the host. HTTP 200 means the URLs were received; 202 means received but
 * the key not yet validated; 400, 403, 422 and 429 are refusals.
 *
 * WHAT IS RECORDED IS WHAT HAPPENED. Every attempt is written to the log with the HTTP status that
 * came back. Only 200 is called accepted. A 202 is reported as unconfirmed, and an attempt that
 * never reached IndexNow is reported as not sent.
 *
 * THE KEY FILE IS CHECKED FIRST. A stock Shopify storefront cannot host a root file, so whether the
 * file is really readable at its address is the thing most likely to be wrong. Nothing is sent
 * until a request for it returns the key.
 */

export const INDEXNOW_ENDPOINT = 'https://api.indexnow.org/indexnow';
export const INDEXNOW_BATCH_SIZE = 10_000;
/** The API's JSON body limit holds this many hand-picked addresses comfortably. */
export const MAX_SELECTED_URLS = 500;

const SETTINGS_DOCUMENT = 'indexnow';
const LOG_DOCUMENT = 'indexnow-log';
const MAX_LOG_ENTRIES = 50;
const SAMPLE_URLS = 5;
const SUBMIT_TIMEOUT_MS = 30_000;
const KEY_PATTERN = /^[a-f0-9]{8,128}$/i;

export type KeyVerdict =
  | 'ok'
  | 'ok-redirect'
  | 'missing'
  | 'mismatch'
  | 'html'
  | 'password'
  | 'http-error'
  | 'redirect-elsewhere'
  | 'unreachable';

export interface KeyFileCheck {
  url: string;
  finalUrl: string;
  verdict: KeyVerdict;
  /** True when the file really returned the key, so a submission is worth sending. */
  usable: boolean;
  httpStatus: number | null;
  explanation: string;
  checkedAt: string;
}

export type SubmitMode = 'all' | 'changed' | 'selected';
export type SubmitTrigger = 'manual' | 'after-analysis';
export type SubmitOutcome = 'accepted' | 'pending' | 'rejected' | 'failed' | 'partial' | 'not-sent' | 'nothing-to-send';

export interface SubmissionRecord {
  id: string;
  at: string;
  trigger: SubmitTrigger;
  mode: SubmitMode;
  outcome: SubmitOutcome;
  /** The status of the request that decided the outcome. Null when no answer came back. */
  httpStatus: number | null;
  /** Addresses this attempt set out to submit. */
  urlCount: number;
  /** Addresses in requests IndexNow answered with 200 or 202. */
  receivedCount: number;
  batches: Array<{ urls: number; httpStatus: number | null }>;
  explanation: string;
  /** What IndexNow wrote back with a refusal, cut short. */
  responseDetail: string | null;
  keyFile: { url: string; verdict: KeyVerdict; httpStatus: number | null } | null;
  sampleUrls: string[];
}

export interface IndexNowSettings {
  autoSubmit: boolean;
  /** When the sitemap behind the last complete submission was read. "Changed since" starts here. */
  baselineAt: string | null;
  /** Set from a Retry-After header. Nothing is sent before it. */
  retryNotBefore: string | null;
}

export type SubmitRequest = { mode: 'all' } | { mode: 'changed' } | { mode: 'selected'; urls: string[] };

const settingsOf = (saved: Partial<IndexNowSettings> | null): IndexNowSettings => ({
  autoSubmit: saved?.autoSubmit === true,
  baselineAt: saved?.baselineAt ?? null,
  retryNotBefore: saved?.retryNotBefore ?? null,
});

export async function readIndexNowSettings(storeId: number): Promise<IndexNowSettings> {
  return settingsOf(await readDocument<Partial<IndexNowSettings>>(storeId, SETTINGS_DOCUMENT));
}

/**
 * The patch is put on the settings as they are stored when the write is made (updateDocument), not on
 * the settings read when the request began. A submission saves its baseline a good while after it starts,
 * so a switch turned over meanwhile would otherwise be written back with the old baseline, or the other way round.
 */
async function updateSettings(storeId: number, patch: Partial<IndexNowSettings>): Promise<IndexNowSettings> {
  return updateDocument<Partial<IndexNowSettings>, IndexNowSettings>(storeId, SETTINGS_DOCUMENT, (saved) => {
    const next = { ...settingsOf(saved), ...patch };
    return { write: next, result: next };
  });
}

export const setIndexNowAutoSubmit = (storeId: number, autoSubmit: boolean) => updateSettings(storeId, { autoSubmit });

export async function listSubmissions(storeId: number): Promise<SubmissionRecord[]> {
  const saved = await readDocument<{ entries?: SubmissionRecord[] }>(storeId, LOG_DOCUMENT);
  return saved?.entries ?? [];
}

/**
 * Adds the attempt to the front of the log through updateDocument, so attempts that end at the same
 * moment (a manual submission and the one after an analysis) all stay in it.
 */
async function logSubmission(storeId: number, record: SubmissionRecord): Promise<SubmissionRecord> {
  await updateDocument<{ entries?: SubmissionRecord[] }, void>(storeId, LOG_DOCUMENT, (saved) => ({
    write: { entries: [record, ...(saved?.entries ?? [])].slice(0, MAX_LOG_ENTRIES) },
    result: undefined,
  }));
  return record;
}

/** Hosts Shopify itself serves a store's uploaded files from. */
function isShopifyFileHost(host: string, storefront: Storefront): boolean {
  return host === storefront.host || host === 'cdn.shopify.com' || host === storefront.shopDomain;
}

/** Requests the key file for real and says what came back. */
export async function verifyKeyFile(storefront: Storefront, key: string): Promise<KeyFileCheck> {
  const url = `${storefront.origin}/${key}.txt`;
  const response = await fetchPublic(url, { accept: 'text/plain', maxBytes: 4_096 });
  const answer = (verdict: KeyVerdict, explanation: string): KeyFileCheck => ({
    url,
    finalUrl: response.finalUrl,
    verdict,
    usable: verdict === 'ok' || verdict === 'ok-redirect',
    httpStatus: response.status || null,
    explanation,
    checkedAt: new Date().toISOString(),
  });

  if (response.passwordGated) {
    return answer('password', 'Your storefront is password protected, so search engines cannot read the key file. Remove the password under Online Store → Preferences in Shopify.');
  }
  if (response.error) return answer('unreachable', `${url} could not be read: ${response.error}.`);
  if (response.status === 404 || response.status === 410) {
    return answer('missing', `${url} answered HTTP ${response.status}: the key file is not published.`);
  }
  if (response.status < 200 || response.status >= 300) {
    return answer('http-error', `${url} answered HTTP ${response.status}. It has to answer 200 with the key.`);
  }
  const body = response.body.trim();
  if (/^<(!doctype|html)\b/i.test(body) || /text\/html/i.test(response.contentType)) {
    return answer('html', `${url} returned an HTML page, not the key file. Your theme is answering that address, so the file is not published there.`);
  }
  if (body.toLowerCase() !== key.toLowerCase()) {
    return answer('mismatch', `${url} returned something other than your key. The file must contain the key and nothing else.`);
  }
  if (response.redirects.length === 0) return answer('ok', `${url} returns your key.`);

  const finalHost = new URL(response.finalUrl).host;
  if (!isShopifyFileHost(finalHost, storefront)) {
    return answer('redirect-elsewhere', `${url} redirects to ${finalHost}, which is neither your store nor Shopify’s file host, so it does not show that you control ${storefront.host}.`);
  }
  return answer(
    'ok-redirect',
    `${url} redirects to ${response.finalUrl}, which returns your key. IndexNow’s documentation does not say whether search engines follow a redirect, so only a submission that is accepted shows that this works.`,
  );
}

/** Verifies the key file for the store's saved key. Not logged: nothing is submitted. */
export async function checkStoreKeyFile(storeId: number): Promise<KeyFileCheck> {
  const key = await requireKey(storeId);
  return verifyKeyFile(await resolveStorefront(storeId), key);
}

async function requireKey(storeId: number): Promise<string> {
  const { indexNowKey } = await getAiDiscoveryConfig(storeId);
  if (!indexNowKey || !KEY_PATTERN.test(indexNowKey)) {
    throw new ApiError(409, 'Save an IndexNow key first, then publish the key file.', 'INDEXNOW_NO_KEY');
  }
  return indexNowKey;
}

/** `lastmod` as a time. A date with no time counts as the end of that day, so nothing is missed. */
function lastModified(lastmod: string | null): number | null {
  if (!lastmod) return null;
  const time = Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(lastmod) ? `${lastmod}T23:59:59Z` : lastmod);
  return Number.isNaN(time) ? null : time;
}

export function changedSince(urls: SitemapUrl[], since: string): { urls: string[]; undated: number } {
  const from = Date.parse(since);
  const changed: string[] = [];
  let undated = 0;
  for (const entry of urls) {
    const time = lastModified(entry.lastmod);
    if (time === null) undated += 1;
    else if (time > from) changed.push(entry.url);
  }
  return { urls: changed, undated };
}

/**
 * Turns what the merchant typed (paths or full addresses) into addresses on the storefront.
 * Anything that is not on the store's own host is refused by name rather than dropped quietly.
 */
export function normaliseSelected(inputs: string[], storefront: Storefront): string[] {
  const urls = new Set<string>();
  const refused: string[] = [];
  for (const raw of inputs) {
    const text = raw.trim();
    if (!text) continue;
    try {
      const address = text.startsWith('/') && !text.startsWith('//')
        ? new URL(text, storefront.origin)
        : new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`);
      if (address.host !== storefront.host || address.username || address.password) {
        refused.push(text);
        continue;
      }
      address.protocol = 'https:';
      address.hash = '';
      urls.add(address.toString());
    } catch {
      refused.push(text);
    }
  }
  if (refused.length > 0) {
    const shown = refused.slice(0, 5).join(', ');
    const more = refused.length > 5 ? ` and ${refused.length - 5} more` : '';
    throw new ApiError(400, `These are not addresses on ${storefront.host}: ${shown}${more}. Enter paths such as /products/name, or full addresses on your store.`, 'INDEXNOW_URL_NOT_ON_STORE');
  }
  if (urls.size === 0) throw new ApiError(400, 'Enter at least one page address.', 'INDEXNOW_NO_URLS');
  if (urls.size > MAX_SELECTED_URLS) {
    throw new ApiError(400, `Submit at most ${MAX_SELECTED_URLS} hand-picked addresses at a time.`, 'INDEXNOW_TOO_MANY_URLS');
  }
  return [...urls];
}

interface BatchAnswer {
  status: number | null;
  detail: string | null;
  retryAfter: string | null;
  error: string | null;
}

async function postBatch(payload: object): Promise<BatchAnswer> {
  try {
    const response = await fetch(INDEXNOW_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json; charset=utf-8', 'User-Agent': env.crawlUserAgent },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(SUBMIT_TIMEOUT_MS),
    });
    const text = (await response.text()).trim();
    return {
      status: response.status,
      detail: text && response.status >= 300 ? text.slice(0, 500) : null,
      retryAfter: response.headers.get('retry-after'),
      error: null,
    };
  } catch (error) {
    const timedOut = error instanceof Error && error.name === 'TimeoutError';
    return { status: null, detail: null, retryAfter: null, error: timedOut ? 'it did not answer in time' : error instanceof Error ? error.message : 'network error' };
  }
}

const received = (status: number | null) => status === 200 || status === 202;

/** Retry-After as a time: a number of seconds, or a date. Null when the header says neither. */
function retryTime(header: string | null): string | null {
  if (!header) return null;
  const time = /^\d+$/.test(header.trim()) ? Date.now() + Number(header.trim()) * 1000 : Date.parse(header);
  return Number.isNaN(time) ? null : new Date(time).toISOString();
}

const addresses = (count: number) => `${count.toLocaleString('en-US')} ${count === 1 ? 'address' : 'addresses'}`;

function refusal(answer: BatchAnswer, storefront: Storefront, keyFile: KeyFileCheck): string {
  const status = answer.status;
  if (status === null) return `api.indexnow.org could not be reached: ${answer.error}. Nothing was accepted.`;
  if (status === 400) return 'IndexNow refused the request as badly formed (HTTP 400). Nothing was accepted.';
  if (status === 403) {
    return `IndexNow could not validate your key (HTTP 403): it did not find the key in ${keyFile.url}.${keyFile.verdict === 'ok-redirect' ? ' Your key file is served through a redirect, which this answer suggests IndexNow did not follow.' : ''} Nothing was accepted.`;
  }
  if (status === 422) {
    return `IndexNow refused the addresses (HTTP 422): they do not belong to ${storefront.host}, or the key does not match. Nothing was accepted.`;
  }
  if (status === 429) {
    const until = retryTime(answer.retryAfter);
    return `IndexNow says too many requests were made (HTTP 429).${until ? ` It asked for no more until ${until}.` : ' Try again later.'} Nothing was accepted.`;
  }
  if (status >= 500) return `IndexNow had a fault of its own (HTTP ${status}). Nothing was accepted; try again later.`;
  return `IndexNow answered HTTP ${status}, which is not an acceptance. Nothing was accepted.`;
}

interface Attempt {
  storeId: number;
  trigger: SubmitTrigger;
  mode: SubmitMode;
}

function record(attempt: Attempt, fields: Partial<SubmissionRecord> & Pick<SubmissionRecord, 'outcome' | 'explanation'>): SubmissionRecord {
  return {
    id: randomUUID(),
    at: new Date().toISOString(),
    trigger: attempt.trigger,
    mode: attempt.mode,
    httpStatus: null,
    urlCount: 0,
    receivedCount: 0,
    batches: [],
    responseDetail: null,
    keyFile: null,
    sampleUrls: [],
    ...fields,
  };
}

function assertNotWaiting(settings: IndexNowSettings): void {
  if (settings.retryNotBefore && Date.parse(settings.retryNotBefore) > Date.now()) {
    throw new ApiError(429, `IndexNow asked for no more requests until ${settings.retryNotBefore}. Nothing was sent.`, 'INDEXNOW_RETRY_LATER');
  }
}

/**
 * Submits to IndexNow and records the attempt.
 *
 * Throws, without recording anything, only when there is nothing to attempt: no key, a Retry-After
 * still running, "changed" with no earlier submission, or addresses that are not the store's.
 */
export async function submitToIndexNow(storeId: number, request: SubmitRequest, trigger: SubmitTrigger = 'manual'): Promise<SubmissionRecord> {
  const key = await requireKey(storeId);
  const settings = await readIndexNowSettings(storeId);
  assertNotWaiting(settings);
  if (request.mode === 'changed' && !settings.baselineAt) {
    throw new ApiError(409, 'Nothing has been submitted from here yet, so there is no date to compare with. Submit all pages once first.', 'INDEXNOW_NO_BASELINE');
  }

  const attempt: Attempt = { storeId, trigger, mode: request.mode };
  const storefront = await resolveStorefront(storeId);
  const selected = request.mode === 'selected' ? normaliseSelected(request.urls, storefront) : null;

  const keyFile = await verifyKeyFile(storefront, key);
  const keyFileSummary = { url: keyFile.url, verdict: keyFile.verdict, httpStatus: keyFile.httpStatus };
  if (!keyFile.usable) {
    return logSubmission(storeId, record(attempt, {
      outcome: 'not-sent',
      explanation: `Nothing was sent to IndexNow. ${keyFile.explanation}`,
      keyFile: keyFileSummary,
      urlCount: selected?.length ?? 0,
    }));
  }

  let urls: string[];
  let reading: SitemapReading | null = null;
  let note = '';
  if (selected) {
    urls = selected;
  } else {
    try {
      reading = await readSitemap(storefront);
    } catch (error) {
      return logSubmission(storeId, record(attempt, {
        outcome: 'not-sent',
        explanation: `Nothing was sent to IndexNow. ${error instanceof Error ? error.message : 'The sitemap could not be read.'}`,
        keyFile: keyFileSummary,
      }));
    }
    if (request.mode === 'changed') {
      const changed = changedSince(reading.urls, settings.baselineAt as string);
      urls = changed.urls;
      if (changed.undated > 0) note += ` ${addresses(changed.undated)} in the sitemap carry no date and were not counted as changed.`;
    } else {
      urls = reading.urls.map((entry) => entry.url);
    }
    if (reading.problems.length > 0) note += ` ${reading.problems.length} part(s) of the sitemap could not be read, so the list is incomplete.`;
    if (reading.truncated) note += ' The sitemap is larger than can be read in one go, so the list is incomplete.';
  }

  const sampleUrls = urls.slice(0, SAMPLE_URLS);
  if (urls.length === 0) {
    return logSubmission(storeId, record(attempt, {
      outcome: 'nothing-to-send',
      explanation: `${request.mode === 'changed' ? `No page in the sitemap has changed since ${settings.baselineAt}.` : 'The sitemap lists no pages on your store’s domain.'} Nothing was sent.${note}`,
      keyFile: keyFileSummary,
    }));
  }

  const batches: SubmissionRecord['batches'] = [];
  let last: BatchAnswer = { status: null, detail: null, retryAfter: null, error: null };
  let receivedCount = 0;
  for (let start = 0; start < urls.length; start += INDEXNOW_BATCH_SIZE) {
    const urlList = urls.slice(start, start + INDEXNOW_BATCH_SIZE);
    last = await postBatch({ host: storefront.host, key, keyLocation: keyFile.url, urlList });
    batches.push({ urls: urlList.length, httpStatus: last.status });
    if (!received(last.status)) break;
    receivedCount += urlList.length;
  }

  const allReceived = receivedCount === urls.length;
  const unconfirmed = batches.some((batch) => batch.httpStatus === 202);
  let outcome: SubmitOutcome;
  let explanation: string;
  if (allReceived && !unconfirmed) {
    outcome = 'accepted';
    explanation = `IndexNow accepted ${addresses(urls.length)} (HTTP 200). That means the search engines have been told, not that the pages are indexed.`;
  } else if (allReceived) {
    outcome = 'pending';
    explanation = `IndexNow received ${addresses(urls.length)} (HTTP 202) but has not validated your key yet. This is not confirmation of acceptance: the key file is checked afterwards and the addresses can still be refused. Submit again later to see whether it answers 200.`;
  } else if (receivedCount > 0) {
    outcome = 'partial';
    explanation = `Only ${addresses(receivedCount)} of ${urls.length.toLocaleString('en-US')} were received. ${refusal(last, storefront, keyFile)}`;
  } else {
    outcome = last.status === null || last.status >= 500 ? 'failed' : 'rejected';
    explanation = refusal(last, storefront, keyFile);
  }

  const retryNotBefore = last.status === 429 ? retryTime(last.retryAfter) : null;
  // The baseline moves only when the whole sitemap was read and every batch was received, so a
  // page missed this time is still "changed" next time.
  const complete = allReceived && reading !== null && reading.problems.length === 0 && !reading.truncated;
  if (complete || retryNotBefore || settings.retryNotBefore) {
    await updateSettings(storeId, { retryNotBefore, ...(complete ? { baselineAt: (reading as SitemapReading).readAt } : {}) });
  }

  return logSubmission(storeId, record(attempt, {
    outcome,
    explanation: `${explanation}${note}`,
    httpStatus: last.status,
    urlCount: urls.length,
    receivedCount,
    batches,
    responseDetail: last.detail,
    keyFile: keyFileSummary,
    sampleUrls,
  }));
}

/**
 * The opt-in "submit after each analysis". Called by the audit runner once a run has succeeded, so
 * it never throws: a problem here is written to the submission log and nowhere else.
 */
export async function submitToIndexNowAfterAnalysis(storeId: number): Promise<void> {
  try {
    const settings = await readIndexNowSettings(storeId);
    if (!settings.autoSubmit) return;
    const mode: SubmitMode = settings.baselineAt ? 'changed' : 'all';
    try {
      await submitToIndexNow(storeId, mode === 'changed' ? { mode } : { mode: 'all' }, 'after-analysis');
    } catch (error) {
      await logSubmission(storeId, record({ storeId, trigger: 'after-analysis', mode }, {
        outcome: 'not-sent',
        explanation: error instanceof ApiError ? error.message : 'Nothing was sent to IndexNow because of an unexpected error.',
      }));
      if (!(error instanceof ApiError)) console.error(`[scorelo-indexnow] store=${storeId}: ${describeError(error)}`);
    }
  } catch (error) {
    console.error(`[scorelo-indexnow] store=${storeId}: the submission after analysis failed — ${describeError(error)}`);
  }
}

export interface IndexNowOverview {
  key: string | null;
  keySetAt: string | null;
  keyFileUrl: string | null;
  storefront: Storefront | null;
  storefrontProblem: string | null;
  settings: IndexNowSettings;
  /** True while a Retry-After from IndexNow is still running. */
  waiting: boolean;
  log: SubmissionRecord[];
  maxSelectedUrls: number;
}

export async function getIndexNowOverview(storeId: number): Promise<IndexNowOverview> {
  const [config, settings, log] = await Promise.all([
    getAiDiscoveryConfig(storeId),
    readIndexNowSettings(storeId),
    listSubmissions(storeId),
  ]);
  let storefront: Storefront | null = null;
  let storefrontProblem: string | null = null;
  try {
    storefront = await resolveStorefront(storeId);
  } catch (error) {
    if (!(error instanceof ApiError)) throw error;
    storefrontProblem = error.message;
  }
  return {
    key: config.indexNowKey,
    keySetAt: config.indexNowKeySetAt,
    keyFileUrl: config.indexNowKey && storefront ? `${storefront.origin}/${config.indexNowKey}.txt` : null,
    storefront,
    storefrontProblem,
    settings,
    waiting: settings.retryNotBefore !== null && Date.parse(settings.retryNotBefore) > Date.now(),
    log,
    maxSelectedUrls: MAX_SELECTED_URLS,
  };
}

/** What the sitemap holds now, so the merchant can see what a submission would send. */
export async function previewSitemap(storeId: number) {
  const storefront = await resolveStorefront(storeId);
  const reading = await readSitemap(storefront);
  const { baselineAt } = await readIndexNowSettings(storeId);
  const changed = baselineAt ? changedSince(reading.urls, baselineAt) : null;
  return {
    readAt: reading.readAt,
    total: reading.urls.length,
    baselineAt,
    changed: changed ? changed.urls.length : null,
    undated: changed ? changed.undated : reading.urls.filter((entry) => lastModified(entry.lastmod) === null).length,
    changedSample: changed ? changed.urls.slice(0, 20) : [],
    files: reading.files,
    skippedOtherHost: reading.skippedOtherHost,
    truncated: reading.truncated,
    problems: reading.problems.slice(0, 10),
  };
}
