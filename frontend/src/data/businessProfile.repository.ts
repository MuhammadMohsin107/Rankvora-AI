import { api } from '../lib/api';

/**
 * ─── Google Business Profile ─────────────────────────────────────────
 *
 * Every value here comes from Google's Business Profile APIs through Rankvora AI's backend, read when asked.
 * No sample listing, no placeholder rating and no fallback: a listing with no activity reports zeroes that
 * are genuinely zero, and a rating Google would not give is `null`, never 0.
 *
 * Connecting is not here: Business Profile rides the same Google sign-in as Search Console and Analytics, so
 * connecting and disconnecting live in google.repository.ts (`startGoogleConnect(undefined, 'business-profile')`).
 */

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

export interface BusinessLocation {
  accountId: string;
  locationId: string;
  title: string;
  address: string | null;
  website: string | null;
}

export interface BusinessProfileData {
  accountId: string;
  locationId: string;
  listing: {
    title: string;
    address: string | null;
    website: string | null;
    phone: string | null;
    primaryCategory: string | null;
    hasHours: boolean;
    openStatus: string | null;
    verified: boolean | null;
    mapsUri: string | null;
  };
  performance: {
    startDate: string;
    endDate: string;
    impressions: { total: number; searchMobile: number; searchDesktop: number; mapsMobile: number; mapsDesktop: number };
    actions: { websiteClicks: number; callClicks: number; directionRequests: number; messages: number; bookings: number };
  };
  /** Null when Google's reviews API would not answer; `reviewsNote` says why. */
  reviews: { averageRating: number | null; totalReviewCount: number | null } | null;
  reviewsNote: string | null;
  readAt: string;
}

export const fetchBusinessStatus = () => api.get<BusinessStatus>('/google/business/status');
export const fetchBusinessLocations = () => api.get<BusinessLocation[]>('/google/business/locations');
export const selectBusinessLocation = (accountId: string, locationId: string) =>
  api.post<BusinessStatus>('/google/business/location', { accountId, locationId });
export const fetchBusinessProfile = (days = 28) => api.get<BusinessProfileData>(`/google/business/profile?days=${days}`);
