// ─── QA inventory (core): one merchant can never reach another's store (npm test) ─
// Two merchants, each with an account, a store and a live Shopify connection, against the REAL app over
// HTTP. Merchant B holds a perfectly valid token and tries everything A owns.
//
// What it proves:
//   • EVERY authenticated route that works on "a store" answers 404 STORE_NOT_FOUND when B names A's
//     `?storeId=` — read, write and delete alike — and never 2xx. The route list is read from the routers,
//     so a new store-scoped route that forgets the tenancy seam fails here;
//   • the record-level ids (finding, audit, job, notification, link scan, integration, fix proposal) belong
//     to the store they were written under: B gets 404 for A's, and B's attempts to change or delete them
//     leave A's rows exactly as they were;
//   • B asking for "my store" (no storeId) only ever sees B's own rows;
//   • the account and store lists carry only the caller's own rows.
// Outbound network is refused by the harness, so nothing here can call Shopify, Google or an AI provider.

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import {
  call, insertReturning, listRoutes, makeTenant, sampleUrl, seedAuditWithFinding, startApp, stopApp,
  type RouteInfo, type Tenant,
} from './helpers/qa-inventory-core.js';

const { db } = await import('../db/client.js');
const { eq } = await import('drizzle-orm');
const { aiFixProposals, findings, integrations, jobs, linkScans, notifications } = await import('../db/schema.js');

/** Routes that do not act on a store at all: they ignore `storeId` beyond validating its shape. */
const STORE_INDEPENDENT = new Set([
  'GET /api/users/me',
  'PUT /api/users/me',
  'GET /api/stores',
  'GET /api/stores/profile-options',
  'GET /api/audits/capabilities',
  'GET /api/findings/ai-status',
  'GET /api/findings/ai-fix-status',
  'GET /api/schema/catalog',
  'GET /api/ai-discovery/bots',
  'POST /api/client-errors',
  // Renders the caller's own markup; reads no store data, so a storeId has nothing to reach.
  'POST /api/content-studio/preview',
  // Reports each id's outcome in a 200 body instead of failing the request — see the dedicated test below.
  'POST /api/ai-fixes/decisions',
]);

/** Valid values for the routes whose schema must pass before the store is looked up. */
const PARAMS = { pillar: 'seo', subPillar: 'title-tags', slug: 'robots', provider: 'klaviyo', type: 'product', context: 'product', resourceId: '1', id: '1', urlId: '1', productId: '1', mediaId: '1' };
const PATHS: Record<string, string> = {
  'GET /api/schema/templates/:type/:context': '/api/schema/templates/Product/product',
  'PUT /api/schema/templates/:type/:context': '/api/schema/templates/Product/product',
  'POST /api/schema/templates/:type/:context/preview': '/api/schema/templates/Product/product/preview',
  'GET /api/content-studio/drafts/:id': '/api/content-studio/drafts/0123456789abcdef',
  'PUT /api/content-studio/drafts/:id': '/api/content-studio/drafts/0123456789abcdef',
  'DELETE /api/content-studio/drafts/:id': '/api/content-studio/drafts/0123456789abcdef',
  'POST /api/content-studio/drafts/:id/review': '/api/content-studio/drafts/0123456789abcdef/review',
  'POST /api/content-studio/drafts/:id/publish': '/api/content-studio/drafts/0123456789abcdef/publish',
  'POST /api/content-studio/drafts/:id/check': '/api/content-studio/drafts/0123456789abcdef/check',
  'POST /api/content-studio/drafts/:id/release': '/api/content-studio/drafts/0123456789abcdef/release',
  'GET /api/content-studio/resources': '/api/content-studio/resources?type=product',
  'GET /api/shopify/install': '/api/shopify/install?shop=qa-victim.myshopify.com',
  'DELETE /api/ai-discovery/competitors': '/api/ai-discovery/competitors?domain=example.com',
  'DELETE /api/research/keywords/tracked': '/api/research/keywords/tracked?keyword=shoes',
  'GET /api/link-scans/inbound': '/api/link-scans/inbound?path=/products/x',
};
const BODIES: Record<string, unknown> = {
  'PUT /api/stores/current': { name: 'Hijacked' },
  'PUT /api/onboarding/step': { step: 1, organizationName: 'Hijacked' },
  'POST /api/findings/bulk-status': { ids: [1], status: 'resolved' },
  'PATCH /api/findings/:id/status': { status: 'resolved' },
  'POST /api/ai-fixes/plan': { findingIds: [1] },
  'POST /api/ai-fixes/apply': { fixes: [{ proposalId: 1 }] },
  'POST /api/ai-fixes/decisions': { approve: [1] },
  'POST /api/ai-fixes/:id/decision': { decision: 'approve' },
  'PATCH /api/integrations/:provider': { status: 'connected' },
  'PUT /api/page-settings/image-alt-text/template': { config: { products: { template: '{{product}}', characterLimit: 125, autoFormat: 'sentence', skipExisting: true, removeDuplicateWords: true, autoGenerate: false } } },
  'PUT /api/schema/templates/:type/:context': { enabled: true, properties: {} },
  'PUT /api/page-settings/:pillar/:subPillar': { values: { a: 1 } },
  'PUT /api/page-settings/:slug': { values: { a: 1 } },
  'POST /api/google/site': { siteUrl: 'sc-domain:example.com' },
  'POST /api/google/ga4/property': { propertyId: '123456' },
  'POST /api/google/merchant/account': { accountId: '123456' },
  'POST /api/google/business/location': { accountId: '123456', locationId: '654321' },
  'POST /api/billing/plan': { planId: 'free', interval: 'monthly' },
  'POST /api/pagespeed/run-page': { page: 'product', address: 'https://example.com/products/x' },
  'PUT /api/ai-discovery/visibility/engines': { engines: ['chatgpt'] },
  'POST /api/ai-discovery/prompt-queries': { query: 'What is the best running shoe?' },
  'PATCH /api/ai-discovery/prompt-queries/:id': { active: false },
  'POST /api/ai-discovery/index-coverage/recheck': { scope: 'not-indexed' },
  'POST /api/ai-discovery/bot-test': { bot: 'GPTBot' },
  'POST /api/ai-discovery/fanout': { question: 'best running shoes', engine: 'chatgpt' },
  'POST /api/ai-discovery/competitors': { domain: 'example.com' },
  'PATCH /api/ai-discovery/competitors': { current: 'example.com', domain: 'example.org' },
  'POST /api/ai-discovery/competitors/compare': { domain: 'example.com' },
  'POST /api/ai-discovery/visibility/run': { pairs: [{ queryId: 1, engine: 'chatgpt' }] },
  'POST /api/publishing/indexnow/submit': { mode: 'all' },
  'PUT /api/publishing/indexnow/settings': { autoSubmit: true },
  'POST /api/publishing/schema/check': {},
  'POST /api/content-studio/drafts': { type: 'blog' },
  'PUT /api/content-studio/drafts/:id': { version: 'v1' },
  'POST /api/content-studio/drafts/:id/publish': { version: 'v1' },
  'POST /api/content-studio/ai-draft': { type: 'blog' },
  'POST /api/content-studio/preview': { body: '<p>x</p>' },
  'POST /api/research/keywords/tracked': { keywords: ['shoes'] },
  'POST /api/product-images/products/:productId/apply-generated': { token: 'x'.repeat(20) },
  'POST /api/google/connect': { grant: 'x'.repeat(30) },
};

const keyOf = (route: Pick<RouteInfo, 'method' | 'path'>) => `${route.method} ${route.path}`;

let a: Tenant;
let b: Tenant;
let routes: RouteInfo[] = [];
let aFindingId = 0;
let aAuditId = 0;
let aNotificationId = 0;
let aJobId = 0;
let aScanId = 0;
let aProposalId = 0;

before(async () => {
  await startApp();
  routes = await listRoutes();
  a = await makeTenant('victim');
  b = await makeTenant('attacker');
  ({ auditId: aAuditId, findingId: aFindingId } = await seedAuditWithFinding(a.storeId));
  aNotificationId = (await insertReturning(notifications, { storeId: a.storeId, type: 'analysis_complete', title: 'A only', message: 'A secret message' })).id;
  aJobId = (await insertReturning(jobs, { storeId: a.storeId, status: 'succeeded', progress: 100 })).id;
  aScanId = (await insertReturning(linkScans, { storeId: a.storeId, status: 'completed' })).id;
  await insertReturning(integrations, { storeId: a.storeId, provider: 'klaviyo', status: 'not_connected', accountDetail: 'a-private-account' });
  aProposalId = (await insertReturning(aiFixProposals, {
    findingId: aFindingId, storeId: a.storeId, resourceType: 'product', resourceId: '1', field: 'seo.title',
    currentValue: 'old', proposedValue: 'new', reason: 'r',
  })).id;
});
after(stopApp);

function requestFor(route: RouteInfo, extraQuery = '') {
  const key = keyOf(route);
  // GET /api/shopify/install only signs for the caller's own shop (AS-001), so the sample names B's.
  const path = (PATHS[key] ?? sampleUrl(route.path, PARAMS)).replace('qa-victim.myshopify.com', b.shop);
  const sep = path.includes('?') ? '&' : '?';
  const body = key in BODIES ? BODIES[key] : route.method === 'GET' || route.method === 'DELETE' ? undefined : {};
  const upload = key === 'POST /api/product-images/products/:productId/upload';
  return {
    url: `${path}${extraQuery ? `${sep}${extraQuery}` : ''}`,
    init: upload
      ? { method: route.method, rawBody: 'not-really-a-png', headers: { 'Content-Type': 'image/png' } }
      : { method: route.method, body },
  };
}

describe('naming another merchant\'s store with ?storeId=', () => {
  it('is refused with 404 STORE_NOT_FOUND on every store-scoped route', async () => {
    const wrong: string[] = [];
    let checked = 0;
    for (const route of routes.filter((entry) => entry.authenticated && !STORE_INDEPENDENT.has(keyOf(entry)))) {
      const { url, init } = requestFor(route, `storeId=${a.storeId}`);
      const reply = await call(url, { ...init, token: b.token() });
      checked += 1;
      if (reply.status !== 404 || reply.json?.code !== 'STORE_NOT_FOUND') wrong.push(`${keyOf(route)} -> ${reply.status} ${reply.text.slice(0, 120)}`);
    }
    assert.ok(checked > 120, `only ${checked} routes were exercised`);
    assert.deepEqual(wrong, []);
  });

  it('does not change a thing of A\'s while B tries (rows still as seeded)', async () => {
    const [finding] = await db.select().from(findings).where(eq(findings.id, aFindingId));
    assert.equal(finding!.status, 'open');
    const [proposal] = await db.select().from(aiFixProposals).where(eq(aiFixProposals.id, aProposalId));
    assert.equal(proposal!.status, 'proposed');
    const [klaviyo] = await db.select().from(integrations).where(eq(integrations.storeId, a.storeId));
    assert.equal(klaviyo!.accountDetail, 'a-private-account');
    const [note] = await db.select().from(notifications).where(eq(notifications.id, aNotificationId));
    assert.equal(note!.isRead, false);
  });

  it('also refuses a storeId that does not exist, the same way (no way to tell "not yours" from "not there")', async () => {
    const mine = await call('/api/findings?storeId=999999', { token: b.token() });
    assert.equal(mine.status, 404);
    assert.equal(mine.json.code, 'STORE_NOT_FOUND');
    const theirs = await call(`/api/findings?storeId=${a.storeId}`, { token: b.token() });
    assert.deepEqual(theirs.json, mine.json);
  });

  it('POST /api/ai-fixes/decisions answers 200 but approves nothing of A\'s, naming the id as failed', async () => {
    const reply = await call(`/api/ai-fixes/decisions?storeId=${a.storeId}`, { method: 'POST', token: b.token(), body: { approve: [aProposalId] } });
    assert.equal(reply.status, 200);
    assert.deepEqual(reply.json.data.approved, []);
    assert.equal(reply.json.data.failed[0].reason, 'Store not found');
    const [proposal] = await db.select().from(aiFixProposals).where(eq(aiFixProposals.id, aProposalId));
    assert.equal(proposal!.status, 'proposed');
  });

  it('GET /api/shopify/install accepts storeId but only for a store the caller owns (IC-007)', async () => {
    const reply = await call(`/api/shopify/install?shop=${b.shop}&storeId=${a.storeId}`, { token: b.token() });
    assert.equal(reply.status, 404, 'another merchant\'s store is refused, not signed into the OAuth state');
    const own = await call(`/api/shopify/install?shop=${b.shop}&storeId=${b.storeId}`, { token: b.token() });
    assert.equal(own.status, 200, own.text);
    const plain = await call(`/api/shopify/install?shop=${b.shop}`, { token: b.token() });
    assert.equal(plain.status, 200);
    assert.ok(new URL(plain.json.data.url).host === b.shop, 'the URL is always on the named shop');
    const foreign = await call(`/api/shopify/install?shop=${a.shop}`, { token: b.token() });
    assert.equal(foreign.status, 403, 'and only ever on the caller\'s own shop (AS-001)');
  });

  it('lets A use that same storeId on A\'s own token (the control: the id is valid, only the owner differs)', async () => {
    const reply = await call(`/api/findings?storeId=${a.storeId}`, { token: a.token() });
    assert.equal(reply.status, 200);
    assert.equal(reply.json.data.items.length, 1);
  });
});

describe('record ids belong to the store that wrote them', () => {
  const asB = (path: string, init: { method?: string; body?: unknown } = {}) => call(path, { ...init, token: b.token() });

  it('B cannot read A\'s finding, audit scores, job, link scan, report or proposals (404, no A data in the body)', async () => {
    const reads = [
      `/api/findings/${aFindingId}`,
      `/api/findings/${aFindingId}/ai-fix-proposals`,
      `/api/audits/${aAuditId}/scores`,
      `/api/jobs/${aJobId}`,
      `/api/link-scans/${aScanId}`,
      `/api/link-scans/${aScanId}/links`,
      `/api/link-scans/${aScanId}/export`,
      `/api/reports/audits/${aAuditId}`,
      `/api/reports/export?auditId=${aAuditId}`,
      `/api/reports/comparison?currentId=${aAuditId}`,
    ];
    for (const path of reads) {
      const reply = await asB(path);
      assert.ok(reply.status === 404 || reply.status === 400, `${path} -> ${reply.status}`);
      assert.ok(!reply.text.includes('Titles are too short') && !reply.text.includes(a.shop), `${path} leaked A's data`);
    }
  });

  it('B\'s own listings contain none of A\'s rows', async () => {
    for (const path of ['/api/findings', '/api/audits', '/api/notifications', '/api/integrations', '/api/reports/audits', '/api/link-scans/latest', '/api/ai-fixes/history']) {
      const reply = await asB(path);
      assert.equal(reply.status, 200, path);
      assert.ok(!reply.text.includes('A only') && !reply.text.includes('a-private-account') && !reply.text.includes('Titles are too short'), `${path} shows A's data`);
    }
    const stores = await asB('/api/stores');
    assert.deepEqual(stores.json.data.map((store: { id: number }) => store.id), [b.storeId]);
    const me = await asB('/api/users/me');
    assert.equal(me.json.data.id, b.userId);
  });

  it('B cannot change A\'s finding (single or bulk), notification, link scan, proposal or integration', async () => {
    const attempts: Array<[string, string, unknown]> = [
      ['PATCH', `/api/findings/${aFindingId}/status`, { status: 'ignored' }],
      ['POST', '/api/findings/bulk-status', { ids: [aFindingId], status: 'ignored' }],
      ['PATCH', `/api/notifications/${aNotificationId}/read`, undefined],
      ['DELETE', `/api/notifications/${aNotificationId}`, undefined],
      ['POST', `/api/link-scans/${aScanId}/cancel`, undefined],
      ['POST', `/api/ai-fixes/${aProposalId}/decision`, { decision: 'approve' }],
      ['POST', '/api/ai-fixes/decisions', { approve: [aProposalId] }],
      ['POST', `/api/ai-fixes/${aProposalId}/revert`, undefined],
      ['PATCH', '/api/integrations/klaviyo', { status: 'connected', accountDetail: 'taken over' }],
    ];
    for (const [method, path, body] of attempts) {
      const reply = await asB(path, { method, body });
      const refusedOutright = reply.status >= 400 && reply.status < 500;
      // The bulk decision route reports per-id outcomes in a 200; what matters is that nothing was approved.
      const nothingDone = path === '/api/ai-fixes/decisions' && reply.status === 200 && reply.json.data.approved.length === 0 && reply.json.data.failed.length === 1;
      assert.ok(refusedOutright || nothingDone, `${method} ${path} -> ${reply.status} ${reply.text.slice(0, 100)}`);
    }
    const [finding] = await db.select().from(findings).where(eq(findings.id, aFindingId));
    assert.equal(finding!.status, 'open', 'finding untouched');
    const [note] = await db.select().from(notifications).where(eq(notifications.id, aNotificationId));
    assert.ok(note, 'notification still exists');
    assert.equal(note.isRead, false);
    const [scan] = await db.select().from(linkScans).where(eq(linkScans.id, aScanId));
    assert.equal(scan!.status, 'completed');
    const [proposal] = await db.select().from(aiFixProposals).where(eq(aiFixProposals.id, aProposalId));
    assert.equal(proposal!.status, 'proposed');
    const [row] = await db.select().from(integrations).where(eq(integrations.storeId, a.storeId));
    assert.equal(row!.accountDetail, 'a-private-account');
    assert.equal(row!.status, 'not_connected');
  });

  it('B\'s bulk call naming one of A\'s findings and one of B\'s changes NEITHER (all-or-nothing)', async () => {
    const mine = await seedAuditWithFinding(b.storeId);
    const reply = await asB('/api/findings/bulk-status', { method: 'POST', body: { ids: [mine.findingId, aFindingId], status: 'resolved' } });
    assert.equal(reply.status, 404);
    const [own] = await db.select().from(findings).where(eq(findings.id, mine.findingId));
    assert.equal(own!.status, 'open', 'a refused batch changes nothing');
  });

  it('B\'s "mark all read" and "clear read" touch only B\'s notifications', async () => {
    assert.equal((await asB('/api/notifications/read-all', { method: 'PATCH' })).status, 200);
    assert.equal((await asB('/api/notifications/read', { method: 'DELETE' })).status, 200);
    const [note] = await db.select().from(notifications).where(eq(notifications.id, aNotificationId));
    assert.ok(note, 'A\'s notification survived B\'s clear');
    assert.equal(note.isRead, false, 'A\'s notification is still unread');
  });

  it('A, with the right token, sees and can change their own records (the control for everything above)', async () => {
    const own = await call(`/api/findings/${aFindingId}`, { token: a.token() });
    assert.equal(own.status, 200);
    assert.equal(own.json.data.title, 'Titles are too short');
    assert.equal((await call(`/api/jobs/${aJobId}`, { token: a.token() })).status, 200);
    assert.equal((await call(`/api/link-scans/${aScanId}`, { token: a.token() })).status, 200);
    const changed = await call(`/api/findings/${aFindingId}/status`, { method: 'PATCH', token: a.token(), body: { status: 'reviewed' } });
    assert.equal(changed.status, 200);
    assert.equal(changed.json.data.status, 'reviewed');
  });
});
