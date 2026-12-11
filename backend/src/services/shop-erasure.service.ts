import { and, eq, inArray, or, sql } from 'drizzle-orm';
import { db, type BatchStatement } from '../db/client.js';
import { chunkForD1 } from '../db/limits.js';
import {
  audits, integrations, jobs, linkScans, notifications, pagespeedReports, shopifyConnections, stores, users,
} from '../db/schema.js';
import { storedFacts } from './store-profile.service.js';

/**
 * ─── Erasing a redacted shop's data (Shopify's shop/redact) ──────────
 * Shopify sends shop/redact 48 hours after a shop uninstalls the app: whatever is held about that
 * shop has to go. The catch is that a store row outlives a shop — it keeps its history across
 * Disconnect, and a DIFFERENT shop can then be connected to it. So "delete the shop's store row" is
 * not the same thing as "delete the shop's data".
 *
 * Which shop a row came from is recorded on the connection, the store's last Shopify read
 * (stores.shopify_profile), each audit (metadata.shopDomain), each link scan and the Shopify
 * integration row. Those decide:
 *
 *   · No store of the account has anything from another shop → the account is the shop's own (the
 *     shop is the identity, shopify-account.service.ts). The account is deleted, and the foreign
 *     keys take every row under it: audits, findings, settings, tokens, everything.
 *   · One store of a shared account has only this shop's records → that whole store is deleted.
 *   · A store ALSO holds another shop's records → only what can be shown to be this shop's goes:
 *     its connection, audits (with their findings and fix proposals), link scans, PageSpeed runs of
 *     its addresses, the notifications that name it, and the Shopify facts copied onto the store.
 *     Settings, guided-setup answers and the like carry no shop and are in use by the other shop,
 *     so they stay. Deleting another shop's data to be thorough would be the worse mistake.
 *
 * Every write for one store is a single batch (all of it or none), and running it again finds
 * nothing left, so Shopify's retries are harmless.
 */

export interface ShopErasureResult {
  /**
   * 'installed'      — the shop has the app installed (it came back); nothing was erased.
   * 'address-reused' — the address is on file for a different Shopify shop id; nothing was erased.
   * 'nothing-held'   — nothing on file for this shop.
   */
  outcome: 'erased' | 'installed' | 'address-reused' | 'nothing-held';
  accountsDeleted: number;
  storesDeleted: number;
  /** Stores that also hold another shop's data, where only this shop's rows were removed. */
  storesTrimmed: number;
}

type StoreRow = typeof stores.$inferSelect;

const SHOP_DOMAIN = /^[a-z0-9][a-z0-9-]*\.myshopify\.com$/;

const nothing = (outcome: ShopErasureResult['outcome']): ShopErasureResult =>
  ({ outcome, accountsDeleted: 0, storesDeleted: 0, storesTrimmed: 0 });

const lowerShop = (column: unknown) => sql<string | null>`lower(${column})`;
const auditShop = sql<string | null>`lower(json_extract(${audits.metadata}, '$.shopDomain'))`;
const profileShop = sql<string | null>`lower(json_extract(${stores.shopifyProfile}, '$.shopDomain'))`;

export async function eraseShopData(shopDomain: string, shopId?: string | number | null): Promise<ShopErasureResult> {
  const domain = shopDomain.trim().toLowerCase();
  // Everything below matches on this value, so it must be a real shop address and nothing else.
  if (!SHOP_DOMAIN.test(domain)) return nothing('nothing-held');
  const id = String(shopId ?? '');
  const gid = /^\d+$/.test(id) ? `gid://shopify/Shop/${id}` : null;

  const byDomain = sql`lower(${shopifyConnections.shopDomain}) = ${domain}`;
  const connections = await db
    .select()
    .from(shopifyConnections)
    .where(gid ? or(byDomain, eq(shopifyConnections.shopGid, gid)) : byDomain);

  if (gid && connections.some((row) => row.shopDomain.toLowerCase() === domain && row.shopGid && row.shopGid !== gid)) {
    return nothing('address-reused');
  }
  if (connections.some((row) => row.uninstalledAt === null)) {
    await db.update(shopifyConnections).set({ lastWebhookAt: new Date() }).where(inArray(shopifyConnections.id, connections.map((row) => row.id)));
    return nothing('installed');
  }

  /** The address named by the webhook, and any older one recorded for the same shop id. */
  const domains = [...new Set([domain, ...connections.map((row) => row.shopDomain.toLowerCase())])];
  const connectionIds = new Set(connections.map((row) => row.id));

  const named = [
    connections.map((row) => ({ storeId: row.storeId })),
    await db.select({ storeId: stores.id }).from(stores).where(inArray(profileShop, domains)),
    await db.selectDistinct({ storeId: audits.storeId }).from(audits).where(inArray(auditShop, domains)),
    await db.selectDistinct({ storeId: linkScans.storeId }).from(linkScans).where(inArray(lowerShop(linkScans.shopDomain), domains)),
    await db
      .select({ storeId: integrations.storeId })
      .from(integrations)
      .where(and(eq(integrations.provider, 'shopify'), inArray(lowerShop(integrations.accountDetail), domains))),
  ];
  const candidateIds = [...new Set(named.flat().map((row) => row.storeId))];
  if (candidateIds.length === 0) return nothing('nothing-held');

  const candidates: StoreRow[] = [];
  for (const chunk of chunkForD1(candidateIds)) candidates.push(...await db.select().from(stores).where(inArray(stores.id, chunk)));

  const result = nothing('erased');
  for (const ownerId of new Set(candidates.map((store) => store.ownerId))) {
    const owned = await db.select().from(stores).where(eq(stores.ownerId, ownerId));
    const seen = await shopsSeen(owned, connectionIds);
    const hasAnotherShop = (storeId: number) => [...(seen.get(storeId) ?? [])].some((shop) => !domains.includes(shop));

    if (!owned.some((store) => hasAnotherShop(store.id))) {
      // The account, and through the foreign keys every row of every store under it.
      await db.delete(users).where(eq(users.id, ownerId));
      result.accountsDeleted += 1;
      result.storesDeleted += owned.length;
      continue;
    }
    for (const store of owned.filter((row) => candidateIds.includes(row.id))) {
      if (hasAnotherShop(store.id)) {
        await trimStore(store, domains, connectionIds);
        result.storesTrimmed += 1;
      } else {
        await db.delete(stores).where(eq(stores.id, store.id));
        result.storesDeleted += 1;
      }
    }
  }
  return result;
}

/**
 * Every shop each store has records of. A connection that is one of the redacted shop's counts as
 * that shop even under an older address; any other connection is somebody else's.
 */
async function shopsSeen(owned: StoreRow[], redactedConnections: ReadonlySet<number>): Promise<Map<number, Set<string>>> {
  const seen = new Map<number, Set<string>>();
  const add = (storeId: number, shop: string | null | undefined) => {
    if (!shop) return;
    seen.set(storeId, (seen.get(storeId) ?? new Set()).add(shop.toLowerCase()));
  };

  for (const store of owned) add(store.id, storedFacts(store.shopifyProfile)?.shopDomain);

  for (const ids of chunkForD1(owned.map((store) => store.id))) {
    for (const row of await db.select().from(shopifyConnections).where(inArray(shopifyConnections.storeId, ids))) {
      if (!redactedConnections.has(row.id)) add(row.storeId, row.shopDomain);
    }
    for (const row of await db.selectDistinct({ storeId: audits.storeId, shop: auditShop }).from(audits).where(inArray(audits.storeId, ids))) {
      add(row.storeId, row.shop);
    }
    for (const row of await db.selectDistinct({ storeId: linkScans.storeId, shop: linkScans.shopDomain }).from(linkScans).where(inArray(linkScans.storeId, ids))) {
      add(row.storeId, row.shop);
    }
    const shopRows = await db
      .select({ storeId: integrations.storeId, account: integrations.accountDetail })
      .from(integrations)
      .where(and(eq(integrations.provider, 'shopify'), inArray(integrations.storeId, ids)));
    // The column is free text; only a shop address says anything about which shop it was.
    for (const row of shopRows) if (SHOP_DOMAIN.test(row.account?.toLowerCase() ?? '')) add(row.storeId, row.account);
  }
  return seen;
}

/** True when `text` names this shop — not merely an address that ends with it (a-shop vs shop). */
function names(text: string, domain: string): boolean {
  const escaped = domain.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(^|[^a-z0-9-])${escaped}(?![a-z0-9-])`, 'i').test(text);
}

const hostOf = (url: string | null | undefined): string | null => {
  if (!url) return null;
  try {
    return new URL(url.includes('://') ? url : `https://${url}`).host.toLowerCase();
  } catch {
    return null;
  }
};

/** Removes the redacted shop's rows from a store that another shop's data also lives in. */
async function trimStore(store: StoreRow, domains: string[], redactedConnections: ReadonlySet<number>): Promise<void> {
  const facts = storedFacts(store.shopifyProfile);
  const factsAreTheirs = facts !== null && domains.includes(facts.shopDomain.toLowerCase());

  // Which web addresses were this shop's, and which are the other's — for the PageSpeed runs,
  // which record a URL rather than a shop. An address both have used is left alone.
  const theirs = new Set<string>(domains);
  const others = new Set<string>();
  const note = (set: Set<string>, url: string | null | undefined) => {
    const host = hostOf(url);
    if (host) set.add(host);
  };
  note(factsAreTheirs ? theirs : others, facts?.url);
  const scans = await db
    .select({ shop: linkScans.shopDomain, origin: linkScans.origin, hosts: linkScans.hosts })
    .from(linkScans)
    .where(eq(linkScans.storeId, store.id));
  for (const scan of scans) {
    const set = scan.shop && domains.includes(scan.shop.toLowerCase()) ? theirs : others;
    note(set, scan.origin);
    for (const host of (scan.hosts as { list?: string[] } | null)?.list ?? []) note(set, host);
  }

  const measured = await db
    .select({ id: pagespeedReports.id, url: pagespeedReports.requestedUrl })
    .from(pagespeedReports)
    .where(eq(pagespeedReports.storeId, store.id));
  const measurementIds = measured
    .filter((row) => {
      const host = hostOf(row.url);
      return host !== null && theirs.has(host) && !others.has(host);
    })
    .map((row) => row.id);

  const bell = await db
    .select({ id: notifications.id, title: notifications.title, message: notifications.message })
    .from(notifications)
    .where(eq(notifications.storeId, store.id));
  const notificationIds = bell
    .filter((row) => domains.some((domain) => names(`${row.title} ${row.message}`, domain)))
    .map((row) => row.id);

  const auditIds = (await db
    .select({ id: audits.id })
    .from(audits)
    .where(and(eq(audits.storeId, store.id), inArray(auditShop, domains)))).map((row) => row.id);

  const writes: BatchStatement[] = [
    db.delete(linkScans).where(and(eq(linkScans.storeId, store.id), inArray(lowerShop(linkScans.shopDomain), domains))),
    db
      .update(integrations)
      .set({ status: 'not_connected', accountDetail: null, lastSyncedAt: null, notice: null })
      .where(and(eq(integrations.storeId, store.id), eq(integrations.provider, 'shopify'), inArray(lowerShop(integrations.accountDetail), domains))),
  ];
  // Jobs first: deleting an audit only blanks jobs.audit_id, which would leave the run behind.
  for (const ids of chunkForD1(auditIds)) {
    writes.push(db.delete(jobs).where(and(eq(jobs.storeId, store.id), inArray(jobs.auditId, ids))));
    // Cascades to audit_scores, findings and ai_fix_proposals.
    writes.push(db.delete(audits).where(inArray(audits.id, ids)));
  }
  for (const ids of chunkForD1(measurementIds)) writes.push(db.delete(pagespeedReports).where(inArray(pagespeedReports.id, ids)));
  for (const ids of chunkForD1(notificationIds)) writes.push(db.delete(notifications).where(inArray(notifications.id, ids)));
  for (const ids of chunkForD1([...redactedConnections])) {
    writes.push(db.delete(shopifyConnections).where(and(eq(shopifyConnections.storeId, store.id), inArray(shopifyConnections.id, ids))));
  }
  if (factsAreTheirs) {
    // Only a column still holding what Shopify reported for this shop; a hand edit is not Shopify's.
    const cleared: Partial<typeof stores.$inferInsert> = { shopifyProfile: null };
    if (facts.name && store.name === facts.name) cleared.name = '';
    if (facts.name && store.workspaceName === facts.name) cleared.workspaceName = '';
    if (facts.url && store.url === facts.url) cleared.url = '';
    if (facts.country && store.country === facts.country) cleared.country = 'Unspecified';
    if (facts.currency && store.currency === facts.currency) cleared.currency = 'Unspecified';
    if (facts.timezone && store.timezone === facts.timezone) cleared.timezone = 'Unspecified';
    writes.push(db.update(stores).set(cleared).where(eq(stores.id, store.id)));
  }
  await db.batch(writes as [BatchStatement, ...BatchStatement[]]);
}
