import { and, eq, isNull } from 'drizzle-orm';
import { db } from '../../db/client.js';
import { shopifyConnections, stores } from '../../db/schema.js';
import { getValidAccessToken, markShopifyTokenRejected, renewRejectedAccessToken } from '../../services/shopify-oauth.service.js';
import { loadAiDiscoveryInputs } from '../../services/ai-discovery.service.js';
import { pageSpeedInputs } from '../../services/pagespeed.service.js';
import { ShopifyClient } from './shopify-client.js';
import { ShopifyStoreDataProvider } from './shopify.provider.js';
import { StoreDataError, type StoreDataProvider } from './types.js';

export * from './types.js';

/** True when the store has a live (non-uninstalled) Shopify connection. Used by the audit
 * trigger to reject a run up-front instead of failing minutes later inside the worker. */
export async function hasStoreDataSource(storeId: number): Promise<boolean> {
  const [connection] = await db
    .select({ id: shopifyConnections.id })
    .from(shopifyConnections)
    .where(and(eq(shopifyConnections.storeId, storeId), isNull(shopifyConnections.uninstalledAt)))
    .limit(1);
  return Boolean(connection);
}

/**
 * An authenticated Shopify client for a store, or a StoreDataError explaining why not.
 *
 * Extracted from resolveStoreDataProvider rather than copied: this is the one place that turns a
 * stored connection into a usable token, so a second caller (the alt-text preview, which needs a
 * handful of products rather than a whole snapshot) cannot end up with its own subtly different
 * token-refresh path. The token is decrypted here, used for this request, and never returned.
 */
export async function resolveShopifyClient(storeId: number, options: { passive?: boolean } = {}): Promise<ShopifyClient> {
  const [connection] = await db
    .select()
    .from(shopifyConnections)
    .where(and(eq(shopifyConnections.storeId, storeId), isNull(shopifyConnections.uninstalledAt)))
    .limit(1);

  if (!connection) {
    throw new StoreDataError('NOT_CONNECTED', 'No connected Shopify store — connect a store before running an audit', false);
  }

  // Expiring offline tokens live one hour, so this renews first when the stored token is at or
  // near expiry — otherwise a long audit would start with a token that dies mid-run.
  const accessToken = await getValidAccessToken(connection);
  return new ShopifyClient({
    shopDomain: connection.shopDomain,
    accessToken,
    // A run can outlive the hour this token is good for (a long audit, a big catalogue). When Shopify
    // refuses the token mid-run the client asks for a renewed one and carries on; only a connection
    // Shopify really will not serve any more ends the run, and it is marked for the merchant then.
    // A passive client only asks. It neither renews a refused token nor marks the connection revoked, so a
    // side question (the plan's billing state) cannot change what the merchant's own action then reports.
    renewToken: options.passive ? undefined : (rejected) => renewRejectedAccessToken(connection.id, rejected),
    onRevoked: options.passive ? undefined : () => markShopifyTokenRejected(storeId),
  });
}

/**
 * Resolves the data provider for a store. Today only Shopify exists; adding another platform
 * means adding one provider here, not touching any check (master prompt C6).
 */
export async function resolveStoreDataProvider(storeId: number): Promise<StoreDataProvider> {
  const [store] = await db.select().from(stores).where(eq(stores.id, storeId)).limit(1);
  if (!store) throw new StoreDataError('NOT_CONNECTED', 'Store not found', false);

  const [connection] = await db
    .select()
    .from(shopifyConnections)
    .where(and(eq(shopifyConnections.storeId, storeId), isNull(shopifyConnections.uninstalledAt)))
    .limit(1);

  if (!connection) {
    throw new StoreDataError('NOT_CONNECTED', 'No connected Shopify store — connect a store before running an audit', false);
  }

  // Decrypted only here, held only for this run's lifetime, never logged or returned by any API.
  const client = await resolveShopifyClient(storeId);

  // The merchant's own AI Discovery inputs — the IndexNow key and the questions they track.
  // Loaded here rather than inside the provider or the checks: a check is a pure function of a
  // snapshot, and that property is what lets every one of them be tested without a database.
  const aiDiscovery = await loadAiDiscoveryInputs(storeId);

  // The store's most recent PageSpeed measurements. Read here, not run here: a measurement is tens of
  // seconds of Google's time, so a stale one is refreshed beside the analysis by the runner instead
  // (services/pagespeed.service.ts, startPageSpeedRefresh).
  const pageSpeed = await pageSpeedInputs(storeId);

  return new ShopifyStoreDataProvider(
    client,
    storeId,
    connection.shopDomain,
    store.pageLimit,
    aiDiscovery,
    pageSpeed,
  );
}
