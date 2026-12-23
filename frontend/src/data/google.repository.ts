import { api } from '../lib/api';
import { openOutsideAdmin } from '../lib/embedded';

/**
 * ─── Google Search Console ───────────────────────────────────────────
 *
 * Every value here comes from the real Search Console API through Rankvora AI's backend. There is no
 * sample property, no placeholder metric and no fallback row: a store with no connection reports
 * `connected: false`, and a property with no traffic reports zeroes that are genuinely zero.
 *
 * No token ever reaches this client. The OAuth exchange happens entirely server-side; the browser
 * only ever visits Google's consent screen and comes back to a redirect.
 */

export interface SearchConsoleStatus {
  /** Whether the SERVER has Google OAuth credentials at all. False = hide Connect entirely. */
  configured: boolean;
  /** Whether THIS store has a live connection. */
  connected: boolean;
  /** The Google account that granted access, so the merchant can see which one is in use. */
  googleEmail: string | null;
  /** The property this store reports on. Null = connected but nothing chosen yet. */
  siteUrl: string | null;
  lastSyncedAt: string | null;
  /** Set when Google refused the last read — usually revoked access or a lost property. */
  lastError: string | null;
}

export interface SearchConsoleSite {
  siteUrl: string;
  permissionLevel: string;
}

export interface SearchConsoleRow {
  key: string;
  clicks: number;
  impressions: number;
  /** A fraction as Google returns it: 0.0432 = 4.32%. */
  ctr: number;
  position: number;
}

export interface SearchConsolePerformance {
  siteUrl: string;
  /** The dates actually queried. Search Console lags ~3 days, so this is never "today". */
  startDate: string;
  endDate: string;
  /** `ctr` and `position` are null when Google had no data for the window: a rate over nothing is unknown, not 0. */
  totals: { clicks: number; impressions: number; ctr: number | null; position: number | null };
  topQueries: SearchConsoleRow[];
  topPages: SearchConsoleRow[];
}

/** The optional connectors that ask Google for one more permission when they are connected. */
export type GoogleFeature = 'merchant-center' | 'business-profile';

export const fetchGoogleStatus = () => api.get<SearchConsoleStatus>('/google/status');

/**
 * Starts the connect flow.
 *
 * The URL is built server-side because it carries a signed `state` that identifies the user and
 * store — Google's callback has no session of its own, so that state says who STARTED the flow.
 * Navigating away is deliberate: nothing is connected until Google redirects back, the server has
 * exchanged the code, and this app confirms it (finishGoogleConnect).
 */
export async function startGoogleConnect(returnTo?: 'onboarding', feature?: GoogleFeature): Promise<void> {
  // `returnTo` is signed into the state server-side, so Google sends the merchant back to guided
  // setup rather than to Integrations. Absent, the flow is exactly what it always was.
  //
  // `feature` asks Google for that connector's permission as well (Merchant Center or Business Profile). It is only
  // sent from that connector's own Connect, so a merchant who wants Search Console is never shown the wider screen.
  const query = [returnTo ? `returnTo=${returnTo}` : '', feature ? `feature=${feature}` : ''].filter(Boolean).join('&');
  const { url } = await api.get<{ url: string }>(`/google/auth-url${query ? `?${query}` : ''}`);
  // Google's consent screen refuses to load inside an iframe, so inside the Shopify admin it is opened
  // in the top-level window; the callback then returns the merchant to the app inside their admin.
  openOutsideAdmin(url);
}

/**
 * Confirms the connection Google just approved. The redirect back to the app carries a secret that exists nowhere
 * else; presenting it here, signed in, is what proves the person who approved at Google is the merchant whose
 * store this is. Someone who was only sent a consent link by another merchant has neither half.
 */
export const finishGoogleConnect = (grant: string) => api.post<SearchConsoleStatus>('/google/connect', { grant });

/** The properties the connected account can read, for the merchant to choose between. */
export const fetchGoogleSites = () => api.get<SearchConsoleSite[]>('/google/sites');

/** Records which property this store reports on. The server verifies it against the account. */
export const selectGoogleSite = (siteUrl: string) =>
  api.post<SearchConsoleStatus>('/google/site', { siteUrl });

export const fetchGooglePerformance = (days = 28) =>
  api.get<SearchConsolePerformance>(`/google/performance?days=${days}`);

export const disconnectGoogle = () => api.post<SearchConsoleStatus>('/google/disconnect', {});

/**
 * Turns the `?google=` parameter on the post-OAuth redirect into something worth reading.
 *
 * The backend sends a CODE rather than a message, because that redirect lands in browser history
 * — Google's own error text can name the account and the property. The wording lives here.
 */
export function describeGoogleOutcome(
  outcome: string | null,
  reason: string | null,
): { tone: 'success' | 'error' | 'info'; message: string } | null {
  if (outcome === 'connected') {
    return {
      tone: 'success',
      message: 'Google connected. Choose an account or property to read.',
    };
  }
  if (outcome !== 'failed') return null;

  const message = (() => {
    switch (reason) {
      case 'GOOGLE_ACCESS_DENIED':
        return 'Google access was not granted.';
      case 'GOOGLE_NO_REFRESH_TOKEN':
        // The one failure the merchant must act on outside Rankvora AI, so it says exactly where to go.
        return 'Google did not return a renewable connection. Remove Rankvora AI at myaccount.google.com/permissions, then connect again.';
      case 'GOOGLE_STATE_INVALID':
      case 'GOOGLE_GRANT_INVALID':
        return 'That link expired. Connect again.';
      case 'GOOGLE_NOT_CONFIGURED':
        return 'Search Console is not configured on this server.';
      default:
        return 'Search Console could not be connected.';
    }
  })();

  return { tone: 'error', message };
}
