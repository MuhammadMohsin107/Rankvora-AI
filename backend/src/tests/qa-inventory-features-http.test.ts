// ─── QA inventory: google, pagespeed, ai-fixes, product-images, page-settings, schema, ai-discovery
//     (incl. ai-visibility), publishing, content-studio, research, speed-help (npm test) ───────────
//
// What this file proves over real HTTP against the real app, on the in-memory database:
//   1. The list of routes in these routers is exactly the one below (a new route must be added here on purpose),
//      and every route except the Google OAuth callback sits behind `authenticate`.
//   2. Every route answers 401 without a sign-in, and no outbound request is made for an anonymous caller.
//   3. A storeId that belongs to somebody else is refused (404) by every store-scoped route, and again
//      nothing is requested from Shopify, Google or an AI vendor on behalf of that store.
//   4. Bad input is refused with 400 and a list of issues.
//   5. The Google OAuth callback, the one unauthenticated route, only ever redirects to the app.
//   6. The expensive routes really are rate limited, per account.
//
// Nothing leaves the machine: global fetch is replaced by a recorder that answers HTTP 400.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import type { Server } from 'node:http';
import jwt from 'jsonwebtoken';

await import('./helpers/database.js');
const { db } = await import('../db/client.js');
const { insertReturning } = await import('../db/returning.js');
const { googleConnections, promptQueries, shopifyConnections, stores, users } = await import('../db/schema.js');
const { and, eq } = await import('drizzle-orm');
const { env } = await import('../config/env.js');
const { encryptToken } = await import('../lib/crypto.js');
const { authenticate } = await import('../middleware/authenticate.js');
const { signGoogleState, signShopifyState } = await import('../lib/jwt.js');

// ─── No network, and a record of every attempt ───────────────────────

const realFetch = globalThis.fetch;
const outbound: string[] = [];
globalThis.fetch = (async (input: string | URL | Request) => {
  outbound.push(typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url);
  return new Response('{}', { status: 400, headers: { 'content-type': 'application/json' } });
}) as typeof fetch;
after(() => { globalThis.fetch = realFetch; });

// ─── Two merchants, each with a store connected to a (made-up) Shopify shop ──────────────────────

let counter = 0;
async function merchant() {
  counter += 1;
  const user = await insertReturning(users, { fullName: 'QA', email: `qa-inv-${process.pid}-${counter}@example.com` });
  const store = await insertReturning(stores, {
    ownerId: user.id, workspaceName: 'W', name: `QA Store ${counter}`, url: 'https://s.example', platform: 'Shopify',
    industry: 'x', country: 'PK', timezone: 'UTC', currency: 'PKR',
  });
  const domain = `qa-inv-${process.pid}-${counter}.myshopify.com`;
  await db.insert(shopifyConnections).values({
    storeId: store.id, shopDomain: domain, accessTokenEncrypted: encryptToken('token'), scope: 'write_products,write_content,read_content',
  });
  const now = Math.floor(Date.now() / 1000);
  const idToken = jwt.sign(
    { iss: `https://${domain}/admin`, dest: `https://${domain}`, aud: env.shopifyApiKey, sub: '1', exp: now + 600, nbf: now - 5, iat: now - 5, sid: 'qa', jti: `qa-${counter}` },
    env.shopifyApiSecret!,
    { algorithm: 'HS256' },
  );
  return { user, store, domain, headers: { Authorization: `Bearer ${idToken}`, 'Content-Type': 'application/json' } as Record<string, string> };
}

let server: Server;
let base = '';
let a: Awaited<ReturnType<typeof merchant>>;
let b: Awaited<ReturnType<typeof merchant>>;

before(async () => {
  a = await merchant();
  b = await merchant();
  const { app } = await import('../app.js');
  server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});
after(async () => { await new Promise((resolve) => server.close(resolve)); });

interface Reply { status: number; body: any; text: string; headers: Headers }
async function call(who: { headers: Record<string, string> } | null, method: string, url: string, body?: unknown, extra: Record<string, string> = {}): Promise<Reply> {
  const headers = { ...(who?.headers ?? { 'Content-Type': 'application/json' }), ...extra };
  const response = await realFetch(`${base}${url}`, {
    method, headers, redirect: 'manual',
    ...(body === undefined ? {} : { body: Buffer.isBuffer(body) ? new Uint8Array(body) : typeof body === 'string' ? body : JSON.stringify(body) }),
  });
  const text = await response.text();
  let parsed: any = null;
  try { parsed = JSON.parse(text); } catch { /* not JSON */ }
  return { status: response.status, body: parsed, text, headers: response.headers };
}

/** A PNG header with a size, enough for the file check. */
function png(width: number, height: number): Buffer {
  const u32 = (n: number) => [(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff];
  return Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...u32(13), 0x49, 0x48, 0x44, 0x52, ...u32(width), ...u32(height), 8, 2, 0, 0, 0, 0, 0, 0, 0]);
}

// ─── 1. The inventory ────────────────────────────────────────────────

/** Every route of these eleven routers, in registration order. A new route has to be added here, on purpose. */
const EXPECTED_ROUTES = [
  'GET /api/google/auth-url',
  'GET /api/google/callback',
  'POST /api/google/connect',
  'GET /api/google/status',
  'GET /api/google/sites',
  'POST /api/google/site',
  'GET /api/google/performance',
  'POST /api/google/disconnect',
  'GET /api/google/ga4/status',
  'GET /api/google/ga4/properties',
  'POST /api/google/ga4/property',
  'GET /api/google/ga4/performance',
  'GET /api/google/merchant/status',
  'GET /api/google/merchant/accounts',
  'POST /api/google/merchant/account',
  'DELETE /api/google/merchant/account',
  'GET /api/google/merchant/feed',
  'GET /api/google/business/status',
  'GET /api/google/business/locations',
  'POST /api/google/business/location',
  'DELETE /api/google/business/location',
  'GET /api/google/business/profile',
  'GET /api/billing/',
  'POST /api/billing/plan',
  'GET /api/pagespeed/status',
  'POST /api/pagespeed/run',
  'POST /api/pagespeed/run-page',
  'POST /api/ai-fixes/plan',
  'POST /api/ai-fixes/apply',
  'POST /api/ai-fixes/decisions',
  'GET /api/ai-fixes/history',
  'POST /api/ai-fixes/:id/revert',
  'POST /api/ai-fixes/:id/decision',
  'GET /api/product-images/capabilities',
  'GET /api/product-images/missing',
  'GET /api/product-images/products/:productId',
  'GET /api/product-images/products/:productId/media/:mediaId',
  'POST /api/product-images/products/:productId/upload',
  'POST /api/product-images/products/:productId/generate',
  'POST /api/product-images/products/:productId/apply-generated',
  'GET /api/page-settings/image-alt-text/template',
  'PUT /api/page-settings/image-alt-text/template',
  'GET /api/page-settings/:pillar/:subPillar',
  'PUT /api/page-settings/:pillar/:subPillar',
  'GET /api/page-settings/:slug',
  'PUT /api/page-settings/:slug',
  'GET /api/schema/catalog',
  'GET /api/schema/templates',
  'GET /api/schema/templates/:type/:context',
  'PUT /api/schema/templates/:type/:context',
  'POST /api/schema/templates/:type/:context/preview',
  'GET /api/ai-discovery/visibility',
  'PUT /api/ai-discovery/visibility/engines',
  'POST /api/ai-discovery/visibility/run',
  'GET /api/ai-discovery/sentiment',
  'POST /api/ai-discovery/sentiment',
  'GET /api/ai-discovery/fanout',
  'POST /api/ai-discovery/fanout',
  'GET /api/ai-discovery/competitors',
  'POST /api/ai-discovery/competitors',
  'PATCH /api/ai-discovery/competitors',
  'DELETE /api/ai-discovery/competitors',
  'POST /api/ai-discovery/competitors/compare',
  'GET /api/ai-discovery/settings',
  'POST /api/ai-discovery/indexnow-key',
  'DELETE /api/ai-discovery/indexnow-key',
  'GET /api/ai-discovery/prompt-queries',
  'POST /api/ai-discovery/prompt-queries',
  'POST /api/ai-discovery/prompt-queries/run',
  'PATCH /api/ai-discovery/prompt-queries/:id',
  'DELETE /api/ai-discovery/prompt-queries/:id',
  'GET /api/ai-discovery/prompt-history',
  'GET /api/ai-discovery/referrals',
  'GET /api/ai-discovery/index-coverage',
  'GET /api/ai-discovery/index-coverage/export',
  'POST /api/ai-discovery/index-coverage/start',
  'POST /api/ai-discovery/index-coverage/batch',
  'POST /api/ai-discovery/index-coverage/recheck',
  'GET /api/ai-discovery/product-readiness',
  'GET /api/ai-discovery/product-fields',
  'GET /api/ai-discovery/bots',
  'POST /api/ai-discovery/bot-test',
  'GET /api/publishing/indexnow',
  'POST /api/publishing/indexnow/verify',
  'GET /api/publishing/indexnow/sitemap',
  'POST /api/publishing/indexnow/submit',
  'PUT /api/publishing/indexnow/settings',
  'GET /api/publishing/agent-files/status',
  'GET /api/publishing/agent-files',
  'GET /api/publishing/schema',
  'POST /api/publishing/schema/publish',
  'POST /api/publishing/schema/check',
  'GET /api/content-studio/capabilities',
  'GET /api/content-studio/drafts',
  'POST /api/content-studio/drafts',
  'GET /api/content-studio/drafts/:id',
  'PUT /api/content-studio/drafts/:id',
  'DELETE /api/content-studio/drafts/:id',
  'POST /api/content-studio/drafts/:id/review',
  'POST /api/content-studio/drafts/:id/publish',
  'POST /api/content-studio/drafts/:id/check',
  'POST /api/content-studio/drafts/:id/release',
  'POST /api/content-studio/ai-draft',
  'POST /api/content-studio/preview',
  'GET /api/content-studio/blogs',
  'GET /api/content-studio/resources',
  'GET /api/content-studio/resources/:type/:resourceId',
  'GET /api/research/keywords/queries',
  'GET /api/research/keywords/tracked',
  'POST /api/research/keywords/tracked',
  'DELETE /api/research/keywords/tracked',
  'POST /api/research/keywords/ideas',
  'GET /api/speed-help/images',
  'GET /api/speed-help/images/:mediaId/file',
  'GET /api/speed-help/theme',
];

interface Found { key: string; method: string; path: string; authenticated: boolean }

/** Walks Express's own router, so the list is what is really mounted, not what a comment says. */
async function discoverRoutes(): Promise<Found[]> {
  const { app } = await import('../app.js');
  const appSource = fs.readFileSync(path.resolve(import.meta.dirname, '../app.ts'), 'utf8');
  const prefixes = [...appSource.matchAll(/^app\.use\('(\/api[^']*)',\s*\w+\);/gm)].map((match) => match[1]!);
  const routers = ((app as any).router.stack as any[]).filter((layer) => layer.handle?.stack);
  assert.equal(routers.length, prefixes.length, 'every mounted router must be matched to its prefix');
  const found: Found[] = [];
  const walk = (layers: any[], prefix: string, inherited: boolean) => {
    let authenticated = inherited;
    for (const layer of layers) {
      if (layer.route) {
        const handlers = layer.route.stack.map((entry: any) => entry.handle);
        for (const method of Object.keys(layer.route.methods)) {
          found.push({
            key: `${method.toUpperCase()} ${prefix}${layer.route.path}`,
            method: method.toUpperCase(),
            path: `${prefix}${layer.route.path}`,
            authenticated: authenticated || handlers.includes(authenticate),
          });
        }
      } else if (layer.handle?.stack) walk(layer.handle.stack, prefix, authenticated);
      else if (layer.handle === authenticate) authenticated = true;
    }
  };
  routers.forEach((router, index) => walk(router.handle.stack, prefixes[index]!, false));
  return found.filter((route) => /^\/api\/(google|billing|pagespeed|ai-fixes|product-images|page-settings|schema|ai-discovery|publishing|content-studio|research|speed-help)\//.test(route.path));
}

/** A route's path with every parameter given a harmless value. */
const concrete = (route: string) => route
  .replace(':id', '1').replace(':type', 'Product').replace(':context', 'product').replace(':pillar', 'seo').replace(':subPillar', 'x')
  .replace(':slug', 'title-tags').replace(':productId', '1').replace(':mediaId', '1').replace(':resourceId', '1');

const PUBLIC_ROUTES = new Set(['GET /api/google/callback']);

describe('inventory', () => {
  it('lists exactly the routes of these routers (115), so a new route cannot appear unreviewed', async () => {
    const found = await discoverRoutes();
    assert.deepEqual(found.map((route) => route.key), EXPECTED_ROUTES);
    assert.equal(found.length, 115);
  });

  it('puts every route behind authenticate except the Google OAuth callback', async () => {
    const open = (await discoverRoutes()).filter((route) => !route.authenticated).map((route) => route.key);
    assert.deepEqual(open, [...PUBLIC_ROUTES]);
  });

  it('mounts ai-visibility inside ai-discovery, so its routes are authenticated and there is no /api/ai-visibility', async () => {
    const found = await discoverRoutes();
    const visibility = found.filter((route) => /\/api\/ai-discovery\/(visibility|sentiment|fanout|competitors)/.test(route.path));
    assert.equal(visibility.length, 12);
    assert.ok(visibility.every((route) => route.authenticated));
    assert.equal((await call(a, 'GET', '/api/ai-visibility/visibility')).status, 404);
  });
});

// ─── 2. No sign-in, no answer ────────────────────────────────────────

describe('authentication', () => {
  it('answers 401 to every protected route without a token, and requests nothing from anyone', async () => {
    const before = outbound.length;
    const failures: string[] = [];
    for (const route of await discoverRoutes()) {
      if (PUBLIC_ROUTES.has(route.key)) continue;
      const reply = await call(null, route.method, concrete(route.path), route.method === 'GET' || route.method === 'DELETE' ? undefined : {});
      if (reply.status !== 401) failures.push(`${route.key} -> ${reply.status}`);
    }
    assert.deepEqual(failures, []);
    assert.equal(outbound.length, before, 'an anonymous request caused an outbound call');
  });

  it('refuses a bearer token that is not a Shopify ID token for this app, and one for a shop that never opened the app', async () => {
    const now = Math.floor(Date.now() / 1000);
    const claims = (domain: string) => ({ iss: `https://${domain}/admin`, dest: `https://${domain}`, aud: env.shopifyApiKey, sub: '1', exp: now + 60, nbf: now - 5, iat: now - 5, sid: 'qa', jti: 'x' });
    const attempts: Array<[string, string]> = [
      ['not a jwt', 'garbage'],
      ['signed with the wrong secret', jwt.sign(claims(a.domain), 'not-the-shopify-secret-at-all-0000000000', { algorithm: 'HS256' })],
      ['wrong audience', jwt.sign({ ...claims(a.domain), aud: 'someone-elses-app' }, env.shopifyApiSecret!, { algorithm: 'HS256' })],
      ['expired', jwt.sign({ ...claims(a.domain), exp: now - 600, nbf: now - 700, iat: now - 700 }, env.shopifyApiSecret!, { algorithm: 'HS256' })],
      ['iss and dest name different shops', jwt.sign({ ...claims(a.domain), iss: `https://${b.domain}/admin` }, env.shopifyApiSecret!, { algorithm: 'HS256' })],
      ['a shop that is not on myshopify.com', jwt.sign({ ...claims('evil.example.com') }, env.shopifyApiSecret!, { algorithm: 'HS256' })],
      ['alg none', `${Buffer.from('{"alg":"none","typ":"JWT"}').toString('base64url')}.${Buffer.from(JSON.stringify(claims(a.domain))).toString('base64url')}.`],
    ];
    for (const [label, token] of attempts) {
      const reply = await call(null, 'GET', '/api/pagespeed/status', undefined, { Authorization: `Bearer ${token}` });
      assert.equal(reply.status, 401, label);
    }
    const stranger = jwt.sign(claims(`never-opened-${process.pid}.myshopify.com`), env.shopifyApiSecret!, { algorithm: 'HS256' });
    const reply = await call(null, 'GET', '/api/pagespeed/status', undefined, { Authorization: `Bearer ${stranger}` });
    assert.equal(reply.status, 401);
    assert.equal(reply.body.code, 'SHOPIFY_NOT_INSTALLED');
  });
});

// ─── 3. Somebody else's store ────────────────────────────────────────

/** [method, path, body, headers] with valid input, so a refusal can only be about the store. */
const STORE_ROUTES: Array<[string, string, unknown?, Record<string, string>?]> = [
  ['GET', '/api/google/auth-url'],
  ['GET', '/api/google/status'],
  ['GET', '/api/google/sites'],
  ['POST', '/api/google/connect', { grant: 'x'.repeat(43) }],
  ['POST', '/api/google/site', { siteUrl: 'sc-domain:x.example' }],
  ['GET', '/api/google/performance'],
  ['POST', '/api/google/disconnect'],
  ['GET', '/api/google/ga4/status'],
  ['GET', '/api/google/ga4/properties'],
  ['POST', '/api/google/ga4/property', { propertyId: '123456' }],
  ['GET', '/api/google/ga4/performance'],
  ['GET', '/api/google/merchant/status'],
  ['GET', '/api/google/merchant/accounts'],
  ['POST', '/api/google/merchant/account', { accountId: '123456' }],
  ['DELETE', '/api/google/merchant/account'],
  ['GET', '/api/google/merchant/feed'],
  ['GET', '/api/google/business/status'],
  ['GET', '/api/google/business/locations'],
  ['POST', '/api/google/business/location', { accountId: '123456', locationId: '654321' }],
  ['DELETE', '/api/google/business/location'],
  ['GET', '/api/google/business/profile'],
  ['GET', '/api/billing/'],
  ['POST', '/api/billing/plan', { planId: 'free', interval: 'monthly' }],
  ['GET', '/api/pagespeed/status'],
  ['POST', '/api/pagespeed/run'],
  ['POST', '/api/pagespeed/run-page', { page: 'product', address: '/products/x' }],
  ['POST', '/api/ai-fixes/plan', { findingIds: [1] }],
  ['POST', '/api/ai-fixes/apply', { fixes: [{ proposalId: 1 }] }],
  ['POST', '/api/ai-fixes/decisions', { approve: [1] }],
  ['GET', '/api/ai-fixes/history'],
  ['POST', '/api/ai-fixes/1/revert'],
  ['POST', '/api/ai-fixes/1/decision', { decision: 'approve' }],
  ['GET', '/api/product-images/capabilities'],
  ['GET', '/api/product-images/missing'],
  ['GET', '/api/product-images/products/1'],
  ['GET', '/api/product-images/products/1/media/2'],
  ['POST', '/api/product-images/products/1/upload', png(100, 100), { 'Content-Type': 'image/png' }],
  ['POST', '/api/product-images/products/1/generate', {}],
  ['POST', '/api/product-images/products/1/apply-generated', { token: 'x'.repeat(20) }],
  ['GET', '/api/page-settings/title-tags'],
  ['PUT', '/api/page-settings/title-tags', { values: { a: 1 } }],
  ['GET', '/api/page-settings/ai-discovery/feed'],
  ['PUT', '/api/page-settings/ai-discovery/feed', { values: {} }],
  ['GET', '/api/page-settings/image-alt-text/template'],
  ['GET', '/api/schema/templates'],
  ['GET', '/api/schema/templates/Product/product'],
  ['PUT', '/api/schema/templates/Product/product', { enabled: false, properties: {} }],
  ['POST', '/api/schema/templates/Product/product/preview'],
  ['GET', '/api/ai-discovery/visibility'],
  ['PUT', '/api/ai-discovery/visibility/engines', { engines: ['chatgpt'] }],
  ['POST', '/api/ai-discovery/visibility/run', { pairs: [{ queryId: 1, engine: 'chatgpt' }] }],
  ['GET', '/api/ai-discovery/sentiment'],
  ['POST', '/api/ai-discovery/sentiment'],
  ['GET', '/api/ai-discovery/fanout'],
  ['POST', '/api/ai-discovery/fanout', { question: 'best mugs?', engine: 'chatgpt' }],
  ['GET', '/api/ai-discovery/competitors'],
  ['POST', '/api/ai-discovery/competitors', { domain: 'rival.example' }],
  ['PATCH', '/api/ai-discovery/competitors', { current: 'rival.example', domain: 'other.example' }],
  ['DELETE', '/api/ai-discovery/competitors?domain=rival.example'],
  ['POST', '/api/ai-discovery/competitors/compare', { domain: 'rival.example' }],
  ['GET', '/api/ai-discovery/settings'],
  ['POST', '/api/ai-discovery/indexnow-key', {}],
  ['DELETE', '/api/ai-discovery/indexnow-key'],
  ['GET', '/api/ai-discovery/prompt-queries'],
  ['POST', '/api/ai-discovery/prompt-queries', { query: 'best mugs in town' }],
  ['POST', '/api/ai-discovery/prompt-queries/run'],
  ['PATCH', '/api/ai-discovery/prompt-queries/1', { active: false }],
  ['DELETE', '/api/ai-discovery/prompt-queries/1'],
  ['GET', '/api/ai-discovery/prompt-history'],
  ['GET', '/api/ai-discovery/referrals'],
  ['GET', '/api/ai-discovery/index-coverage'],
  ['GET', '/api/ai-discovery/index-coverage/export'],
  ['POST', '/api/ai-discovery/index-coverage/start'],
  ['POST', '/api/ai-discovery/index-coverage/batch'],
  ['POST', '/api/ai-discovery/index-coverage/recheck', { scope: 'not-indexed' }],
  ['GET', '/api/ai-discovery/product-readiness'],
  ['GET', '/api/ai-discovery/product-fields'],
  ['POST', '/api/ai-discovery/bot-test', { bot: 'GPTBot', path: '/' }],
  ['GET', '/api/publishing/indexnow'],
  ['POST', '/api/publishing/indexnow/verify'],
  ['GET', '/api/publishing/indexnow/sitemap'],
  ['POST', '/api/publishing/indexnow/submit', { mode: 'all' }],
  ['PUT', '/api/publishing/indexnow/settings', { autoSubmit: true }],
  ['GET', '/api/publishing/agent-files/status'],
  ['GET', '/api/publishing/agent-files'],
  ['GET', '/api/publishing/schema'],
  ['POST', '/api/publishing/schema/publish', {}],
  ['POST', '/api/publishing/schema/check', {}],
  ['GET', '/api/content-studio/capabilities'],
  ['GET', '/api/content-studio/drafts'],
  ['POST', '/api/content-studio/drafts', { type: 'page', title: 'x' }],
  ['GET', '/api/content-studio/drafts/0123456789abcdef'],
  ['PUT', '/api/content-studio/drafts/0123456789abcdef', { version: 'v', title: 'x' }],
  ['DELETE', '/api/content-studio/drafts/0123456789abcdef'],
  ['POST', '/api/content-studio/drafts/0123456789abcdef/review'],
  ['POST', '/api/content-studio/drafts/0123456789abcdef/publish', { version: 'v' }],
  ['POST', '/api/content-studio/drafts/0123456789abcdef/check'],
  ['POST', '/api/content-studio/drafts/0123456789abcdef/release'],
  ['POST', '/api/content-studio/ai-draft', { type: 'page' }],
  ['POST', '/api/content-studio/preview', { body: 'x' }],
  ['GET', '/api/content-studio/blogs'],
  ['GET', '/api/content-studio/resources?type=product'],
  ['GET', '/api/content-studio/resources/product/1'],
  ['GET', '/api/research/keywords/queries'],
  ['GET', '/api/research/keywords/tracked'],
  ['POST', '/api/research/keywords/tracked', { keywords: ['mug'] }],
  ['DELETE', '/api/research/keywords/tracked?keyword=mug'],
  ['POST', '/api/research/keywords/ideas', { topic: 'mugs' }],
  ['GET', '/api/speed-help/images'],
  ['GET', '/api/speed-help/images/1/file'],
  ['GET', '/api/speed-help/theme'],
];

/** Routes that do not look at a store at all, so a storeId cannot matter. */
const STORELESS = new Set(['GET /api/schema/catalog', 'GET /api/ai-discovery/bots']);

/**
 * Two routes do not answer a wrong storeId with 404, and are checked on their own below: the preview renders text the
 * caller sent and reads no store, and the bulk decision reports a store it cannot resolve as a failure per proposal.
 */
const NOT_A_STORE_ANSWER = new Set(['POST /api/content-studio/preview', 'POST /api/ai-fixes/decisions']);

describe('another merchant’s storeId', () => {
  it('is answered 200 by the two routes that do not resolve a store the way the others do, with nothing decided or read', async () => {
    const before = outbound.length;
    const decisions = await call(a, 'POST', `/api/ai-fixes/decisions?storeId=${b.store.id}`, { approve: [1], reject: [2] });
    assert.equal(decisions.status, 200);
    assert.deepEqual([decisions.body.data.approved, decisions.body.data.rejected], [[], []]);
    assert.deepEqual(decisions.body.data.failed.map((entry: { proposalId: number }) => entry.proposalId).sort(), [1, 2]);
    const preview = await call(a, 'POST', `/api/content-studio/preview?storeId=${b.store.id}`, { body: 'x' });
    assert.equal(preview.status, 200);
    assert.equal(outbound.length, before);
  });

  it('is refused by every store-scoped route, and nothing is requested on that store’s behalf', async () => {
    const before = outbound.length;
    const failures: string[] = [];
    for (const [method, url, body, extra] of STORE_ROUTES) {
      if (NOT_A_STORE_ANSWER.has(`${method} ${url.split('?')[0]}`)) continue;
      const withStore = `${url}${url.includes('?') ? '&' : '?'}storeId=${b.store.id}`;
      const reply = await call(a, method, withStore, body, extra ?? {});
      const code = reply.body?.code;
      if (reply.status !== 404 || !['STORE_NOT_FOUND', 'FINDING_NOT_FOUND'].includes(code)) failures.push(`${method} ${url} -> ${reply.status} ${code ?? reply.text.slice(0, 80)}`);
    }
    assert.deepEqual(failures, []);
    assert.equal(outbound.length, before, 'a request for another merchant’s store reached Shopify, Google or an AI vendor');
  });

  it('has a case above for every store-scoped route in the inventory', async () => {
    const patterns = (await discoverRoutes())
      .filter((route) => !PUBLIC_ROUTES.has(route.key) && !STORELESS.has(route.key))
      .map((route) => ({ key: route.key, method: route.method, regex: new RegExp(`^${route.path.replace(/:[A-Za-z]+/g, '[^/]+')}$`) }));
    const unmatched = patterns.filter((pattern) => !STORE_ROUTES.some(([method, url]) => method === pattern.method && pattern.regex.test(url.split('?')[0]!)));
    // The typed alt-text PUT takes a long document; its store check is the same getCurrentStoreId call as its GET.
    assert.deepEqual(unmatched.map((entry) => entry.key), ['PUT /api/page-settings/image-alt-text/template']);
  });

  it('does not let a merchant read or change another merchant’s settings, schema templates or prompt questions', async () => {
    const put = await call(a, 'PUT', '/api/page-settings/title-tags', { values: { suffix: ' | A' } });
    assert.equal(put.status, 200);
    assert.deepEqual((await call(b, 'GET', '/api/page-settings/title-tags')).body.data.values, {});
    assert.deepEqual((await call(a, 'GET', '/api/page-settings/title-tags')).body.data.values, { suffix: ' | A' });

    const template = { enabled: true, properties: { name: { kind: 'static', value: 'A only' } } };
    assert.equal((await call(a, 'PUT', '/api/schema/templates/Product/product', template)).status, 200);
    assert.deepEqual((await call(b, 'GET', '/api/schema/templates')).body.data, []);

    const [theirs] = await db.insert(promptQueries).values({ storeId: b.store.id, query: 'their question about mugs', brandTerm: 'B', active: true }).returning();
    const patched = await call(a, 'PATCH', `/api/ai-discovery/prompt-queries/${theirs!.id}`, { active: false });
    await call(a, 'DELETE', `/api/ai-discovery/prompt-queries/${theirs!.id}`);
    const [kept] = await db.select().from(promptQueries).where(and(eq(promptQueries.id, theirs!.id), eq(promptQueries.storeId, b.store.id)));
    assert.ok(kept, 'the other merchant’s question was deleted');
    assert.equal(kept.active, true, 'the other merchant’s question was switched off');
    assert.ok(!patched.text.includes('their question about mugs'), 'the answer listed the other store’s questions');
  });
});

// ─── 4. Bad input ────────────────────────────────────────────────────

const BAD_INPUT: Array<[string, string, unknown?, Record<string, string>?]> = [
  ['GET', '/api/google/status?storeId=abc'],
  ['GET', '/api/google/status?extra=1'],
  ['GET', '/api/google/auth-url?returnTo=https://evil.example/'],
  ['GET', '/api/google/performance?days=481'],
  ['GET', '/api/google/ga4/performance?days=0'],
  ['POST', '/api/google/connect', {}],
  ['POST', '/api/google/connect', { grant: 'short' }],
  ['POST', '/api/google/connect', { grant: 'x'.repeat(43), extra: 1 }],
  ['POST', '/api/google/site', {}],
  ['POST', '/api/google/site', { siteUrl: 'x', extra: 1 }],
  ['POST', '/api/google/site', { siteUrl: 'x'.repeat(513) }],
  ['POST', '/api/google/ga4/property', { propertyId: 'G-ABC123XYZ' }],
  ['POST', '/api/pagespeed/run?storeId=-1'],
  ['POST', '/api/pagespeed/run-page', { page: 'home', address: '/' }],
  ['POST', '/api/pagespeed/run-page', { page: 'product', address: '' }],
  ['POST', '/api/pagespeed/run-page', { page: 'product', address: 'x'.repeat(1001) }],
  ['POST', '/api/ai-fixes/plan', { findingIds: [] }],
  ['POST', '/api/ai-fixes/plan', { findingIds: Array.from({ length: 26 }, (_, index) => index + 1) }],
  ['POST', '/api/ai-fixes/apply', { fixes: [] }],
  ['POST', '/api/ai-fixes/apply', { fixes: [{ proposalId: 1, findingId: 2, resourceRef: 'product:1', value: 'x' }] }],
  ['POST', '/api/ai-fixes/apply', { fixes: [{ findingId: 2, resourceRef: 'product:1' }] }],
  ['POST', '/api/ai-fixes/decisions', {}],
  ['POST', '/api/ai-fixes/abc/revert'],
  ['POST', '/api/ai-fixes/1/decision', { decision: 'maybe' }],
  ['GET', '/api/ai-fixes/history?limit=51'],
  ['GET', '/api/product-images/products/abc'],
  ['GET', `/api/product-images/missing?search=${'x'.repeat(121)}`],
  ['POST', `/api/product-images/products/1/upload?alt=${'x'.repeat(513)}`, png(10, 10), { 'Content-Type': 'image/png' }],
  ['POST', '/api/product-images/products/1/generate', { direction: 'x'.repeat(301) }],
  ['POST', '/api/product-images/products/1/apply-generated', { token: 'short' }],
  ['PUT', '/api/page-settings/title-tags', { values: [] }],
  ['PUT', '/api/page-settings/title-tags', { values: {}, other: 1 }],
  ['GET', '/api/page-settings/sys:indexnow'],
  ['GET', '/api/page-settings/ai_discovery/feed'],
  ['PUT', '/api/page-settings/image-alt-text/template', { config: {} }],
  ['GET', '/api/schema/catalog?context=order'],
  ['GET', '/api/schema/templates/Product/order'],
  ['GET', '/api/schema/templates/Pro%20duct/product'],
  ['PUT', '/api/schema/templates/Product/product', { enabled: true, properties: { name: { kind: 'shopify' } } }],
  ['PUT', '/api/schema/templates/Product/product', { enabled: true, properties: { name: { kind: 'static', value: { nested: true } } } }],
  ['PUT', '/api/schema/templates/Product/product', { enabled: 'yes', properties: {} }],
  ['GET', '/api/ai-discovery/visibility?days=366'],
  ['PUT', '/api/ai-discovery/visibility/engines', { engines: ['bing'] }],
  ['PUT', '/api/ai-discovery/visibility/engines', { engines: [] }],
  ['POST', '/api/ai-discovery/visibility/run', { pairs: [] }],
  ['POST', '/api/ai-discovery/fanout', { question: 'a', engine: 'chatgpt' }],
  ['POST', '/api/ai-discovery/competitors', { domain: '' }],
  ['DELETE', '/api/ai-discovery/competitors'],
  ['POST', '/api/ai-discovery/indexnow-key', { key: 'not-hex!' }],
  ['POST', '/api/ai-discovery/prompt-queries', { query: 'ab' }],
  ['PATCH', '/api/ai-discovery/prompt-queries/abc', { active: true }],
  ['PATCH', '/api/ai-discovery/prompt-queries/1', { active: 'yes' }],
  ['GET', '/api/ai-discovery/index-coverage?pageSize=101'],
  ['GET', '/api/ai-discovery/index-coverage?filter=everything'],
  ['POST', '/api/ai-discovery/index-coverage/recheck', { scope: 'selected' }],
  ['GET', `/api/ai-discovery/product-fields?cursor=${'x'.repeat(501)}`],
  ['POST', '/api/ai-discovery/bot-test', { bot: 'GPTBot', path: 'no-leading-slash' }],
  ['POST', '/api/ai-discovery/bot-test', { bot: 'GPTBot', path: '//evil.example/x' }],
  ['POST', '/api/ai-discovery/bot-test', { bot: 'GPTBot', path: '/\\evil' }],
  ['POST', '/api/ai-discovery/bot-test', { path: '/' }],
  ['POST', '/api/publishing/indexnow/submit', { mode: 'selected', urls: [] }],
  ['POST', '/api/publishing/indexnow/submit', { mode: 'selected', urls: Array.from({ length: 501 }, (_, index) => `/p/${index}`) }],
  ['POST', '/api/publishing/indexnow/submit', { mode: 'everything' }],
  ['PUT', '/api/publishing/indexnow/settings', { autoSubmit: 'yes' }],
  ['POST', '/api/publishing/schema/check', { context: 'order' }],
  ['POST', '/api/publishing/schema/publish', { remove: 'yes' }],
  ['POST', '/api/content-studio/drafts', { type: 'page', status: 'published' }],
  ['POST', '/api/content-studio/drafts', { type: 'newsletter' }],
  ['GET', '/api/content-studio/drafts/not-an-id'],
  ['POST', '/api/content-studio/drafts/0123456789abcdef/publish', { version: 'v', visibility: 'public' }],
  ['POST', '/api/content-studio/ai-draft', { type: 'page', instructions: 'x'.repeat(1001) }],
  ['POST', '/api/content-studio/ai-draft', { type: 'page', productIds: ['1', '2', '3', '4', '5', '6'] }],
  ['POST', '/api/content-studio/preview', { body: 'x'.repeat(30001) }],
  ['GET', '/api/content-studio/resources?type=order'],
  ['GET', '/api/content-studio/resources/product/abc'],
  ['GET', '/api/research/keywords/tracked?days=7'],
  ['POST', '/api/research/keywords/tracked', { keywords: [] }],
  ['POST', '/api/research/keywords/tracked', { keywords: ['a'], source: 'hacked' }],
  ['DELETE', '/api/research/keywords/tracked'],
  ['POST', '/api/research/keywords/ideas', { topic: 'x'.repeat(101) }],
  ['GET', '/api/speed-help/images/abc/file'],
  ['GET', '/api/speed-help/images?cursor='],
];

describe('bad input', () => {
  it('is refused with 400 and the list of problems, before anything is requested from anyone', async () => {
    const before = outbound.length;
    const failures: string[] = [];
    for (const [method, url, body, extra] of BAD_INPUT) {
      const reply = await call(a, method, url, body, extra ?? {});
      if (reply.status !== 400 || !Array.isArray(reply.body?.issues)) failures.push(`${method} ${url.slice(0, 90)} -> ${reply.status} ${reply.text.slice(0, 100)}`);
    }
    assert.deepEqual(failures, []);
    assert.equal(outbound.length, before);
  });

  it('answers a refused request with the issues only, never with the values sent or a stack', async () => {
    const reply = await call(a, 'POST', '/api/ai-discovery/prompt-queries', { query: 'ab', secretLooking: 'sk-live-123' });
    assert.equal(reply.status, 400);
    assert.ok(!reply.text.includes('sk-live-123'), 'the rejected value was echoed');
    assert.ok(!/node_modules|\.ts:\d+/.test(reply.text));
  });
});

// ─── 5. The product-image upload reads raw bytes ─────────────────────

describe('POST /api/product-images/products/:productId/upload', () => {
  const upload = (who: typeof a | null, type: string | null, body: Buffer | string, query = '') =>
    call(who, 'POST', `/api/product-images/products/1/upload${query}`, body, type ? { 'Content-Type': type } : {});

  it('needs a sign-in before the image is even read', async () => {
    assert.equal((await upload(null, 'image/png', png(100, 100))).status, 401);
  });

  it('answers 415 to a body that is not one of the four image types, or is empty', async () => {
    const text = await upload(a, 'text/plain', 'hello');
    assert.equal(text.status, 415);
    assert.equal(text.body.code, 'IMAGE_TYPE_UNSUPPORTED');
    const json = await call(a, 'POST', '/api/product-images/products/1/upload', { x: 1 });
    assert.equal(json.status, 415);
    const empty = await upload(a, 'image/png', Buffer.alloc(0));
    assert.equal(empty.status, 415);
  });

  it('answers 415 when the bytes are not the image the header says, and 413 for more than 20 MB', async () => {
    const lying = await upload(a, 'image/png', Buffer.from('%PDF-1.7 this is not a png at all'));
    assert.equal(lying.status, 415);
    const big = await upload(a, 'image/png', Buffer.alloc(21 * 1024 * 1024, 1));
    assert.equal(big.status, 413);
    assert.equal(big.body.code, 'IMAGE_TOO_LARGE');
  });

  it('resolves the store from the caller: another merchant’s storeId is 404, and an own store goes on to its own shop only', async () => {
    const before = outbound.length;
    const other = await upload(a, 'image/png', png(100, 100), `?storeId=${b.store.id}`);
    assert.equal(other.status, 404);
    assert.equal(outbound.length, before);
    const own = await upload(a, 'image/png', png(100, 100), `?storeId=${a.store.id}`);
    // Shopify is the stub that answers 400: the route got as far as asking for the product.
    assert.equal(own.status, 502);
    assert.ok(outbound.length > before);
    assert.ok(outbound.slice(before).every((url) => new URL(url).hostname === a.domain), 'the upload asked somewhere other than the caller’s own shop');
  });
});

// ─── 6. Google OAuth callback: unauthenticated, and only redirects ───

describe('GET /api/google/callback', () => {
  const settings = env as unknown as { googleClientId?: string; googleClientSecret?: string };
  const saved = { id: settings.googleClientId, secret: settings.googleClientSecret };
  before(() => { settings.googleClientId = 'test-google-client'; settings.googleClientSecret = 'test-google-secret'; });
  after(() => { settings.googleClientId = saved.id; settings.googleClientSecret = saved.secret; });

  const callback = (query: string) => call(null, 'GET', `/api/google/callback${query}`);
  const where = (reply: Reply) => new URL(reply.headers.get('location')!);

  it('redirects to the app with a reason, never an error page, for a missing, forged or foreign state', async () => {
    const before = outbound.length;
    const now = Math.floor(Date.now() / 1000);
    const forged = jwt.sign({ sub: a.user.id, storeId: b.store.id, type: 'google_state' }, 'a-secret-the-attacker-chose-000000000000', { expiresIn: '10m' });
    const expired = jwt.sign({ sub: a.user.id, storeId: a.store.id, type: 'google_state', iat: now - 3600, exp: now - 1800 }, env.jwtAccessSecret);
    const wrongKind = signShopifyState(a.user.id, a.store.id, a.domain);
    const unsigned = `${Buffer.from('{"alg":"none","typ":"JWT"}').toString('base64url')}.${Buffer.from(JSON.stringify({ sub: a.user.id, storeId: a.store.id, type: 'google_state' })).toString('base64url')}.`;

    const cases: Array<[string, string, string]> = [
      ['no code, no state', '', 'GOOGLE_CALLBACK_INVALID'],
      ['code without state', '?code=abc', 'GOOGLE_CALLBACK_INVALID'],
      ['state that is not a token', '?code=abc&state=nonsense', 'GOOGLE_STATE_INVALID'],
      ['state signed with another secret', `?code=abc&state=${forged}`, 'GOOGLE_STATE_INVALID'],
      ['expired state', `?code=abc&state=${expired}`, 'GOOGLE_STATE_INVALID'],
      ['a Shopify state used as a Google state', `?code=abc&state=${wrongKind}`, 'GOOGLE_STATE_INVALID'],
      ['alg none', `?code=abc&state=${unsigned}`, 'GOOGLE_STATE_INVALID'],
      ['state given twice (an array, not a string)', '?code=abc&state=a&state=b', 'GOOGLE_CALLBACK_INVALID'],
      ['the merchant pressed Cancel', '?error=access_denied', 'GOOGLE_ACCESS_DENIED'],
    ];
    for (const [label, query, reason] of cases) {
      const reply = await callback(query);
      assert.equal(reply.status, 302, label);
      assert.equal(where(reply).searchParams.get('google'), 'failed', label);
      assert.equal(where(reply).searchParams.get('reason'), reason, label);
    }
    assert.equal(outbound.length, before, 'Google was asked to exchange a code for a state that did not verify');
    assert.deepEqual(await db.select().from(googleConnections).where(eq(googleConnections.storeId, b.store.id)), []);
  });

  it('only ever redirects to the app’s own origin or the Shopify admin, whatever the query says', async () => {
    const state = signGoogleState(a.user.id, a.store.id, 'onboarding');
    const reply = await callback(`?code=abc&state=${state}&redirect=https://evil.example/&returnTo=https://evil.example/&next=//evil.example`);
    assert.equal(reply.status, 302);
    const target = where(reply);
    assert.ok(['localhost:5173', 'admin.shopify.com'].includes(target.host) || target.host.endsWith('.myshopify.com'), target.host);
    assert.ok(!reply.headers.get('location')!.includes('evil.example'));
    assert.match(target.pathname + target.search, /onboarding/);
  });

  it('exchanges a code only for a state it signed, and a refused exchange stores nothing and leaks nothing', async () => {
    const before = outbound.length;
    const reply = await callback(`?code=the-code&state=${signGoogleState(a.user.id, a.store.id)}`);
    assert.equal(reply.status, 302);
    assert.equal(where(reply).searchParams.get('reason'), 'GOOGLE_TOKEN_FAILED');
    assert.deepEqual(outbound.slice(before), ['https://oauth2.googleapis.com/token']);
    assert.ok(!reply.headers.get('location')!.includes('the-code'));
    assert.deepEqual(await db.select().from(googleConnections).where(eq(googleConnections.storeId, a.store.id)), []);
  });
});

// ─── 7. Rate limits on the expensive routes ──────────────────────────

describe('rate limits', () => {
  /** Calls a route until it says 429, and returns how many calls were let through. */
  async function allowed(who: typeof a, method: string, url: string, body: unknown, ceiling: number) {
    for (let count = 0; count <= ceiling + 2; count += 1) {
      const reply = await call(who, method, url, body);
      if (reply.status === 429) {
        assert.equal(reply.body.code, 'RATE_LIMITED');
        assert.ok(Number(reply.headers.get('retry-after')) >= 1, 'a 429 must say when to come back');
        return count;
      }
    }
    return -1;
  }

  const LIMITED: Array<[string, string, unknown, number]> = [
    ['POST', '/api/product-images/products/1/generate', {}, 40],
    ['POST', '/api/content-studio/ai-draft', { type: 'page' }, 40],
    ['POST', '/api/research/keywords/ideas', { topic: 'mugs' }, 30],
    ['POST', '/api/ai-discovery/sentiment', undefined, 6],
    ['POST', '/api/ai-discovery/fanout', { question: 'best mugs?', engine: 'chatgpt' }, 10],
    ['POST', '/api/ai-discovery/competitors/compare', { domain: 'rival.example' }, 10],
    ['POST', '/api/ai-discovery/visibility/run', { pairs: [{ queryId: 1, engine: 'chatgpt' }] }, 30],
    ['GET', '/api/speed-help/theme', undefined, 20],
    ['GET', '/api/publishing/agent-files/status', undefined, 20],
  ];

  for (const [method, url, body, ceiling] of LIMITED) {
    it(`${method} ${url} lets ${ceiling} calls through per account, then answers 429`, async () => {
      const fresh = await merchant();
      assert.equal(await allowed(fresh, method, url, body, ceiling), ceiling);
      // Another account is not held back by this one.
      const other = await merchant();
      assert.notEqual((await call(other, method, url, body)).status, 429);
    });
  }
});
