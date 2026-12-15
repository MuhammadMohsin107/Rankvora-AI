/**
 * ─── Shared harness for the qa-auth-shopify-* tests ──────────────────
 *
 * Runs the REAL app (src/app.ts) over HTTP against the in-memory SQLite database helpers/database.ts builds
 * from the D1 migration. Shopify is replaced by a local stand-in: `fetch` to anything but this machine is
 * answered by `shopifyStandIn` (token endpoint + Admin API) or refused. Nothing here is a real credential,
 * and no request leaves the machine.
 */
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { createHmac } from 'node:crypto';
import jwt from 'jsonwebtoken';

await import('./database.js');

const { env } = await import('../../config/env.js');
const { closeDatabase } = await import('../../db/client.js');
const { insertReturning } = await import('../../db/returning.js');
const { shopifyConnections, stores, users, integrations } = await import('../../db/schema.js');
const { encryptToken } = await import('../../lib/crypto.js');
const { app } = await import('../../app.js');

export { closeDatabase, insertReturning, env };

export const FULL_SCOPE = 'read_products,read_content,read_themes,read_legal_policies,read_online_store_navigation,write_products,write_content';

const realFetch = globalThis.fetch;

export interface OutboundCall { method: string; url: URL; form?: URLSearchParams; token?: string }
export const outbound: OutboundCall[] = [];

export type StandIn = (call: OutboundCall) => Response | undefined;
let standIn: StandIn | null = null;

/** Installs a stand-in for Shopify; every request to a non-local host goes to it (or is refused). */
export function useShopifyStandIn(handler: StandIn | null): void {
  standIn = handler;
}

function install(): void {
  globalThis.fetch = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
    if (url.hostname === '127.0.0.1' || url.hostname === 'localhost') return realFetch(input, init);
    const headers = new Headers(init?.headers);
    const call: OutboundCall = {
      method: init?.method ?? 'GET',
      url,
      form: init?.body && headers.get('content-type')?.includes('form-urlencoded') ? new URLSearchParams(String(init.body)) : undefined,
      token: headers.get('X-Shopify-Access-Token') ?? undefined,
    };
    outbound.push(call);
    const reply = standIn?.(call);
    if (reply) return reply;
    throw new Error(`QA harness: outbound request to ${url.origin} refused`);
  }) as typeof fetch;
}

let server: Server;
export let base = '';

export async function startApp(): Promise<void> {
  install();
  server = await new Promise<Server>((resolve) => {
    const listening = app.listen(0, '127.0.0.1', () => resolve(listening));
  });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

export async function stopApp(): Promise<void> {
  globalThis.fetch = realFetch;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  closeDatabase();
}

/** A Shopify ID token the way App Bridge sends one, any claim overridable. */
export function idTokenFor(shop: string, overrides: Record<string, unknown> = {}, secret = env.shopifyApiSecret!, options: jwt.SignOptions = {}): string {
  const now = Math.floor(Date.now() / 1000);
  return jwt.sign(
    { iss: `https://${shop}/admin`, dest: `https://${shop}`, aud: env.shopifyApiKey, sub: '1', sid: 'sid-1', exp: now + 60, nbf: now - 5, iat: now - 5, jti: `j-${Math.random()}`, ...overrides },
    secret,
    { algorithm: 'HS256', ...options },
  );
}

/** base64url without padding, as a JWT segment. */
export const b64url = (value: unknown) => Buffer.from(typeof value === 'string' ? value : JSON.stringify(value)).toString('base64url');

let counter = 0;

export interface Tenant {
  shop: string;
  userId: number;
  storeId: number;
  connectionId: number;
  token: () => string;
}

/** An account, its store and a live Shopify connection — what a merchant who has opened the app has. */
export async function makeTenant(label = 'as', overrides: Partial<typeof shopifyConnections.$inferInsert> = {}): Promise<Tenant> {
  counter += 1;
  const shop = `${label}-${process.pid}-${counter}.myshopify.com`;
  const owner = await insertReturning(users, { fullName: `Owner ${counter}`, email: `owner-${label}-${process.pid}-${counter}@as.example`, jobTitle: 'QA' });
  const store = await insertReturning(stores, {
    ownerId: owner.id, workspaceName: `Workspace ${counter}`, name: `Store ${counter}`, url: `https://${shop}`, platform: 'Shopify',
    industry: 'Retail', country: 'US', timezone: 'UTC', currency: 'USD',
  });
  const connection = await insertReturning(shopifyConnections, {
    storeId: store.id, shopDomain: shop, accessTokenEncrypted: encryptToken(`shpat_plain_${counter}`),
    refreshTokenEncrypted: encryptToken(`shprt_plain_${counter}`),
    accessTokenExpiresAt: new Date(Date.now() + 3600_000), refreshTokenExpiresAt: new Date(Date.now() + 80 * 86400_000),
    shopGid: `gid://shopify/Shop/${100000 + counter}`,
    scope: FULL_SCOPE,
    ...overrides,
  });
  await db_insertIntegration(store.id, shop);
  return { shop, userId: owner.id, storeId: store.id, connectionId: connection.id, token: () => idTokenFor(shop) };
}

async function db_insertIntegration(storeId: number, shop: string): Promise<void> {
  const { db } = await import('../../db/client.js');
  await db.insert(integrations).values({ storeId, provider: 'shopify', status: 'connected', accountDetail: shop });
}

export interface CallOptions {
  method?: string;
  token?: string | null;
  body?: unknown;
  rawBody?: string;
  headers?: Record<string, string>;
}

export interface Reply { status: number; headers: Headers; text: string; json: any }

/** One request to the app. `token: null` sends no Authorization header at all. */
export async function call(path: string, options: CallOptions = {}): Promise<Reply> {
  const headers: Record<string, string> = { ...(options.headers ?? {}) };
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
  let body: string | undefined;
  if (options.rawBody !== undefined) body = options.rawBody;
  else if (options.body !== undefined) body = JSON.stringify(options.body);
  if (body !== undefined && !headers['Content-Type']) headers['Content-Type'] = 'application/json';
  const response = await fetch(`${base}${path}`, { method: options.method ?? 'GET', headers, body, redirect: 'manual' });
  const text = await response.text();
  let json: any = null;
  try { json = text ? JSON.parse(text) : null; } catch { json = null; }
  return { status: response.status, headers: response.headers, text, json };
}

/** Shopify's webhook signature: base64 HMAC-SHA256 of the exact body bytes with the app secret. */
export function webhookSignature(rawBody: string, secret = env.shopifyApiSecret!): string {
  return createHmac('sha256', secret).update(rawBody).digest('base64');
}

/** Posts a webhook the way Shopify does. */
export function sendWebhook(topicPath: string, shop: string | null, body: unknown, options: { hmac?: string | null; headers?: Record<string, string>; raw?: string } = {}): Promise<Reply> {
  const raw = options.raw ?? JSON.stringify(body);
  const headers: Record<string, string> = { ...(options.headers ?? {}) };
  if (shop !== null) headers['X-Shopify-Shop-Domain'] = shop;
  if (options.hmac !== null) headers['X-Shopify-Hmac-Sha256'] = options.hmac ?? webhookSignature(raw);
  return call(`/api/shopify/webhooks/${topicPath}`, { method: 'POST', rawBody: raw, headers });
}

/** The query Shopify appends to the callback, signed with the app secret (hex HMAC over sorted key=value). */
export function signedCallbackQuery(fields: Record<string, string>, secret = env.shopifyApiSecret!): URLSearchParams {
  const message = Object.keys(fields).sort().map((key) => `${key}=${fields[key]}`).join('&');
  const hmac = createHmac('sha256', secret).update(message).digest('hex');
  return new URLSearchParams({ ...fields, hmac });
}

/** Shopify's side of a successful OAuth code exchange + shop identity read, for `shop`. */
export function shopifyApproves(shop: string, tokens: { access: string; refresh: string }, gid = 'gid://shopify/Shop/777'): StandIn {
  return (call) => {
    const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
    if (call.url.hostname !== shop) return json({ error: 'wrong shop' }, 404);
    if (call.url.pathname === '/admin/oauth/access_token') {
      return json({ access_token: tokens.access, scope: FULL_SCOPE, expires_in: 3600, refresh_token: tokens.refresh, refresh_token_expires_in: 7_776_000 });
    }
    return json({
      data: {
        shop: {
          id: gid, name: 'AS Shop', contactEmail: 'hello@as-shop.example', myshopifyDomain: shop, currencyCode: 'USD', ianaTimezone: 'UTC',
          plan: { displayName: 'Basic' }, billingAddress: { country: 'United States' }, primaryDomain: { url: `https://${shop}`, host: shop },
        },
      },
    });
  };
}
