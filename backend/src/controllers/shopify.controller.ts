import type { Request, Response } from 'express';
import { env } from '../config/env.js';
import { ApiError } from '../middleware/error.js';
import { optionalStoreId, requireUserId } from '../lib/requestContext.js';
import { parseShopHandle } from '../lib/shopify-shop.js';
import { callbackQuerySchema, type OpenBody } from '../schemas/shopify.schema.js';
import { buildInstallUrl, disconnectShopify, handleShopifyCallback } from '../services/shopify-oauth.service.js';
import { getShopifyStatus, syncShopifyStore } from '../services/shopify-sync.service.js';
import { getCurrentStoreId } from '../services/store.service.js';
import { adminAppUrl, entryForShop } from '../services/shopify-embedded.service.js';
import { describeError, logValue } from '../lib/logger.js';
import {
  handleAppScopesUpdate,
  handleAppUninstalled,
  handleCustomersDataRequest,
  handleCustomersRedact,
  handleShopRedact,
  verifyWebhookHmac,
} from '../services/shopify-webhook.service.js';

/**
 * Returns the Shopify authorization URL for the caller to navigate to.
 *
 * It returns JSON rather than a 302 on purpose. Rankvora AI authenticates with a bearer token in the
 * Authorization header, and a top-level browser navigation cannot send one — so a redirect
 * endpoint behind `authenticate` would 401 every merchant who clicked Connect. The client fetches
 * this with its token, then sets window.location to the returned URL.
 *
 * The URL is built server-side and carries a signed state nonce, so the client cannot influence
 * which user, which app or which scopes the authorization is for.
 */
export async function getInstall(req: Request, res: Response) {
  const userId = requireUserId(req);
  const shop = String(req.query.shop);
  // An install can only be started for the shop the caller is signed in as (its ID token). Otherwise a
  // merchant could mint a link carrying THEIR account in the state for somebody else's shop, and the
  // victim approving it on Shopify would file their shop, token and catalogue under the attacker's account.
  //
  // A request with no shop is refused too, not waved through: `authenticate` sets req.shop on every request
  // it lets in, so only a request that did not come through it would lack one, and a check that is skipped
  // when its input is missing fails open. Development mock auth signs in as user 1 and has no shop to
  // compare, so it is the one exemption (and it exists only when NODE_ENV is "development").
  if (!env.mockAuthEnabled && req.shop !== shop) {
    throw new ApiError(403, 'You can only connect the Shopify store you are signed in with', 'SHOPIFY_SHOP_MISMATCH');
  }
  // Resolved HERE, through the same seam GET /shopify/status reads, and signed into the OAuth
  // state so the callback attaches the connection to the store the merchant is actually looking
  // at — rather than picking one for itself once the merchant is no longer in the request.
  const storeId = await getCurrentStoreId(userId, optionalStoreId(req));
  // Quoted: `shop` is the caller's query string, and a raw newline in it could forge a log line.
  console.log(`[scorelo-api] shopify: installation started for ${logValue(shop)} (user ${userId}, store ${storeId})`);
  res.json({ data: { url: buildInstallUrl(userId, storeId, shop) } });
}

/**
 * The bare site's one question: "which store?". Answers with the Shopify address to send the visitor
 * to — the app in their admin when it is installed there, Shopify's install screen when it is not.
 *
 * Anonymous by design: it identifies nothing and issues nothing, and the visitor proves who they are
 * to Shopify, not to this site. The only thing taken from the request is the store handle, validated
 * and rebuilt server-side (services/shopify-embedded.service.ts, entryForShop), so this cannot be
 * turned into a redirect to anywhere but a Shopify address.
 *
 * What it tells a stranger: whether the app is installed on the store handle they typed — as `installed`, and
 * just as plainly in which address `url` is. Nothing about who owns the store or what is in it. That is the
 * price of answering "which store?" before anyone is signed in: an installed shop is sent to a different
 * Shopify page than one that is not, so the answer cannot be hidden without sending everyone to the same
 * place. The route is rate limited (routes/shopify.ts).
 */
export async function postOpen(req: Request, res: Response) {
  const handle = parseShopHandle((req.body as OpenBody).shop);
  if (!handle) {
    throw new ApiError(400, 'Enter your store’s Shopify address, for example my-store.myshopify.com.', 'SHOPIFY_SHOP_INVALID');
  }
  const entry = await entryForShop(handle);
  console.log(`[scorelo-api] shopify: ${handle}.myshopify.com asked to ${entry.installed ? 'open' : 'install'} the app rid=${req.requestId ?? '-'}`);
  res.json({ data: entry });
}

/** A shop domain taken from the callback's query, kept only when it has the shape of a real one. */
function plainShop(raw: unknown): string | null {
  return typeof raw === 'string' && /^[a-z0-9][a-z0-9-]*\.myshopify\.com$/.test(raw) ? raw : null;
}

/** A reason Shopify itself reported on the redirect (`?error=`), kept only when it is a plain token —
 * it is written into a URL the merchant's browser keeps. */
function reportedReason(raw: unknown): string {
  const value = typeof raw === 'string' ? raw : '';
  return /^[A-Za-z0-9_.-]{1,64}$/.test(value) ? value : 'failed';
}

/**
 * Where the merchant's browser lands after the OAuth round trip, with an outcome the Integrations
 * page reads. `reason` is a stable code, never a raw error message.
 *
 * The merchant left the Shopify admin to reach Shopify's permission screen, so they come back to the
 * app INSIDE their admin (the bare site has no session and nothing to show outside the admin's
 * iframe). With no shop to name, it returns to the site as it always did.
 */
function frontendReturn(outcome: 'connected' | 'failed' | 'cancelled', reason?: string, shop?: string | null): string {
  const url = shop && env.shopifyApiKey ? new URL(adminAppUrl(shop, '/integrations')) : new URL('/integrations', env.frontendUrl);
  url.searchParams.set('shopify', outcome);
  if (reason) url.searchParams.set('reason', reason);
  return url.toString();
}

/**
 * Shopify redirects the merchant's BROWSER here after they approve — or decline — the permissions
 * Rankvora AI asks for when connecting a store from Integrations or granting access it was missing. Every
 * outcome has to end in a page rather than a JSON error; failures redirect back to Integrations with a
 * code the UI turns into merchant-readable wording, and nothing is marked connected unless
 * handleShopifyCallback succeeded.
 *
 * This is NOT how a merchant signs in: inside the Shopify admin the shop is identified by its ID token
 * (middleware/authenticate.ts), and the callback only attaches a store to a session that already exists
 * — through the signed `state` made when the merchant pressed Connect.
 */
export async function getCallback(req: Request, res: Response) {
  const shop = plainShop(req.query.shop);

  // The merchant declined the permission screen. Not an error — say so plainly.
  if (typeof req.query.error === 'string') {
    const cancelled = req.query.error === 'access_denied';
    console.log(`[scorelo-api] shopify: installation ${cancelled ? 'cancelled by merchant' : 'rejected'} (${logValue(req.query.error)}) rid=${req.requestId ?? '-'}`);
    return res.redirect(frontendReturn(cancelled ? 'cancelled' : 'failed', reportedReason(req.query.error), shop));
  }

  const parsed = callbackQuerySchema.safeParse(req.query);
  if (!parsed.success) {
    console.warn(`[scorelo-api] shopify: callback rejected — malformed query rid=${req.requestId ?? '-'}`);
    return res.redirect(frontendReturn('failed', 'invalid_callback', shop));
  }

  try {
    await handleShopifyCallback(req.query as Record<string, unknown>);
    return res.redirect(frontendReturn('connected', undefined, parsed.data.shop));
  } catch (error) {
    const reason = error instanceof ApiError ? error.code ?? 'connect_failed' : 'connect_failed';
    // The underlying error, not only the code. Anything that is not an ApiError — a database
    // failure, Shopify not answering — was logged as the bare word "connect_failed", which said an
    // install had failed and nothing about why.
    console.warn(`[scorelo-api] shopify: installation failed — ${reason} (${describeError(error)})`);
    return res.redirect(frontendReturn('failed', reason, shop));
  }
}

/** Connection state for the current store. Contains no token, in any form. */
export async function getStatus(req: Request, res: Response) {
  const userId = requireUserId(req);
  res.json({ data: await getShopifyStatus(userId, optionalStoreId(req)) });
}

export async function postSync(req: Request, res: Response) {
  const userId = requireUserId(req);
  res.json({ data: await syncShopifyStore(userId, optionalStoreId(req)) });
}

export async function postDisconnect(req: Request, res: Response) {
  const userId = requireUserId(req);
  // Resolve through the tenancy seam so a caller can only ever disconnect their own store.
  const resolvedStoreId = await getCurrentStoreId(userId, optionalStoreId(req));
  await disconnectShopify(resolvedStoreId);
  res.json({ data: await getShopifyStatus(userId, resolvedStoreId) });
}

/** Shopify retries a failed delivery for 48 hours; one older than that is a replay, not a retry. */
const WEBHOOK_MAX_AGE_MS = 48 * 60 * 60 * 1000;

/** Fields of a signed webhook body that name the shop it is about. `domain` is deliberately absent:
 * on app/uninstalled it is the shop's PRIMARY domain, which is not its *.myshopify.com address. */
const BODY_SHOP_FIELDS = ['shop_domain', 'myshopify_domain'] as const;

/**
 * Checks a webhook delivery and returns the shop it is for.
 *
 * The HMAC covers the BODY only. The shop to act on comes from X-Shopify-Shop-Domain, which the HMAC does
 * not cover, so a genuine signed delivery for shop A could otherwise be replayed with shop B in that
 * header — and shop/redact is an irreversible erase. The signed body's own shop must therefore agree with
 * the header, the topic header (when present) must be this route's topic, and a delivery older than the
 * retry window is refused.
 */
function verifyWebhookOrThrow(req: Request, topic: string): { shopDomain: string; triggeredAt: Date | null } {
  const hmacHeader = req.headers['x-shopify-hmac-sha256'];
  const shopDomain = req.headers['x-shopify-shop-domain'];
  if (!req.rawBody || typeof hmacHeader !== 'string' || !verifyWebhookHmac(req.rawBody, hmacHeader)) {
    throw new ApiError(401, 'Invalid Shopify webhook signature', 'SHOPIFY_WEBHOOK_HMAC_INVALID');
  }
  if (typeof shopDomain !== 'string') throw new ApiError(400, 'Missing shop domain header', 'SHOPIFY_WEBHOOK_MISSING_SHOP');

  const topicHeader = req.headers['x-shopify-topic'];
  if (typeof topicHeader === 'string' && topicHeader.toLowerCase() !== topic) {
    throw new ApiError(400, 'Webhook topic does not match this endpoint', 'SHOPIFY_WEBHOOK_TOPIC_MISMATCH');
  }

  const body = req.body as Record<string, unknown> | null | undefined;
  for (const field of BODY_SHOP_FIELDS) {
    const named = body?.[field];
    if (typeof named === 'string' && named.toLowerCase() !== shopDomain.toLowerCase()) {
      throw new ApiError(401, 'Webhook shop does not match the signed payload', 'SHOPIFY_WEBHOOK_SHOP_MISMATCH');
    }
  }

  const triggered = req.headers['x-shopify-triggered-at'];
  const triggeredMs = typeof triggered === 'string' ? Date.parse(triggered) : Number.NaN;
  const triggeredAt = Number.isFinite(triggeredMs) ? new Date(triggeredMs) : null;
  if (triggeredAt && Date.now() - triggeredAt.getTime() > WEBHOOK_MAX_AGE_MS) {
    throw new ApiError(401, 'Webhook delivery is too old', 'SHOPIFY_WEBHOOK_STALE');
  }

  return { shopDomain, triggeredAt };
}

export async function postWebhookAppUninstalled(req: Request, res: Response) {
  const { shopDomain, triggeredAt } = verifyWebhookOrThrow(req, 'app/uninstalled');
  await handleAppUninstalled(shopDomain, triggeredAt);
  res.status(200).send();
}

export async function postWebhookAppScopesUpdate(req: Request, res: Response) {
  // The trigger time goes with it: the service applies only a fresh delivery, because the signature does not
  // tie the body to the shop in the header (see handleAppScopesUpdate).
  const { shopDomain, triggeredAt } = verifyWebhookOrThrow(req, 'app/scopes_update');
  await handleAppScopesUpdate(shopDomain, req.body, triggeredAt);
  res.status(200).send();
}

export async function postWebhookCustomersDataRequest(req: Request, res: Response) {
  const { shopDomain } = verifyWebhookOrThrow(req, 'customers/data_request');
  await handleCustomersDataRequest(shopDomain);
  res.status(200).send();
}

export async function postWebhookCustomersRedact(req: Request, res: Response) {
  const { shopDomain } = verifyWebhookOrThrow(req, 'customers/redact');
  await handleCustomersRedact(shopDomain);
  res.status(200).send();
}

export async function postWebhookShopRedact(req: Request, res: Response) {
  const { shopDomain } = verifyWebhookOrThrow(req, 'shop/redact');
  await handleShopRedact(shopDomain, req.body);
  res.status(200).send();
}
