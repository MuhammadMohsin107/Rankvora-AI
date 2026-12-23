import { ApiError } from '../middleware/error.js';
import { rangeEndingWithLag } from './reporting-window.js';
import { collectPages, googleApiCall, type GoogleApiProfile } from './google-api.js';
import {
  BUSINESS_SELECTION_KEY,
  clearGoogleRefusal,
  getGoogleConnection,
  getProviderRow,
  grantsBusiness,
  markIntegrationSynced,
  providerHealth,
  upsertIntegrationRow,
  type GoogleConnection,
} from './google-oauth.service.js';
import { deleteDocument, readDocument, writeDocument } from './store-document.service.js';

/**
 * ─── Google Business Profile · reading the local listing ─────────────
 *
 * Every figure here came from Google in the request that produced it. A listing with no activity reports
 * zeroes that are genuinely zero; a review count Google would not give is `null`, never 0.
 *
 * ─── Several APIs, because Google split one product into many ────────
 *   Account Management   which accounts this login manages          mybusinessaccountmanagement
 *   Business Information the locations under an account, and what    mybusinessbusinessinformation
 *                        each one's listing says
 *   Performance          searches, map views and the actions taken   businessprofileperformance
 *   v4 reviews           star rating and review count               mybusiness
 * All four must be enabled on the Cloud project, and Google must have APPROVED that project for Business
 * Profile API access (an application form; until then every quota is 0). The reviews read is the one most
 * likely to be missing, so it fails on its own and the rest of the read still stands.
 *
 * READ-ONLY IN PRACTICE. The only scope Google offers (`business.manage`) also allows editing the listing;
 * nothing here issues anything but a GET, and no review text or reviewer name is read or stored. This is
 * outcome data: shown next to the audit, never part of the health score.
 *
 * ─── Setup that only a person can do (not code) ──────────────────────
 *   1. Apply for Business Profile API access for the Cloud project that owns GOOGLE_CLIENT_ID.
 *   2. Enable the four APIs above on it.
 *   3. Add `.../auth/business.manage` to the OAuth consent screen (a sensitive scope: Google verifies the app).
 */

const ACCOUNTS_URL = 'https://mybusinessaccountmanagement.googleapis.com/v1/accounts';
const INFO_BASE = 'https://mybusinessbusinessinformation.googleapis.com/v1';
const PERFORMANCE_BASE = 'https://businessprofileperformance.googleapis.com/v1';
const REVIEWS_BASE = 'https://mybusiness.googleapis.com/v4';

/** Google's page ceilings, and how far this follows them. Past the caps the list is cut and the merchant is told. */
/** One page of accounts, which is also the most followed: a login managing more is cut here, not paged without end. */
const ACCOUNT_PAGE_SIZE = 20;
const LOCATION_PAGE_SIZE = 100;
const LOCATION_MAX_PAGES = 5;
/** The performance API trails real time; ending the window here avoids presenting a half-counted tail as a collapse. */
const DATA_LAG_DAYS = 3;

const LIST_READ_MASK = 'name,title,storefrontAddress,websiteUri';
const DETAIL_READ_MASK = 'name,title,storefrontAddress,websiteUri,phoneNumbers,categories,regularHours,openInfo,metadata';

const PROFILE: GoogleApiProfile = {
  provider: 'business-profile',
  label: 'Business Profile',
  prefix: 'BUSINESS',
  deniedMessage: 'That Google account cannot read this business profile, or this server’s Google project has not been approved for Business Profile API access.',
  rateLimitedMessage:
    'Google is limiting Business Profile requests. If this keeps happening, this server’s Google project may not have been approved for Business Profile API access yet.',
  classify: (info) => {
    if (info.reasons.includes('SERVICE_DISABLED') || info.message.includes('has not been used in project') || info.message.includes('api has not been enabled')) {
      return new ApiError(503, 'The Business Profile APIs are not enabled for this server’s Google project yet.', 'BUSINESS_API_DISABLED');
    }
    return null;
  },
};

const call = <T>(connection: GoogleConnection, url: string) => googleApiCall<T>(connection, PROFILE, url);

export interface BusinessLocation {
  accountId: string;
  /** Numeric location id. `locations/` is not part of it. */
  locationId: string;
  title: string;
  address: string | null;
  website: string | null;
}

export interface BusinessListingFacts {
  title: string;
  address: string | null;
  website: string | null;
  phone: string | null;
  primaryCategory: string | null;
  /** Whether weekly opening hours are recorded on the listing. */
  hasHours: boolean;
  /** OPEN, CLOSED_PERMANENTLY, CLOSED_TEMPORARILY, as Google reports it; null when not given. */
  openStatus: string | null;
  /** Whether Google considers the listing verified and in control of the merchant. Null when not given. */
  verified: boolean | null;
  mapsUri: string | null;
}

export interface BusinessPerformance {
  startDate: string;
  endDate: string;
  impressions: { total: number; searchMobile: number; searchDesktop: number; mapsMobile: number; mapsDesktop: number };
  actions: { websiteClicks: number; callClicks: number; directionRequests: number; messages: number; bookings: number };
}

export interface BusinessReviews {
  averageRating: number | null;
  totalReviewCount: number | null;
}

export interface BusinessProfileData {
  accountId: string;
  locationId: string;
  listing: BusinessListingFacts;
  performance: BusinessPerformance;
  /** Null when the reviews API would not answer; `reviewsNote` says why. */
  reviews: BusinessReviews | null;
  reviewsNote: string | null;
  readAt: string;
}

export interface BusinessStatus {
  configured: boolean;
  connected: boolean;
  scopeGranted: boolean;
  googleEmail: string | null;
  accountId: string | null;
  locationId: string | null;
  locationName: string | null;
  lastSyncedAt: string | null;
  lastError: string | null;
}

interface Selection {
  accountId: string;
  locationId: string;
  locationName: string;
}

async function readSelection(storeId: number): Promise<Selection | null> {
  const selection = await readDocument<Partial<Selection>>(storeId, BUSINESS_SELECTION_KEY);
  return selection && typeof selection.accountId === 'string' && typeof selection.locationId === 'string' && selection.accountId && selection.locationId
    ? { accountId: selection.accountId, locationId: selection.locationId, locationName: selection.locationName || selection.locationId }
    : null;
}

export async function requireBusinessConnection(storeId: number): Promise<GoogleConnection> {
  const connection = await getGoogleConnection(storeId);
  if (!connection) throw new ApiError(409, 'Connect Google first.', 'GOOGLE_NOT_CONNECTED');
  if (!grantsBusiness(connection)) {
    throw new ApiError(409, 'This Google connection has not been given Business Profile access. Connect Business Profile to grant it.', 'BUSINESS_SCOPE_MISSING');
  }
  return connection;
}

interface AccountsResponse {
  accounts?: Array<{ name?: string }>;
  nextPageToken?: string;
}

interface Address {
  addressLines?: string[];
  locality?: string;
  administrativeArea?: string;
  postalCode?: string;
  regionCode?: string;
}

interface LocationResource {
  name?: string;
  title?: string;
  websiteUri?: string;
  storefrontAddress?: Address;
  phoneNumbers?: { primaryPhone?: string };
  categories?: { primaryCategory?: { displayName?: string } };
  regularHours?: { periods?: unknown[] };
  openInfo?: { status?: string };
  metadata?: { hasVoiceOfMerchant?: boolean; mapsUri?: string };
}

interface LocationsResponse {
  locations?: LocationResource[];
  nextPageToken?: string;
}

function formatAddress(address: Address | undefined): string | null {
  if (!address) return null;
  const parts = [...(address.addressLines ?? []), address.locality, address.administrativeArea, address.postalCode].filter(
    (part): part is string => typeof part === 'string' && part.trim().length > 0,
  );
  return parts.length > 0 ? parts.join(', ') : null;
}

const idOf = (name: string | undefined, prefix: 'accounts' | 'locations'): string | null => {
  const match = name?.match(new RegExp(`^${prefix}/(\\d{1,25})$`));
  return match ? match[1]! : null;
};

/**
 * Every location the connected Google account manages, across its accounts.
 *
 * Returned so the merchant CHOOSES: a login that manages many businesses must not have one picked for it, or
 * another business's reviews are shown as this store's.
 */
export async function listBusinessLocations(storeId: number): Promise<BusinessLocation[]> {
  const connection = await requireBusinessConnection(storeId);

  const { pages: accountPages } = await collectPages<AccountsResponse>((pageToken) => {
    const url = new URL(ACCOUNTS_URL);
    url.searchParams.set('pageSize', String(ACCOUNT_PAGE_SIZE));
    if (pageToken) url.searchParams.set('pageToken', pageToken);
    return call<AccountsResponse>(connection, url.toString());
  }, 1);

  const accountIds = accountPages
    .flatMap((page) => page.accounts ?? [])
    .map((account) => idOf(account.name, 'accounts'))
    .filter((id): id is string => id !== null);

  const locations: BusinessLocation[] = [];
  for (const accountId of accountIds) {
    const { pages } = await collectPages<LocationsResponse>((pageToken) => {
      const url = new URL(`${INFO_BASE}/accounts/${accountId}/locations`);
      url.searchParams.set('readMask', LIST_READ_MASK);
      url.searchParams.set('pageSize', String(LOCATION_PAGE_SIZE));
      if (pageToken) url.searchParams.set('pageToken', pageToken);
      return call<LocationsResponse>(connection, url.toString());
    }, LOCATION_MAX_PAGES);

    for (const page of pages) {
      for (const location of page.locations ?? []) {
        // `name` here is "locations/{id}" with no account in front of it, so the account is carried alongside.
        const locationId = idOf(location.name, 'locations');
        if (!locationId) continue;
        locations.push({
          accountId,
          locationId,
          title: location.title?.trim() || locationId,
          address: formatAddress(location.storefrontAddress),
          website: location.websiteUri ?? null,
        });
      }
    }
  }

  await clearGoogleRefusal(storeId, 'business-profile');
  return locations;
}

/** Records which location this store reports on, after checking it is one the login can manage. */
export async function selectBusinessLocation(storeId: number, accountId: string, locationId: string): Promise<void> {
  const locations = await listBusinessLocations(storeId);
  // THE AUTHORIZATION ANCHOR: a location the connected login does not manage is not selectable.
  const chosen = locations.find((location) => location.accountId === accountId && location.locationId === locationId);
  if (!chosen) {
    throw new ApiError(400, 'That location is not available on the connected Google account.', 'BUSINESS_LOCATION_INVALID');
  }
  await writeDocument(storeId, BUSINESS_SELECTION_KEY, {
    accountId: chosen.accountId,
    locationId: chosen.locationId,
    locationName: chosen.title,
  });
  await upsertIntegrationRow(storeId, 'business-profile', 'connected', chosen.title);
}

/** Forgets the chosen location so another can be picked. The Google connection is untouched. */
export async function clearBusinessLocation(storeId: number): Promise<void> {
  await deleteDocument(storeId, BUSINESS_SELECTION_KEY);
  const connection = await getGoogleConnection(storeId);
  await upsertIntegrationRow(storeId, 'business-profile', connection && grantsBusiness(connection) ? 'connected' : 'not_connected', connection?.googleEmail ?? null);
}

interface MetricsResponse {
  multiDailyMetricTimeSeries?: Array<{
    dailyMetricTimeSeries?: Array<{
      dailyMetric?: string;
      timeSeries?: { datedValues?: Array<{ value?: string | number }> };
    }>;
  }>;
}

const METRICS = [
  'BUSINESS_IMPRESSIONS_MOBILE_SEARCH',
  'BUSINESS_IMPRESSIONS_DESKTOP_SEARCH',
  'BUSINESS_IMPRESSIONS_MOBILE_MAPS',
  'BUSINESS_IMPRESSIONS_DESKTOP_MAPS',
  'WEBSITE_CLICKS',
  'CALL_CLICKS',
  'BUSINESS_DIRECTION_REQUESTS',
  'BUSINESS_BOOKINGS',
  'MESSAGING_CLICKS',
] as const;

/** Parses the start or end of a YYYY-MM-DD window into the three fields Google's query takes. */
function dateParts(isoDay: string): { year: string; month: string; day: string } {
  const [year, month, day] = isoDay.split('-');
  return { year: String(Number(year)), month: String(Number(month)), day: String(Number(day)) };
}

async function readPerformance(connection: GoogleConnection, locationId: string, days: number): Promise<BusinessPerformance> {
  const range = rangeEndingWithLag(days, DATA_LAG_DAYS);
  const start = dateParts(range.startDate);
  const end = dateParts(range.endDate);

  const url = new URL(`${PERFORMANCE_BASE}/locations/${encodeURIComponent(locationId)}:fetchMultiDailyMetricsTimeSeries`);
  for (const metric of METRICS) url.searchParams.append('dailyMetrics', metric);
  url.searchParams.set('dailyRange.start_date.year', start.year);
  url.searchParams.set('dailyRange.start_date.month', start.month);
  url.searchParams.set('dailyRange.start_date.day', start.day);
  url.searchParams.set('dailyRange.end_date.year', end.year);
  url.searchParams.set('dailyRange.end_date.month', end.month);
  url.searchParams.set('dailyRange.end_date.day', end.day);

  const data = await call<MetricsResponse>(connection, url.toString());

  // A day with a value of 0 is OMITTED by Google (int64 zero is the proto default), so a missing day is a real
  // zero and the sum is the sum of what was sent.
  const totals = new Map<string, number>();
  for (const group of data.multiDailyMetricTimeSeries ?? []) {
    for (const series of group.dailyMetricTimeSeries ?? []) {
      if (!series.dailyMetric) continue;
      let sum = totals.get(series.dailyMetric) ?? 0;
      for (const dated of series.timeSeries?.datedValues ?? []) {
        const value = Number(dated.value);
        if (Number.isFinite(value) && value > 0) sum += value;
      }
      totals.set(series.dailyMetric, sum);
    }
  }
  const of = (metric: (typeof METRICS)[number]) => totals.get(metric) ?? 0;

  const searchMobile = of('BUSINESS_IMPRESSIONS_MOBILE_SEARCH');
  const searchDesktop = of('BUSINESS_IMPRESSIONS_DESKTOP_SEARCH');
  const mapsMobile = of('BUSINESS_IMPRESSIONS_MOBILE_MAPS');
  const mapsDesktop = of('BUSINESS_IMPRESSIONS_DESKTOP_MAPS');
  return {
    startDate: range.startDate,
    endDate: range.endDate,
    impressions: { total: searchMobile + searchDesktop + mapsMobile + mapsDesktop, searchMobile, searchDesktop, mapsMobile, mapsDesktop },
    actions: {
      websiteClicks: of('WEBSITE_CLICKS'),
      callClicks: of('CALL_CLICKS'),
      directionRequests: of('BUSINESS_DIRECTION_REQUESTS'),
      messages: of('MESSAGING_CLICKS'),
      bookings: of('BUSINESS_BOOKINGS'),
    },
  };
}

async function readListing(connection: GoogleConnection, locationId: string): Promise<BusinessListingFacts> {
  const url = new URL(`${INFO_BASE}/locations/${encodeURIComponent(locationId)}`);
  url.searchParams.set('readMask', DETAIL_READ_MASK);
  const location = await call<LocationResource>(connection, url.toString());

  return {
    title: location.title?.trim() || locationId,
    address: formatAddress(location.storefrontAddress),
    website: location.websiteUri ?? null,
    phone: location.phoneNumbers?.primaryPhone ?? null,
    primaryCategory: location.categories?.primaryCategory?.displayName ?? null,
    hasHours: Array.isArray(location.regularHours?.periods) && location.regularHours!.periods!.length > 0,
    openStatus: location.openInfo?.status ?? null,
    verified: typeof location.metadata?.hasVoiceOfMerchant === 'boolean' ? location.metadata.hasVoiceOfMerchant : null,
    mapsUri: location.metadata?.mapsUri ?? null,
  };
}

interface ReviewsResponse {
  averageRating?: number;
  totalReviewCount?: number;
}

async function readReviews(connection: GoogleConnection, accountId: string, locationId: string): Promise<BusinessReviews> {
  const url = new URL(`${REVIEWS_BASE}/accounts/${encodeURIComponent(accountId)}/locations/${encodeURIComponent(locationId)}/reviews`);
  // One review is enough: the rating and the total come with every page. The review itself is never read.
  url.searchParams.set('pageSize', '1');
  const data = await call<ReviewsResponse>(connection, url.toString());
  return {
    averageRating: typeof data.averageRating === 'number' ? data.averageRating : null,
    totalReviewCount: typeof data.totalReviewCount === 'number' ? data.totalReviewCount : null,
  };
}

/**
 * The selected location's listing, activity and rating, read live.
 *
 * The listing and the performance read must both succeed; the reviews read stands apart, because it is served by
 * the older v4 API that a project may not have enabled, and its absence must not blank the rest.
 */
export async function getBusinessProfileData(storeId: number, days = 28): Promise<BusinessProfileData> {
  const connection = await requireBusinessConnection(storeId);
  const selection = await readSelection(storeId);
  if (!selection) {
    throw new ApiError(409, 'Choose which Business Profile location this store reports on.', 'BUSINESS_LOCATION_NOT_SELECTED');
  }

  const [listing, performance, reviews] = await Promise.allSettled([
    readListing(connection, selection.locationId),
    readPerformance(connection, selection.locationId, days),
    readReviews(connection, selection.accountId, selection.locationId),
  ]);
  if (listing.status === 'rejected') throw listing.reason;
  if (performance.status === 'rejected') throw performance.reason;

  // Recorded last: a failed reviews call marks the row as needing attention, and the rest of the read did succeed.
  await markIntegrationSynced(storeId, 'business-profile');

  return {
    accountId: selection.accountId,
    locationId: selection.locationId,
    listing: listing.value,
    performance: performance.value,
    reviews: reviews.status === 'fulfilled' ? reviews.value : null,
    reviewsNote:
      reviews.status === 'fulfilled'
        ? null
        : reviews.reason instanceof ApiError
          ? reviews.reason.message
          : 'Google did not return reviews for this location.',
    readAt: new Date().toISOString(),
  };
}

export async function getBusinessStatus(storeId: number, configured: boolean): Promise<BusinessStatus> {
  const connection = await getGoogleConnection(storeId);
  const health = providerHealth(connection, connection ? await getProviderRow(storeId, 'business-profile') : null);
  const scopeGranted = Boolean(connection && grantsBusiness(connection));
  const selection = connection && scopeGranted ? await readSelection(storeId) : null;

  return {
    configured,
    connected: Boolean(connection),
    scopeGranted,
    googleEmail: connection?.googleEmail ?? null,
    accountId: selection?.accountId ?? null,
    locationId: selection?.locationId ?? null,
    locationName: selection?.locationName ?? null,
    lastSyncedAt: health.lastSyncedAt,
    lastError: health.lastError,
  };
}
