/**
 * ─── Shared harness for the qa-inventory-core-* tests ────────────────
 *
 * Runs the REAL app (src/app.ts: every middleware, router, controller and service) over HTTP against the
 * in-memory SQLite database that helpers/database.ts builds from the D1 migration. Every request proves
 * itself the way the product does — with a Shopify ID token signed with the (fake) test secret — so what
 * these tests exercise is the same path a merchant's browser takes.
 *
 * HERMETIC. Anything that is not the test server itself is refused: `fetch` to any other host throws, so a
 * route that unexpectedly reaches Shopify, Google, PageSpeed or an AI provider fails the test instead of
 * calling out. Nothing here is a real credential.
 */
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { createHmac } from 'node:crypto';
import jwt from 'jsonwebtoken';

await import('./database.js');

const { env } = await import('../../config/env.js');
const { closeDatabase } = await import('../../db/client.js');
const { insertReturning } = await import('../../db/returning.js');
const { audits, findings, shopifyConnections, stores, users } = await import('../../db/schema.js');
const { encryptToken } = await import('../../lib/crypto.js');
const { app } = await import('../../app.js');
const { useAuditRunStarter } = await import('../../services/job.service.js');
const { useLinkScanStarter } = await import('../../services/link-scan.service.js');

export { closeDatabase, insertReturning };

const realFetch = globalThis.fetch;

/** Hosts the tests may reach: only this machine. Everything else is a bug in the test or in the route. */
export const outboundCalls: string[] = [];

export function blockOutbound(): void {
  globalThis.fetch = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
    if (url.hostname === '127.0.0.1' || url.hostname === 'localhost') return realFetch(input, init);
    outboundCalls.push(`${init?.method ?? 'GET'} ${url.origin}${url.pathname}`);
    throw new Error(`QA harness: outbound request to ${url.origin} refused`);
  }) as typeof fetch;
}

export function restoreFetch(): void {
  globalThis.fetch = realFetch;
}

let server: Server;
export let base = '';

export async function startApp(): Promise<void> {
  blockOutbound();
  // Starting an audit or a link scan over HTTP creates the job and leaves the running to nobody: the real
  // runners read a store, which these tests never do. (Same approach as link-scan.test.ts.)
  useAuditRunStarter(async () => undefined);
  useLinkScanStarter(async () => undefined);
  server = await new Promise<Server>((resolve) => {
    const listening = app.listen(0, '127.0.0.1', () => resolve(listening));
  });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

export async function stopApp(): Promise<void> {
  restoreFetch();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  closeDatabase();
}

/** A Shopify ID token the way App Bridge sends one. */
export function idTokenFor(shop: string, overrides: Record<string, unknown> = {}, secret = env.shopifyApiSecret!): string {
  const now = Math.floor(Date.now() / 1000);
  return jwt.sign(
    { iss: `https://${shop}/admin`, dest: `https://${shop}`, aud: env.shopifyApiKey, sub: '1', exp: now + 60, nbf: now - 5, iat: now - 5, jti: `j-${Math.random()}`, ...overrides },
    secret,
    { algorithm: 'HS256' },
  );
}

let counter = 0;

export interface Tenant {
  shop: string;
  userId: number;
  storeId: number;
  token: () => string;
}

/** An account, its store and a live Shopify connection — what a merchant who has opened the app has. */
export async function makeTenant(label = 'qa'): Promise<Tenant> {
  counter += 1;
  const shop = `${label}-${process.pid}-${counter}.myshopify.com`;
  const owner = await insertReturning(users, { fullName: `Owner ${counter}`, email: `owner-${label}-${process.pid}-${counter}@qa.example`, jobTitle: 'QA' });
  const store = await insertReturning(stores, {
    ownerId: owner.id, workspaceName: `Workspace ${counter}`, name: `Store ${counter}`, url: `https://${shop}`, platform: 'Shopify',
    industry: 'Retail', country: 'US', timezone: 'UTC', currency: 'USD',
  });
  await insertReturning(shopifyConnections, {
    storeId: store.id, shopDomain: shop, accessTokenEncrypted: encryptToken('qa-not-a-real-token'),
    scope: 'read_products,read_content,read_themes,read_legal_policies,read_online_store_navigation,write_products,write_content',
  });
  return { shop, userId: owner.id, storeId: store.id, token: () => idTokenFor(shop) };
}

/** An audit with one finding, so wrong-store reads and writes have something real to be refused. */
export async function seedAuditWithFinding(storeId: number): Promise<{ auditId: number; findingId: number }> {
  const audit = await insertReturning(audits, { storeId, overallScore: 71, source: 'engine', metadata: { overallAvailable: true } });
  const finding = await insertReturning(findings, {
    auditId: audit.id, pillar: 'seo', subPillar: 'titles', title: 'Titles are too short', severity: 'high', affectedCount: 3,
    affectedLabel: 'products', why: 'because', recommendation: 'lengthen them',
  });
  return { auditId: audit.id, findingId: finding.id };
}

export interface CallOptions {
  method?: string;
  token?: string | null;
  body?: unknown;
  rawBody?: string;
  headers?: Record<string, string>;
}

export interface Reply {
  status: number;
  headers: Headers;
  text: string;
  json: any;
}

/** One request to the app. `token: null` sends no Authorization header at all. */
export async function call(path: string, options: CallOptions = {}): Promise<Reply> {
  const headers: Record<string, string> = { ...(options.headers ?? {}) };
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
  let body: string | undefined;
  if (options.rawBody !== undefined) body = options.rawBody;
  else if (options.body !== undefined) body = JSON.stringify(options.body);
  if (body !== undefined && !headers['Content-Type']) headers['Content-Type'] = 'application/json';
  const response = await fetch(`${base}${path}`, { method: options.method ?? 'GET', headers, body });
  const text = await response.text();
  let json: any = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  return { status: response.status, headers: response.headers, text, json };
}

/** Shopify's webhook signature: base64 HMAC-SHA256 of the exact body bytes with the app secret. */
export function webhookSignature(rawBody: string, secret = env.shopifyApiSecret!): string {
  return createHmac('sha256', secret).update(rawBody).digest('base64');
}

// ─── The route table, read from the routers themselves ───────────────

export interface RouteInfo {
  method: string;
  /** The full path as mounted, `:params` still in place. */
  path: string;
  /** Names of every middleware/handler that runs, in order — `authenticate` among them or not. */
  chain: string[];
  authenticated: boolean;
}

/** Mount points exactly as src/app.ts declares them, in the same order. */
const MOUNTS: Array<[string, string, string]> = [
  ['/api', 'health', 'healthRouter'],
  ['/api/auth', 'auth', 'authRouter'],
  ['/api/shopify', 'shopify', 'shopifyRouter'],
  ['/api/link-scans', 'link-scans', 'linkScansRouter'],
  ['/api/google', 'google', 'googleRouter'],
  ['/api/billing', 'billing', 'billingRouter'],
  ['/api/pagespeed', 'pagespeed', 'pagespeedRouter'],
  ['/api/users', 'users', 'usersRouter'],
  ['/api/stores', 'stores', 'storesRouter'],
  ['/api/onboarding', 'onboarding', 'onboardingRouter'],
  ['/api/integrations', 'integrations', 'integrationsRouter'],
  ['/api/audits', 'audits', 'auditsRouter'],
  ['/api/jobs', 'jobs', 'jobsRouter'],
  ['/api/findings', 'findings', 'findingsRouter'],
  ['/api/ai-fixes', 'ai-fixes', 'aiFixesRouter'],
  ['/api/product-images', 'product-images', 'productImagesRouter'],
  ['/api/notifications', 'notifications', 'notificationsRouter'],
  ['/api/page-settings', 'page-settings', 'pageSettingsRouter'],
  ['/api/schema', 'schema', 'schemaRouter'],
  ['/api/ai-discovery', 'ai-discovery', 'aiDiscoveryRouter'],
  ['/api/publishing', 'publishing', 'publishingRouter'],
  ['/api/content-studio', 'content-studio', 'contentStudioRouter'],
  ['/api/research', 'research', 'researchRouter'],
  ['/api/speed-help', 'speed-help', 'speedHelpRouter'],
  ['/api/dashboard', 'dashboard', 'dashboardRouter'],
  ['/api/reports', 'reports', 'reportsRouter'],
  ['/api/client-errors', 'client-errors', 'clientErrorsRouter'],
  ['/api/csp-report', 'csp-report', 'cspReportRouter'],
];

type AnyLayer = { name?: string; handle?: { stack?: AnyLayer[] }; route?: { path: string; methods: Record<string, boolean>; stack: Array<{ name?: string }> } };

function walk(stack: AnyLayer[], prefix: string, inherited: string[], out: RouteInfo[]): void {
  const middleware = [...inherited];
  for (const layer of stack) {
    if (layer.route) {
      const chain = [...middleware, ...layer.route.stack.map((entry) => entry.name || '<anonymous>')];
      const path = `${prefix}${layer.route.path}`.replace(/\/$/, '') || '/';
      for (const method of Object.keys(layer.route.methods)) {
        out.push({ method: method.toUpperCase(), path, chain, authenticated: chain.includes('authenticate') });
      }
    } else if (layer.handle?.stack) {
      walk(layer.handle.stack, prefix, middleware, out);
    } else {
      middleware.push(layer.name || '<anonymous>');
    }
  }
}

/** Every route the app serves. Throws if app.ts mounts a router this table does not know, so a new router cannot slip past the inventory. */
export async function listRoutes(): Promise<RouteInfo[]> {
  const mounted = ((app as unknown as { router: { stack: AnyLayer[] } }).router.stack).filter((layer) => layer.handle?.stack);
  if (mounted.length !== MOUNTS.length) {
    throw new Error(`app.ts mounts ${mounted.length} routers but the QA inventory lists ${MOUNTS.length}: update MOUNTS in helpers/qa-inventory-core.ts`);
  }
  const out: RouteInfo[] = [];
  for (const [index, [prefix, file, exportName]] of MOUNTS.entries()) {
    const module = (await import(`../../routes/${file}.js`)) as Record<string, { stack: AnyLayer[] }>;
    if (mounted[index]!.handle !== module[exportName]) throw new Error(`mount #${index} (${prefix}) is not ${exportName}: MOUNTS is out of date`);
    walk(module[exportName]!.stack, prefix, [], out);
  }
  return out;
}

/** `/api/x/:id/y` with sample values, so a route can be called without knowing what its params mean. */
export function sampleUrl(path: string, values: Record<string, string> = {}): string {
  return path.replace(/:([A-Za-z]+)/g, (_match, name: string) => values[name] ?? '1');
}
