import { api } from '../lib/api';

/**
 * ─── Google Merchant Center ──────────────────────────────────────────
 *
 * Every value here comes from Google's Merchant API through Rankvora AI's backend, read when asked.
 * No sample feed, no placeholder count and no fallback: an account with nothing wrong reports an empty
 * issue list, and a figure Google would not give is absent, never 0.
 *
 * Connecting is not here: Merchant Center rides the same Google sign-in as Search Console and Analytics, so
 * connecting and disconnecting live in google.repository.ts (`startGoogleConnect(undefined, 'merchant-center')`).
 */

export interface MerchantStatus {
  configured: boolean;
  /** Whether THIS store has a live Google connection at all. */
  connected: boolean;
  /** Whether that connection has been given Merchant Center access. A connection without it must connect Merchant Center. */
  scopeGranted: boolean;
  googleEmail: string | null;
  accountId: string | null;
  accountName: string | null;
  lastSyncedAt: string | null;
  lastError: string | null;
}

export interface MerchantAccount {
  accountId: string;
  name: string;
  testAccount: boolean;
  homepage: string | null;
}

export interface MerchantDestination {
  reportingContext: string;
  country: string;
  active: number;
  pending: number;
  disapproved: number;
  expiring: number;
}

export interface MerchantIssue {
  code: string;
  severity: string;
  description: string;
  attribute: string | null;
  documentation: string | null;
  /** Products it touches in the most affected destination. Destinations overlap, so this is never a sum. */
  productCount: number;
}

export interface MerchantCatalogue {
  productsRead: number;
  /** False when Google holds more products than were read, so every count below is for a sample. */
  complete: boolean;
  withGtin: number;
  withBrand: number;
  withMpn: number;
  declaredNoIdentifier: number;
  withPrice: number;
  inStock: number;
  outOfStock: number;
  otherAvailability: number;
}

export interface MerchantFeed {
  accountId: string;
  accountName: string;
  /** Null when Google does not report statuses for this kind of account; `statusesNote` says so. */
  destinations: MerchantDestination[] | null;
  issues: MerchantIssue[];
  statusesNote: string | null;
  catalogue: MerchantCatalogue;
  readAt: string;
}

export const fetchMerchantStatus = () => api.get<MerchantStatus>('/google/merchant/status');
export const fetchMerchantAccounts = () => api.get<MerchantAccount[]>('/google/merchant/accounts');
export const selectMerchantAccount = (accountId: string) => api.post<MerchantStatus>('/google/merchant/account', { accountId });
export const fetchMerchantFeed = () => api.get<MerchantFeed>('/google/merchant/feed');
