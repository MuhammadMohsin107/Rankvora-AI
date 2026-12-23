import { eq } from 'drizzle-orm';
import { db } from '../db/client.js';
import { googleConnections } from '../db/schema.js';
import { ApiError } from '../middleware/error.js';
import {
  GOOGLE_REQUEST_TIMEOUT_MS,
  getValidGoogleAccessToken,
  markIntegrationStatus,
  type GoogleConnection,
  type GoogleProvider,
} from './google-oauth.service.js';

/**
 * ─── One authorised call to a Google API, for the connectors that read it ─
 *
 * The Merchant Center and Business Profile connectors share this; GA4 and Search Console predate it and
 * keep their own copies. What it guarantees is the same in every case:
 *
 *   - a request that never completes, or a 5xx, is "Google could not be reached" and not a 500 of ours;
 *   - a refusal is recorded against THIS provider's row only, so one connector's 403 cannot mark Search
 *     Console or Shopify as broken;
 *   - Google's error text is read to CLASSIFY the failure and is never passed on: it can name the
 *     account, the project and the quota, and this lands in a page a merchant screenshots;
 *   - a 200 whose body is not a JSON object is no answer at all, and is not read as "no rows".
 */

export interface GoogleErrorInfo {
  status: number;
  /** Google's status word, e.g. `UNAUTHENTICATED` or `PERMISSION_DENIED`. May be empty. */
  googleStatus: string;
  /** Google's own sentence, lower-cased. For matching only; never surfaced. */
  message: string;
  /** The machine reasons from `error.details[].reason`, e.g. `SERVICE_DISABLED`, `GCP_NOT_REGISTERED`. */
  reasons: string[];
}

export interface GoogleApiProfile {
  /** The integrations row a refusal is recorded against. */
  provider: GoogleProvider;
  /** What the API is called in a sentence: "Merchant Center", "Business Profile". */
  label: string;
  /** Error-code prefix: `MERCHANT` gives MERCHANT_UNAVAILABLE and MERCHANT_ACCESS_DENIED. */
  prefix: string;
  /** What a plain 403 means for this API, said to the merchant. */
  deniedMessage: string;
  /** What a 429 means, when it is more than "slow down" (Business Profile reports an unapproved project the same way). */
  rateLimitedMessage?: string;
  /**
   * First look at a failure, before the generic handling: return a specific error to throw it, or null
   * to fall through. The error is recorded on the provider's row so the card can show it.
   */
  classify?: (info: GoogleErrorInfo) => ApiError | null;
}

async function readErrorInfo(response: Response): Promise<GoogleErrorInfo> {
  const body = (await response.json().catch(() => null)) as {
    error?: { status?: unknown; message?: unknown; details?: Array<{ reason?: unknown }> };
  } | null;
  const error = body?.error;
  const reasons = Array.isArray(error?.details)
    ? error!.details!.map((detail) => (typeof detail?.reason === 'string' ? detail.reason : '')).filter(Boolean)
    : [];
  return {
    status: response.status,
    googleStatus: typeof error?.status === 'string' ? error.status : '',
    message: typeof error?.message === 'string' ? error.message.toLowerCase() : '',
    reasons,
  };
}

export async function googleApiCall<T>(
  connection: GoogleConnection,
  profile: GoogleApiProfile,
  url: string,
): Promise<T> {
  const accessToken = await getValidGoogleAccessToken(connection);
  const unavailable = () => new ApiError(502, `Google ${profile.label} could not be reached. Try again shortly.`, `${profile.prefix}_UNAVAILABLE`);

  let response: Response;
  try {
    response = await fetch(url, {
      method: 'GET',
      headers: { Authorization: `Bearer ${accessToken}` },
      signal: AbortSignal.timeout(GOOGLE_REQUEST_TIMEOUT_MS),
    });
  } catch (error) {
    console.error(`[scorelo-google] ${profile.label} request did not complete: ${error instanceof Error ? error.message : 'network error'}`);
    throw unavailable();
  }

  if (response.ok) {
    // Not a JSON object (a proxy's error page, an empty reply, a list): no answer, not "no rows".
    const payload: unknown = await response.json().catch(() => null);
    if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) {
      console.error(`[scorelo-google] ${profile.label} API returned a body that could not be read`);
      throw unavailable();
    }
    return payload as T;
  }

  const info = await readErrorInfo(response);

  const specific = profile.classify?.(info) ?? null;
  if (specific) {
    await markIntegrationStatus(connection.storeId, profile.provider, 'needs_attention', specific.message);
    throw specific;
  }

  // The token itself being refused is the GRANT failing, which every Google connector reads through.
  if (info.status === 401) {
    const reason = 'Reconnect Google to continue.';
    await db.update(googleConnections).set({ lastError: reason }).where(eq(googleConnections.id, connection.id));
    await markIntegrationStatus(connection.storeId, profile.provider, 'needs_attention', reason);
    throw new ApiError(401, reason, `${profile.prefix}_ACCESS_DENIED`);
  }

  if (info.status === 403) {
    await markIntegrationStatus(connection.storeId, profile.provider, 'needs_attention', profile.deniedMessage);
    throw new ApiError(403, profile.deniedMessage, `${profile.prefix}_ACCESS_DENIED`);
  }

  if (info.status === 404) {
    // The thing asked for is not there (a location or account removed since it was chosen).
    throw new ApiError(404, `That ${profile.label} item was not found on the connected Google account.`, `${profile.prefix}_NOT_FOUND`);
  }

  // Throttled. Not a verdict on the connection, so nothing is recorded against the row.
  if (info.status === 429) {
    console.error(`[scorelo-google] ${profile.label} API is rate limiting`);
    throw new ApiError(
      503,
      profile.rateLimitedMessage ?? `Google is limiting ${profile.label} requests right now. Try again in a minute.`,
      `${profile.prefix}_RATE_LIMITED`,
    );
  }

  console.error(`[scorelo-google] ${profile.label} API returned HTTP ${info.status}`);
  if (info.status >= 400 && info.status < 500) {
    throw new ApiError(502, `Google ${profile.label} did not accept that request.`, `${profile.prefix}_REJECTED`);
  }
  throw unavailable();
}

/** A page of a Google list endpoint, followed to the end or to `maxPages`. */
export async function collectPages<TPage extends { nextPageToken?: string }>(
  fetchPage: (pageToken: string | undefined) => Promise<TPage>,
  maxPages: number,
): Promise<{ pages: TPage[]; complete: boolean }> {
  const pages: TPage[] = [];
  let pageToken: string | undefined;
  do {
    const page = await fetchPage(pageToken);
    pages.push(page);
    pageToken = page.nextPageToken || undefined;
  } while (pageToken && pages.length < maxPages);
  return { pages, complete: !pageToken };
}
