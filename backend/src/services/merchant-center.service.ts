import { ApiError } from '../middleware/error.js';
import { collectPages, googleApiCall, type GoogleApiProfile } from './google-api.js';
import {
  clearGoogleRefusal,
  getGoogleConnection,
  getProviderRow,
  grantsMerchant,
  markIntegrationSynced,
  MERCHANT_SELECTION_KEY,
  providerHealth,
  upsertIntegrationRow,
  type GoogleConnection,
} from './google-oauth.service.js';
import { deleteDocument, readDocument, writeDocument } from './store-document.service.js';

/**
 * ─── Google Merchant Center · reading the product feed ───────────────
 *
 * Every figure here came from the Merchant API in the request that produced it: no cached sample, no
 * estimate, no fallback. A store with no connection reports `connected: false`; a feed with nothing
 * wrong reports an empty issue list, which is a real answer.
 *
 * WHAT IS READ, AND WHY THESE THREE
 *   Account list      which Merchant Center accounts this Google login can read — the merchant CHOOSES, because
 *                     an agency login routinely sees many and picking one silently would report another
 *                     client's feed as this store's.
 *   Product statuses  per destination and country, how many products are approved, pending, disapproved or
 *                     expiring, and the issues Google found, with how many products each touches. This is
 *                     Google's own verdict on the feed; Rankvora AI does not re-derive it.
 *   Product sample    the first products Google holds, to count what the feed actually carries: GTINs, brands,
 *                     MPNs, prices and stock state. These are the attributes AI shopping surfaces match on.
 *
 * READ-ONLY IN PRACTICE. Google offers the Merchant API only behind `auth/content`, which also allows
 * writing; nothing in this file issues anything but a GET. This is outcome data: it is shown next to the
 * audit and never feeds the health score, for the same reason Search Console and GA4 do not.
 *
 * ─── Setup that only a person can do (not code) ──────────────────────
 *   1. Enable "Merchant API" on the Google Cloud project that owns GOOGLE_CLIENT_ID.
 *   2. Add the `.../auth/content` scope to the OAuth consent screen (a sensitive scope: Google verifies the app).
 *   3. Register the Cloud project with a Merchant Center account (developerRegistration:registerGcp). Until
 *      then Google answers 401 GCP_NOT_REGISTERED, which this file reports as such rather than as a dead grant.
 */

const ACCOUNTS_BASE = 'https://merchantapi.googleapis.com/accounts/v1';
const PRODUCTS_BASE = 'https://merchantapi.googleapis.com/products/v1';
const ISSUE_RESOLUTION_BASE = 'https://merchantapi.googleapis.com/issueresolution/v1';

/** Products read per page (Google's ceiling) and pages followed. A feed larger than this is reported as a sample. */
const PRODUCT_PAGE_SIZE = 1000;
const PRODUCT_MAX_PAGES = 3;
const STATUS_PAGE_SIZE = 250;
const STATUS_MAX_PAGES = 4;
const ACCOUNT_PAGE_SIZE = 250;
const ACCOUNT_MAX_PAGES = 4;
const MAX_ISSUES = 25;
const MAX_DESTINATIONS = 24;

const PROFILE: GoogleApiProfile = {
  provider: 'merchant-center',
  label: 'Merchant Center',
  prefix: 'MERCHANT',
  deniedMessage: 'That Google account cannot read this Merchant Center account, or the Merchant API is not enabled for this server.',
  classify: (info) => {
    if (info.reasons.includes('GCP_NOT_REGISTERED') || info.message.includes('not registered with the merchant')) {
      return new ApiError(
        409,
        'Rankvora AI’s Google project is not registered with Merchant Center yet. This is a one-time setup step on our side, not something to fix in your account.',
        'MERCHANT_GCP_NOT_REGISTERED',
      );
    }
    if (info.reasons.includes('SERVICE_DISABLED') || info.message.includes('has not been used in project') || info.message.includes('api has not been enabled')) {
      return new ApiError(503, 'The Merchant API is not enabled for this server’s Google project yet.', 'MERCHANT_API_DISABLED');
    }
    return null;
  },
};

const call = <T>(connection: GoogleConnection, url: string) => googleApiCall<T>(connection, PROFILE, url);

export interface MerchantAccount {
  /** Numeric id, as a string. `accounts/` is not part of it. */
  accountId: string;
  name: string;
  /** A test account's feed is not a live shop's, and the merchant should be able to tell. */
  testAccount: boolean;
  homepage: string | null;
}

export interface MerchantDestination {
  /** Where Google shows the product, e.g. `SHOPPING_ADS`, `FREE_LISTINGS`. Passed through, not translated. */
  reportingContext: string;
  country: string;
  active: number;
  pending: number;
  disapproved: number;
  expiring: number;
}

export interface MerchantIssue {
  code: string;
  /** DISAPPROVED, DEMOTED or NOT_IMPACTED, as Google reports it. */
  severity: string;
  description: string;
  attribute: string | null;
  documentation: string | null;
  /** Products this issue touches in the most affected destination. Destinations overlap, so they are not added. */
  productCount: number;
}

export interface MerchantCatalogue {
  /** Products actually read. */
  productsRead: number;
  /** True when every product Google holds was read; false when the feed is larger than the sample. */
  complete: boolean;
  withGtin: number;
  withBrand: number;
  withMpn: number;
  /** Products that declare they have no identifier. A deliberate choice, counted apart from a missing one. */
  declaredNoIdentifier: number;
  withPrice: number;
  inStock: number;
  outOfStock: number;
  /** Pre-order, back-order, or a value this reader does not recognise. */
  otherAvailability: number;
}

export interface MerchantFeed {
  accountId: string;
  accountName: string;
  /** Null when Google would not report statuses for this account (see statusesNote). */
  destinations: MerchantDestination[] | null;
  issues: MerchantIssue[];
  statusesNote: string | null;
  catalogue: MerchantCatalogue;
  /** When this read happened. */
  readAt: string;
}

export interface MerchantStatus {
  configured: boolean;
  connected: boolean;
  scopeGranted: boolean;
  googleEmail: string | null;
  accountId: string | null;
  accountName: string | null;
  lastSyncedAt: string | null;
  lastError: string | null;
}

interface Selection {
  accountId: string;
  accountName: string;
}

async function readSelection(storeId: number): Promise<Selection | null> {
  const selection = await readDocument<Partial<Selection>>(storeId, MERCHANT_SELECTION_KEY);
  return selection && typeof selection.accountId === 'string' && selection.accountId
    ? { accountId: selection.accountId, accountName: selection.accountName || selection.accountId }
    : null;
}

export async function requireMerchantConnection(storeId: number): Promise<GoogleConnection> {
  const connection = await getGoogleConnection(storeId);
  if (!connection) throw new ApiError(409, 'Connect Google first.', 'GOOGLE_NOT_CONNECTED');
  if (!grantsMerchant(connection)) {
    throw new ApiError(409, 'This Google connection has not been given Merchant Center access. Connect Merchant Center to grant it.', 'MERCHANT_SCOPE_MISSING');
  }
  return connection;
}

interface AccountsResponse {
  accounts?: Array<{ name?: string; accountId?: string | number; accountName?: string; testAccount?: boolean; homepageUri?: string }>;
  nextPageToken?: string;
}

/**
 * The Merchant Center accounts this Google account can read. Paged, so an account with many is not silently cut off
 * at the first page; capped, so a pathological one cannot spend the request.
 */
export async function listMerchantAccounts(storeId: number): Promise<MerchantAccount[]> {
  const connection = await requireMerchantConnection(storeId);

  const { pages } = await collectPages<AccountsResponse>((pageToken) => {
    const url = new URL(`${ACCOUNTS_BASE}/accounts`);
    url.searchParams.set('pageSize', String(ACCOUNT_PAGE_SIZE));
    if (pageToken) url.searchParams.set('pageToken', pageToken);
    return call<AccountsResponse>(connection, url.toString());
  }, ACCOUNT_MAX_PAGES);

  const accounts: MerchantAccount[] = [];
  for (const page of pages) {
    for (const account of page.accounts ?? []) {
      // `name` is "accounts/123"; the bare id is what is stored and what request paths are rebuilt from.
      const accountId = account.accountId !== undefined ? String(account.accountId) : account.name?.replace(/^accounts\//, '');
      if (!accountId || !/^\d{1,20}$/.test(accountId)) continue;
      accounts.push({
        accountId,
        name: account.accountName?.trim() || accountId,
        testAccount: account.testAccount === true,
        homepage: account.homepageUri ?? null,
      });
    }
  }

  // Google answered, which proves the grant and the API work: an earlier refusal no longer describes the connection.
  await clearGoogleRefusal(storeId, 'merchant-center');
  return accounts;
}

/** Records which Merchant Center account this store reports on, after checking it is one the login can read. */
export async function selectMerchantAccount(storeId: number, accountId: string): Promise<void> {
  const accounts = await listMerchantAccounts(storeId);
  // THE AUTHORIZATION ANCHOR: an account the connected login cannot read is not selectable.
  const chosen = accounts.find((account) => account.accountId === accountId);
  if (!chosen) {
    throw new ApiError(400, 'That account is not available on the connected Google account.', 'MERCHANT_ACCOUNT_INVALID');
  }
  await writeDocument(storeId, MERCHANT_SELECTION_KEY, { accountId: chosen.accountId, accountName: chosen.name });
  await upsertIntegrationRow(storeId, 'merchant-center', 'connected', chosen.name);
}

/** Forgets the chosen account (the merchant wants to pick another). The Google connection is untouched. */
export async function clearMerchantAccount(storeId: number): Promise<void> {
  await deleteDocument(storeId, MERCHANT_SELECTION_KEY);
  const connection = await getGoogleConnection(storeId);
  await upsertIntegrationRow(storeId, 'merchant-center', connection && grantsMerchant(connection) ? 'connected' : 'not_connected', connection?.googleEmail ?? null);
}

interface StatusesResponse {
  aggregateProductStatuses?: Array<{
    reportingContext?: string;
    country?: string;
    stats?: { activeCount?: string | number; pendingCount?: string | number; disapprovedCount?: string | number; expiringCount?: string | number };
    itemLevelIssues?: Array<{
      code?: string;
      severity?: string;
      attribute?: string;
      description?: string;
      documentationUri?: string;
      productCount?: string | number;
    }>;
  }>;
  nextPageToken?: string;
}

/** Google sends counts as int64, which JSON carries as strings. */
const count = (value: unknown): number => {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
};

const SEVERITY_ORDER: Record<string, number> = { DISAPPROVED: 0, DEMOTED: 1, NOT_IMPACTED: 2 };

async function readStatuses(
  connection: GoogleConnection,
  accountId: string,
): Promise<{ destinations: MerchantDestination[]; issues: MerchantIssue[] } | { unavailable: string }> {
  let pages: StatusesResponse[];
  try {
    ({ pages } = await collectPages<StatusesResponse>((pageToken) => {
      const url = new URL(`${ISSUE_RESOLUTION_BASE}/accounts/${encodeURIComponent(accountId)}/aggregateProductStatuses`);
      url.searchParams.set('pageSize', String(STATUS_PAGE_SIZE));
      if (pageToken) url.searchParams.set('pageToken', pageToken);
      return call<StatusesResponse>(connection, url.toString());
    }, STATUS_MAX_PAGES));
  } catch (error) {
    // Google reports these only for a standalone account or a sub-account. An advanced (multi-client) account is
    // refused with a 4xx: the catalogue below is still real, so the read goes on and says what is missing.
    if (error instanceof ApiError && error.code === 'MERCHANT_REJECTED') {
      return { unavailable: 'Google does not report product statuses for this kind of Merchant Center account. Choose a sub-account to see them.' };
    }
    throw error;
  }

  const destinations: MerchantDestination[] = [];
  const issuesByCode = new Map<string, MerchantIssue>();

  for (const page of pages) {
    for (const row of page.aggregateProductStatuses ?? []) {
      destinations.push({
        reportingContext: row.reportingContext ?? 'UNKNOWN',
        country: row.country ?? '',
        active: count(row.stats?.activeCount),
        pending: count(row.stats?.pendingCount),
        disapproved: count(row.stats?.disapprovedCount),
        expiring: count(row.stats?.expiringCount),
      });
      for (const issue of row.itemLevelIssues ?? []) {
        if (!issue.code) continue;
        const productCount = count(issue.productCount);
        const held = issuesByCode.get(issue.code);
        if (held) {
          held.productCount = Math.max(held.productCount, productCount);
          continue;
        }
        issuesByCode.set(issue.code, {
          code: issue.code,
          severity: issue.severity ?? 'NOT_IMPACTED',
          description: issue.description ?? issue.code,
          attribute: issue.attribute ?? null,
          documentation: issue.documentationUri ?? null,
          productCount,
        });
      }
    }
  }

  destinations.sort((a, b) => b.active + b.pending + b.disapproved - (a.active + a.pending + a.disapproved));
  const issues = [...issuesByCode.values()]
    .sort((a, b) => (SEVERITY_ORDER[a.severity] ?? 3) - (SEVERITY_ORDER[b.severity] ?? 3) || b.productCount - a.productCount)
    .slice(0, MAX_ISSUES);

  return { destinations: destinations.slice(0, MAX_DESTINATIONS), issues };
}

interface ProductsResponse {
  products?: Array<{
    productAttributes?: {
      gtins?: unknown;
      brand?: unknown;
      mpn?: unknown;
      identifierExists?: unknown;
      price?: { amountMicros?: unknown } | null;
      availability?: unknown;
    };
  }>;
  nextPageToken?: string;
}

const filled = (value: unknown): boolean => typeof value === 'string' && value.trim().length > 0;

async function readCatalogue(connection: GoogleConnection, accountId: string): Promise<MerchantCatalogue> {
  const { pages, complete } = await collectPages<ProductsResponse>((pageToken) => {
    const url = new URL(`${PRODUCTS_BASE}/accounts/${encodeURIComponent(accountId)}/products`);
    url.searchParams.set('pageSize', String(PRODUCT_PAGE_SIZE));
    if (pageToken) url.searchParams.set('pageToken', pageToken);
    return call<ProductsResponse>(connection, url.toString());
  }, PRODUCT_MAX_PAGES);

  const catalogue: MerchantCatalogue = {
    productsRead: 0,
    complete,
    withGtin: 0,
    withBrand: 0,
    withMpn: 0,
    declaredNoIdentifier: 0,
    withPrice: 0,
    inStock: 0,
    outOfStock: 0,
    otherAvailability: 0,
  };

  for (const page of pages) {
    for (const product of page.products ?? []) {
      const attributes = product.productAttributes ?? {};
      catalogue.productsRead += 1;
      if (Array.isArray(attributes.gtins) && attributes.gtins.some(filled)) catalogue.withGtin += 1;
      if (filled(attributes.brand)) catalogue.withBrand += 1;
      if (filled(attributes.mpn)) catalogue.withMpn += 1;
      if (attributes.identifierExists === false) catalogue.declaredNoIdentifier += 1;
      // `amountMicros` is an int64 string; 0 is not a price a shop can sell at.
      if (count(attributes.price?.amountMicros) > 0) catalogue.withPrice += 1;

      // IN_STOCK / OUT_OF_STOCK / PREORDER / BACKORDER, compared without regard to case or punctuation.
      const availability = typeof attributes.availability === 'string' ? attributes.availability.toLowerCase().replace(/[^a-z]/g, '') : '';
      if (availability === 'instock') catalogue.inStock += 1;
      else if (availability === 'outofstock') catalogue.outOfStock += 1;
      else catalogue.otherAvailability += 1;
    }
  }
  return catalogue;
}

/**
 * The selected account's feed, read live. Both reads must succeed for the answer to be a read at all: the product
 * statuses may be absent for an account type Google does not report on, and that is stated, not guessed at.
 */
export async function getMerchantFeed(storeId: number): Promise<MerchantFeed> {
  const connection = await requireMerchantConnection(storeId);
  const selection = await readSelection(storeId);
  if (!selection) {
    throw new ApiError(409, 'Choose which Merchant Center account this store reports on.', 'MERCHANT_ACCOUNT_NOT_SELECTED');
  }

  const [statuses, catalogue] = await Promise.all([
    readStatuses(connection, selection.accountId),
    readCatalogue(connection, selection.accountId),
  ]);

  await markIntegrationSynced(storeId, 'merchant-center');

  return {
    accountId: selection.accountId,
    accountName: selection.accountName,
    destinations: 'unavailable' in statuses ? null : statuses.destinations,
    issues: 'unavailable' in statuses ? [] : statuses.issues,
    statusesNote: 'unavailable' in statuses ? statuses.unavailable : null,
    catalogue,
    readAt: new Date().toISOString(),
  };
}

export async function getMerchantStatus(storeId: number, configured: boolean): Promise<MerchantStatus> {
  const connection = await getGoogleConnection(storeId);
  const health = providerHealth(connection, connection ? await getProviderRow(storeId, 'merchant-center') : null);
  const scopeGranted = Boolean(connection && grantsMerchant(connection));
  const selection = connection && scopeGranted ? await readSelection(storeId) : null;

  return {
    configured,
    connected: Boolean(connection),
    scopeGranted,
    googleEmail: connection?.googleEmail ?? null,
    accountId: selection?.accountId ?? null,
    accountName: selection?.accountName ?? null,
    lastSyncedAt: health.lastSyncedAt,
    lastError: health.lastError,
  };
}
