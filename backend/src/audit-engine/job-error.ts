import { StoreDataError, type StoreDataErrorCode } from './store-data/types.js';

/**
 * What a merchant is told when an analysis fails.
 *
 * `jobs.error` is served as it is by GET /api/jobs/:id, and the app shows it to the merchant (the
 * red banner on the Audit page). describeError() — the right text for a LOG line — carries the SQL of a
 * failed query, the driver's reason and the address of the Shopify API; those are for whoever runs the
 * server, not for the person who pressed "Run analysis". So the row holds one of these fixed sentences,
 * chosen by what kind of failure it was, and the detail goes to the `audit.failed` log line, which has the
 * job id to find it by.
 *
 * Each sentence says what happened in plain words and what the merchant can do about it. A failed run
 * saves nothing (the audit is written in one batch), so "your previous results still stand" is true of
 * all of them.
 */

/** One sentence for each way the store-data layer can fail. Typed as a Record so a new code cannot be forgotten. */
const BY_STORE_DATA_CODE: Record<StoreDataErrorCode, string> = {
  NOT_CONNECTED: 'Rankvora AI is not connected to a Shopify store. Connect your store on the Integrations page, then run the analysis again.',
  TOKEN_REVOKED: 'Shopify no longer accepts the access Rankvora AI was given to this store. Reconnect it on the Integrations page, then run the analysis again.',
  MISSING_SCOPES: 'Rankvora AI does not have every permission it needs in your Shopify store. Reconnect Shopify on the Integrations page and approve the permissions, then run the analysis again.',
  RATE_LIMITED: 'Shopify asked Rankvora AI to slow down. Wait a few minutes, then run the analysis again.',
  API_UNAVAILABLE: 'Rankvora AI could not reach Shopify. Your previous results still stand. Wait a few minutes, then run the analysis again.',
  MALFORMED_RESPONSE: 'Shopify sent an answer Rankvora AI could not read. Your previous results still stand. Wait a few minutes, then run the analysis again.',
};

/** For everything else — a database error, a bug, anything nobody planned for. */
export const GENERIC_JOB_FAILURE =
  'The analysis could not be completed. Your previous results still stand. Run it again in a moment, and if it keeps failing, contact support.';

/** The sentence to store in `jobs.error` for this failure. Never contains the error's own text. */
export function jobFailureMessage(error: unknown): string {
  if (error instanceof StoreDataError) return BY_STORE_DATA_CODE[error.code] ?? GENERIC_JOB_FAILURE;
  return GENERIC_JOB_FAILURE;
}
