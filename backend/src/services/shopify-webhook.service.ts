import { createHmac, timingSafeEqual } from 'node:crypto';
import { and, eq, gte, isNull } from 'drizzle-orm';
import { db } from '../db/client.js';
import { integrations, notifications, shopifyConnections } from '../db/schema.js';
import { NOTIFICATION_LINKS, createNotification } from './notification.service.js';
import { eraseShopData } from './shop-erasure.service.js';
import { env } from '../config/env.js';
import { logValue } from '../lib/logger.js';

/**
 * ─── Which webhooks reach this file, and how they are subscribed ─────
 *
 * Every subscription is declared in shopify.app.toml and delivered to /api/shopify/webhooks/*:
 *
 *   app/uninstalled     the merchant removed the app            → handleAppUninstalled
 *   app/scopes_update   the granted access scopes changed        → handleAppScopesUpdate
 *   customers/data_request, customers/redact, shop/redact       → the three mandatory privacy handlers
 *
 * Nothing registers a subscription at runtime. The app used to create an app/uninstalled subscription
 * through the Admin API at install; with the toml declaring the same topic that would deliver every
 * uninstall twice, and a subscription made in code cannot be seen or changed from the app's config.
 */

/** Shopify webhook HMAC: base64 HMAC-SHA256 of the raw request body, using the app secret. */
export function verifyWebhookHmac(rawBody: Buffer, hmacHeader: string | undefined): boolean {
  if (!hmacHeader || !env.shopifyApiSecret) return false;
  const digest = createHmac('sha256', env.shopifyApiSecret).update(rawBody).digest('base64');
  const a = Buffer.from(digest, 'utf8');
  const b = Buffer.from(hmacHeader, 'utf8');
  return a.length === b.length && timingSafeEqual(a, b);
}

const UNINSTALLED_NOTICE_TITLE = 'Shopify app uninstalled';

/**
 * Whether the merchant has already been told about THIS uninstall. A store keeps its notices across a
 * reinstall, so "any notice with this title" would be true for ever after the first uninstall; the line is
 * drawn at the latest install instead. Notices are stamped in whole seconds, so the install time is rounded
 * down to match: a notice written in the same second as the install, after it, still counts.
 */
async function alreadyToldOfUninstall(connection: typeof shopifyConnections.$inferSelect): Promise<boolean> {
  const since = new Date(Math.floor(connection.installedAt.getTime() / 1000) * 1000);
  const [notice] = await db
    .select({ id: notifications.id })
    .from(notifications)
    .where(and(
      eq(notifications.storeId, connection.storeId),
      eq(notifications.type, 'integration_alert'),
      eq(notifications.title, UNINSTALLED_NOTICE_TITLE),
      gte(notifications.createdAt, since),
    ))
    .limit(1);
  return Boolean(notice);
}

/**
 * `triggeredAt` is Shopify's X-Shopify-Triggered-At: when the merchant actually uninstalled. Shopify
 * delivers at least once and not in order, so this must be safe to run twice and to run late.
 *
 * It must also be safe to run AGAIN after it failed part-way, because that is what a retry is. A delivery
 * that finds `uninstalledAt` already set takes the duplicate path and does nothing more, so
 * `uninstalledAt` is what says "this has been dealt with" — and it is written LAST. Everything that has
 * to happen comes before it and can happen twice without harm: the integration row is set to a fixed value,
 * and the merchant is told only if this install has no notice about it yet. A delivery that fails anywhere
 * leaves `uninstalledAt` empty, and the retry starts again from the top and finishes the job.
 */
export async function handleAppUninstalled(shopDomain: string, triggeredAt?: Date | null) {
  const [connection] = await db.select().from(shopifyConnections).where(eq(shopifyConnections.shopDomain, shopDomain)).limit(1);
  if (!connection) return;

  if (connection.uninstalledAt) {
    // A duplicate or retried delivery. Everything below has already happened: do not tell the
    // merchant twice, and keep the time of the first uninstall.
    await db.update(shopifyConnections).set({ lastWebhookAt: new Date() }).where(eq(shopifyConnections.id, connection.id));
    return;
  }

  if (triggeredAt && triggeredAt.getTime() < connection.installedAt.getTime()) {
    // Delayed past a reinstall: the shop has been authorised again since this uninstall happened, so
    // acting on it would mark a live shop uninstalled. Acknowledged (the controller answers 200) so
    // Shopify stops retrying, but not applied. This stays ahead of every write below for that reason.
    console.log(`[scorelo-api] shopify: webhook app/uninstalled for ${shopDomain} ignored — triggered before the latest install`);
    return;
  }

  // Scoped to the shopify row. Without the provider predicate this marked EVERY integration on
  // the store disconnected, so uninstalling the Shopify app also reported Search Console,
  // Analytics and PageSpeed as disconnected when nothing had changed about them.
  await db
    .update(integrations)
    .set({ status: 'not_connected', notice: 'App was uninstalled from Shopify admin.' })
    .where(and(eq(integrations.storeId, connection.storeId), eq(integrations.provider, 'shopify')));

  // The merchant did this in Shopify's admin, not in Rankvora AI, so nothing on screen would ever
  // tell them their audits have stopped. This is exactly the event the bell exists for. A retry of a
  // delivery that got this far must not tell them a second time, hence the look first. (Two deliveries
  // in flight at the very same moment can still both get past it: nothing in the table is unique here.)
  if (!(await alreadyToldOfUninstall(connection))) {
    await createNotification({
      storeId: connection.storeId,
      type: 'integration_alert',
      title: UNINSTALLED_NOTICE_TITLE,
      message: `Rankvora AI was uninstalled from ${shopDomain}. Audits and fixes are paused until you reconnect the store.`,
      tone: 'critical',
      // Reconnecting is the only thing that answers this, and Integrations is where it happens.
      link: NOTIFICATION_LINKS.integrations,
    });
  }

  // The commit point, last. `uninstalledAt IS NULL` keeps the time of the first uninstall if another
  // delivery of the same event got here at the same moment.
  await db
    .update(shopifyConnections)
    .set({
      uninstalledAt: new Date(),
      lastWebhookAt: new Date(),
      // Shopify has revoked both tokens; keeping the refresh token until shop/redact (~48h) would
      // leave a live-looking credential that serves no purpose. (access_token_encrypted is NOT NULL,
      // so it stays — and is dead — and the expiry is set so nothing treats it as usable.)
      refreshTokenEncrypted: null,
      refreshTokenExpiresAt: null,
      accessTokenExpiresAt: new Date(0),
    })
    // `installedAt` is the install this delivery was judged against at the top: a reinstall that landed since then
    // is a live shop, and must not be marked uninstalled by an event about the previous install.
    .where(and(eq(shopifyConnections.id, connection.id), isNull(shopifyConnections.uninstalledAt), eq(shopifyConnections.installedAt, connection.installedAt)));

  console.log(`[scorelo-api] shopify: webhook app/uninstalled processed for ${shopDomain}`);
}

/**
 * How far from now an app/scopes_update may be, by Shopify's own clock, and still be acted on. Shopify
 * raises it within seconds of the change; ten minutes leaves room for a slow queue and a clock that is a
 * little out, and no more than that.
 */
export const SCOPES_UPDATE_MAX_AGE_MS = 10 * 60 * 1000;

/**
 * Why a scopes delivery must not be acted on, or null when it is recent enough. `triggeredAt` is
 * Shopify's X-Shopify-Triggered-At, already parsed by the controller (null when it was missing or not a
 * date). The distance is measured both ways, so a time in the future is no better than one long past.
 */
function whyScopesUpdateIsNotFresh(triggeredAt: Date | null, payload: unknown, now: number): string | null {
  const limit = `${SCOPES_UPDATE_MAX_AGE_MS / 60_000} minutes`;
  if (!triggeredAt) return 'it has no usable X-Shopify-Triggered-At header, so its age cannot be told';
  if (Math.abs(now - triggeredAt.getTime()) > SCOPES_UPDATE_MAX_AGE_MS) {
    return `it was triggered at ${triggeredAt.toISOString()}, which is more than ${limit} from now`;
  }
  // The header is not covered by the signature, so on its own it only keeps an honest late delivery out.
  // The body is signed, and Shopify puts the time of the change in it: when it is there, it has to agree.
  const signedAt = (payload as { updated_at?: unknown } | null)?.updated_at;
  const signedMs = typeof signedAt === 'string' ? Date.parse(signedAt) : Number.NaN;
  if (Number.isFinite(signedMs) && Math.abs(now - signedMs) > SCOPES_UPDATE_MAX_AGE_MS) {
    return `its signed updated_at (${new Date(signedMs).toISOString()}) is more than ${limit} from now`;
  }
  return null;
}

/** The scopes in a stored comma-separated list, as a set: their order and spacing carry no meaning. */
const scopeSet = (scopes: readonly string[]) => new Set(scopes.map((scope) => scope.trim()).filter(Boolean));

/** True when the stored list and the delivered one name the same scopes. */
function sameScopes(stored: string, delivered: readonly string[]): boolean {
  const kept = scopeSet(stored.split(','));
  const sent = scopeSet(delivered);
  return kept.size === sent.size && [...kept].every((scope) => sent.has(scope));
}

/**
 * The merchant approved a change to the access scopes (or Shopify applied one from a new app version).
 * `current` is the complete list now granted. Recording it keeps `shopify_connections.scope` — which
 * fixability.service.ts compares against before it offers an Apply — equal to what the shop actually
 * granted, instead of what it granted at install.
 *
 * Only a FRESH delivery is applied. The signature covers the body, and the body names no shop: the shop
 * is whatever X-Shopify-Shop-Domain says, which the signature does not cover. A genuine delivery that is
 * old (a late retry, or one somebody kept) could otherwise be applied to any shop and put a stale list
 * in its place. A delivery with no usable trigger time, or one too far from now, is acknowledged (the
 * controller answers 200, so Shopify stops retrying) and dropped, with one line in the log saying why.
 *
 * Dropping is the safe way to be wrong. `scope` only decides what the app OFFERS; Shopify enforces what
 * the token can really do. And it is rewritten from Shopify's own answer at every token exchange and
 * every refresh, so a real change that was dropped for arriving late is put right by the next refresh,
 * which a token's one-hour life puts at most an hour away for a shop that is in use.
 *
 * A delivery that names the scopes already stored writes nothing, not even the webhook stamp: there is
 * nothing to record, and a replay of the same list should leave no trace on the row.
 *
 * A payload without a usable `current` is ignored rather than guessed at: the stored scopes stay what
 * they were, which is the safe direction to be wrong (Apply is refused, never wrongly offered).
 */
export async function handleAppScopesUpdate(shopDomain: string, payload: unknown, triggeredAt: Date | null) {
  // Quoted: the shop is a request header, and a raw newline in it could forge a log line.
  const shop = logValue(shopDomain);

  const notFresh = whyScopesUpdateIsNotFresh(triggeredAt, payload, Date.now());
  if (notFresh) {
    console.log(`[scorelo-api] shopify: webhook app/scopes_update for ${shop} ignored — ${notFresh}`);
    return;
  }

  const current = (payload as { current?: unknown } | null)?.current;
  if (!Array.isArray(current) || !current.every((scope) => typeof scope === 'string')) {
    console.log(`[scorelo-api] shopify: webhook app/scopes_update for ${shop} ignored — it has no usable list of current scopes`);
    return;
  }

  const [connection] = await db.select().from(shopifyConnections).where(eq(shopifyConnections.shopDomain, shopDomain)).limit(1);
  if (!connection) {
    console.log(`[scorelo-api] shopify: webhook app/scopes_update for ${shop} ignored — no connection for that shop`);
    return;
  }

  if (sameScopes(connection.scope, current)) {
    console.log(`[scorelo-api] shopify: webhook app/scopes_update for ${shop} changes nothing — the stored scopes already match`);
    return;
  }

  await db
    .update(shopifyConnections)
    .set({ scope: current.join(','), lastWebhookAt: new Date() })
    .where(eq(shopifyConnections.id, connection.id));
  console.log(`[scorelo-api] shopify: webhook app/scopes_update processed for ${shop}`);
}

/** GDPR mandatory webhook — Rankvora AI stores no customer PII beyond what audits reference, so
 * this is an acknowledgement + audit-trail stamp, not a data export. */
export async function handleCustomersDataRequest(shopDomain: string) {
  await stampWebhook(shopDomain);
}

/** GDPR mandatory webhook — no customer PII is retained, so there is nothing to redact per customer. */
export async function handleCustomersRedact(shopDomain: string) {
  await stampWebhook(shopDomain);
}

/**
 * GDPR mandatory webhook, fires ~48h after uninstall. Erases what Rankvora AI holds about the shop —
 * credential, account, audits and everything under them — without touching another shop's data.
 * What goes and what stays is decided in shop-erasure.service.ts.
 */
export async function handleShopRedact(shopDomain: string, payload?: unknown) {
  const shopId = (payload as { shop_id?: unknown } | null | undefined)?.shop_id;
  const result = await eraseShopData(shopDomain, typeof shopId === 'number' || typeof shopId === 'string' ? shopId : null);
  console.log(
    `[scorelo-api] shopify: webhook shop/redact for ${shopDomain}: ${result.outcome}`
    + ` (accounts ${result.accountsDeleted}, stores ${result.storesDeleted}, trimmed ${result.storesTrimmed})`,
  );
}

async function stampWebhook(shopDomain: string) {
  const [connection] = await db.select().from(shopifyConnections).where(eq(shopifyConnections.shopDomain, shopDomain)).limit(1);
  if (!connection) return;
  await db.update(shopifyConnections).set({ lastWebhookAt: new Date() }).where(eq(shopifyConnections.id, connection.id));
}
