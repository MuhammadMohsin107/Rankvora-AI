import { StoreDataError } from '../audit-engine/store-data/types.js';
import { ApiError } from '../middleware/error.js';

/** A failure reading Shopify, as an answer the screen can act on. Anything else is passed on. */
export function throwShopifyError(error: unknown): never {
  if (!(error instanceof StoreDataError)) throw error;
  switch (error.code) {
    case 'NOT_CONNECTED':
      throw new ApiError(409, 'Connect your Shopify store first.', 'SHOPIFY_NOT_CONNECTED');
    case 'TOKEN_REVOKED':
      throw new ApiError(409, 'Shopify no longer accepts Rankvora AI’s access to this store. Reconnect it on the Integrations page.', 'SHOPIFY_RECONNECT_REQUIRED');
    case 'MISSING_SCOPES':
      throw new ApiError(403, 'Shopify refused: Rankvora AI is missing a permission for this. Reconnect your store to grant it.', 'MISSING_SCOPE');
    case 'RATE_LIMITED':
      throw new ApiError(429, 'Shopify is rate-limiting requests from this store. Wait a moment and try again.', 'SHOPIFY_RATE_LIMITED');
    default:
      throw new ApiError(502, `Shopify could not be reached: ${error.message}`, 'SHOPIFY_UNAVAILABLE');
  }
}
