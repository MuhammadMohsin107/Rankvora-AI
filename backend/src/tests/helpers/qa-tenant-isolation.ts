/**
 * ─── Shared harness for the qa-tenant-isolation-* tests ──────────────
 *
 * Two (or more) synthetic merchants, each with an account, a store and a live Shopify connection,
 * against the REAL Express app (src/app.ts) over HTTP, on the in-memory SQLite database that
 * helpers/database.ts builds from the D1 migration. Every request proves itself the way the product
 * does: with a Shopify ID token signed with the (fake) test secret.
 *
 * HERMETIC. `fetch` to any host but this test server throws, so a route that unexpectedly reaches Shopify,
 * Google, PageSpeed or an AI provider fails (or is refused) instead of calling out. The attempts are
 * recorded in `outboundCalls`. Nothing here is a real credential, store or merchant.
 */
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { createHmac } from 'node:crypto';
import jwt from 'jsonwebtoken';

await import('./database.js');

const { env } = await import('../../config/env.js');
const { db, closeDatabase } = await import('../../db/client.js');
const { insertReturning } = await import('../../db/returning.js');
const schema = await import('../../db/schema.js');
const { encryptToken } = await import('../../lib/crypto.js');
const { app } = await import('../../app.js');
const { useAuditRunStarter } = await import('../../services/job.service.js');
const { useLinkScanStarter } = await import('../../services/link-scan.service.js');
const { eq, inArray } = await import('drizzle-orm');

export { db, closeDatabase, insertReturning, schema, env };

const realFetch = globalThis.fetch;
export const outboundCalls: string[] = [];

export function blockOutbound(): void {
  globalThis.fetch = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
    if (url.hostname === '127.0.0.1' || url.hostname === 'localhost') return realFetch(input, init);
    outboundCalls.push(`${init?.method ?? 'GET'} ${url.origin}${url.pathname}`);
    // A Shopify shop answers "forbidden" at once: the client treats that as final, where a thrown network error makes it
    // back off and retry (3.5 s per request), which would make the whole-app sweeps take minutes.
    if (url.hostname.endsWith('.myshopify.com')) return new Response('{}', { status: 403, headers: { 'Content-Type': 'application/json' } });
    throw new Error(`QA harness: outbound request to ${url.origin} refused`);
  }) as typeof fetch;
}

let server: Server;
export let base = '';

export async function startApp(): Promise<void> {
  blockOutbound();
  useAuditRunStarter(async () => undefined);
  useLinkScanStarter(async () => undefined);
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
  label: string;
  shop: string;
  userId: number;
  storeId: number;
  email: string;
  token: () => string;
}

/** A sentinel that is stored in the connection's credential columns, so a leak of either is detectable. */
export const SECRET_PLAINTEXT = 'shpat_QA_NOT_A_REAL_TOKEN_';

export async function makeTenant(label: string): Promise<Tenant & { ciphertext: string }> {
  counter += 1;
  const shop = `${label}-${process.pid}-${counter}.myshopify.com`;
  const email = `owner-${label}-${process.pid}-${counter}@qa.example`;
  const owner = await insertReturning(schema.users, { fullName: `Owner ${label} ${counter}`, email, jobTitle: 'QA' });
  const store = await insertReturning(schema.stores, {
    ownerId: owner.id, workspaceName: `Workspace ${label}`, name: `Store ${label}`, url: `https://${shop}`, platform: 'Shopify',
    industry: 'Retail', country: 'US', timezone: 'UTC', currency: 'USD',
  });
  const ciphertext = encryptToken(`${SECRET_PLAINTEXT}${label}`);
  await insertReturning(schema.shopifyConnections, {
    storeId: store.id, shopDomain: shop, accessTokenEncrypted: ciphertext,
    scope: 'read_products,read_content,read_themes,read_legal_policies,read_online_store_navigation,write_products,write_content',
  });
  return { label, shop, userId: owner.id, storeId: store.id, email, token: () => idTokenFor(shop), ciphertext };
}

export async function seedAuditWithFinding(storeId: number, title = 'Titles are too short') {
  const audit = await insertReturning(schema.audits, { storeId, overallScore: 71, source: 'engine', metadata: { overallAvailable: true } });
  await db.insert(schema.auditScores).values({ auditId: audit.id, pillar: 'seo', score: 71 });
  const finding = await insertReturning(schema.findings, {
    auditId: audit.id, pillar: 'seo', subPillar: 'title-tags', title, severity: 'high', affectedCount: 3,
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
  redirect?: 'follow' | 'manual' | 'error';
}

export interface Reply {
  status: number;
  headers: Headers;
  text: string;
  json: any;
}

export async function call(path: string, options: CallOptions = {}): Promise<Reply> {
  const headers: Record<string, string> = { ...(options.headers ?? {}) };
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
  let body: string | undefined;
  if (options.rawBody !== undefined) body = options.rawBody;
  else if (options.body !== undefined) body = JSON.stringify(options.body);
  if (body !== undefined && !headers['Content-Type']) headers['Content-Type'] = 'application/json';
  const response = await fetch(`${base}${path}`, { method: options.method ?? 'GET', headers, body, redirect: options.redirect ?? 'follow' });
  const text = await response.text();
  let json: any = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  return { status: response.status, headers: response.headers, text, json };
}

export function webhookSignature(rawBody: string, secret = env.shopifyApiSecret!): string {
  return createHmac('sha256', secret).update(rawBody).digest('base64');
}

/** Posts a Shopify webhook the way Shopify does: raw JSON body, HMAC over those bytes, shop in a header. */
export function postWebhook(topic: string, shopHeader: string | null, payload: unknown, options: { signature?: string | null; rawBody?: string } = {}): Promise<Reply> {
  const rawBody = options.rawBody ?? JSON.stringify(payload);
  const headers: Record<string, string> = {};
  if (shopHeader !== null) headers['X-Shopify-Shop-Domain'] = shopHeader;
  if (options.signature !== null) headers['X-Shopify-Hmac-Sha256'] = options.signature ?? webhookSignature(rawBody);
  return call(`/api/shopify/webhooks/${topic}`, { method: 'POST', rawBody, headers });
}

// ─── The route table, read from the routers themselves ───────────────

export interface RouteInfo {
  method: string;
  path: string;
  chain: string[];
  authenticated: boolean;
}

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
      for (const method of Object.keys(layer.route.methods)) out.push({ method: method.toUpperCase(), path, chain, authenticated: chain.includes('authenticate') });
    } else if (layer.handle?.stack) {
      walk(layer.handle.stack, prefix, middleware, out);
    } else {
      middleware.push(layer.name || '<anonymous>');
    }
  }
}

/** Every route the app serves. Throws when app.ts mounts a router this table does not know, so a new router cannot slip past. */
export async function listRoutes(): Promise<RouteInfo[]> {
  const mounted = ((app as unknown as { router: { stack: AnyLayer[] } }).router.stack).filter((layer) => layer.handle?.stack);
  if (mounted.length !== MOUNTS.length) throw new Error(`app.ts mounts ${mounted.length} routers but MOUNTS lists ${MOUNTS.length}: update helpers/qa-tenant-isolation.ts`);
  const out: RouteInfo[] = [];
  for (const [index, [prefix, file, exportName]] of MOUNTS.entries()) {
    const module = (await import(`../../routes/${file}.js`)) as Record<string, { stack: AnyLayer[] }>;
    if (mounted[index]!.handle !== module[exportName]) throw new Error(`mount #${index} (${prefix}) is not ${exportName}: MOUNTS is out of date`);
    walk(module[exportName]!.stack, prefix, [], out);
  }
  return out;
}

// ─── What one store holds, as plain data ─────────────────────────────

/**
 * Every row of every tenant-owned table that belongs to this store (or this account), as JSON. Taken before and after
 * another tenant has had a go, equal snapshots are the proof that nothing of this tenant's changed.
 */
export async function snapshot(storeId: number, userId: number): Promise<Record<string, unknown[]>> {
  const t = schema;
  const audits = await db.select().from(t.audits).where(eq(t.audits.storeId, storeId));
  const auditIds = audits.map((row) => row.id);
  const scans = await db.select().from(t.linkScans).where(eq(t.linkScans.storeId, storeId));
  const scanIds = scans.map((row) => row.id);
  const byStore = (table: any) => db.select().from(table).where(eq(table.storeId, storeId));
  return JSON.parse(JSON.stringify({
    users: await db.select().from(t.users).where(eq(t.users.id, userId)),
    stores: await db.select().from(t.stores).where(eq(t.stores.id, storeId)),
    shopifyConnections: await byStore(t.shopifyConnections),
    googleConnections: await byStore(t.googleConnections),
    audits,
    auditScores: auditIds.length ? await db.select().from(t.auditScores).where(inArray(t.auditScores.auditId, auditIds)) : [],
    findings: auditIds.length ? await db.select().from(t.findings).where(inArray(t.findings.auditId, auditIds)) : [],
    jobs: await byStore(t.jobs),
    notifications: await byStore(t.notifications),
    integrations: await byStore(t.integrations),
    linkScans: scans,
    linkScanUrls: scanIds.length ? await db.select().from(t.linkScanUrls).where(inArray(t.linkScanUrls.scanId, scanIds)) : [],
    pageSettings: await byStore(t.pageSettings),
    schemaTemplates: await byStore(t.schemaTemplates),
    aiFixProposals: await byStore(t.aiFixProposals),
    onboardingState: await byStore(t.onboardingState),
    aiDiscoverySettings: await byStore(t.aiDiscoverySettings),
    promptQueries: await byStore(t.promptQueries),
    promptChecks: await byStore(t.promptChecks),
    pagespeedReports: await byStore(t.pagespeedReports),
  }));
}
