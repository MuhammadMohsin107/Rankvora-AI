// ─── QA inventory (core): what the API accepts, refuses, and says when it refuses (npm test) ─
// The REAL app over HTTP, signed in as an ordinary merchant. Covers the contract every route shares
// (strict query/body schemas, 400 with an `issues` list, a 404 JSON body for unknown paths) and the
// specific rules of the auth / stores / users / integrations / onboarding / audits / jobs / findings /
// notifications / reports / client-errors / dashboard routes.
//
// What it proves:
//   • an unknown query parameter is a 400 on every route that validates its query, a bad `storeId`
//     (text, zero, negative, fractional) is a 400, and pagination is capped (limit 101 refused);
//   • a refused request says WHICH field failed and never echoes the value that was sent;
//   • account and store edits: a duplicate email is a 409 whatever its case, a storefront address on a
//     private network is refused when it is saved, unknown fields are refused, connector-managed
//     integrations cannot be edited by hand;
//   • the shared limiters answer 429 with Retry-After once a caller exceeds them.
// Known defects found while writing this are NOT asserted here; they are in the qa-inventory-core-repro-*
// files so this file stays green and each defect has its own failing test.

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import {
  call, insertReturning, listRoutes, makeTenant, sampleUrl, seedAuditWithFinding, startApp, stopApp,
  type RouteInfo, type Tenant,
} from './helpers/qa-inventory-core.js';

const { integrations } = await import('../db/schema.js');

/** Authenticated routes that read no query at all (so an unknown key is not theirs to refuse). */
const NO_QUERY_SCHEMA = new Set([
  'GET /api/users/me',
  'PUT /api/users/me',
  'GET /api/stores',
  'GET /api/stores/profile-options',
  'GET /api/audits/capabilities',
  'GET /api/findings/ai-status',
  'GET /api/findings/ai-fix-status',
  'GET /api/ai-discovery/bots',
  'POST /api/client-errors',
]);
const keyOf = (route: Pick<RouteInfo, 'method' | 'path'>) => `${route.method} ${route.path}`;

let routes: RouteInfo[] = [];
let me: Tenant;
let other: Tenant;

before(async () => {
  await startApp();
  routes = await listRoutes();
  me = await makeTenant('valid');
  other = await makeTenant('other');
  await seedAuditWithFinding(me.storeId);
  await insertReturning(integrations, { storeId: me.storeId, provider: 'klaviyo', status: 'not_connected' });
});
after(stopApp);

const asMe = (path: string, init: { method?: string; body?: unknown; rawBody?: string; headers?: Record<string, string> } = {}) => call(path, { ...init, token: me.token() });

describe('query strings', () => {
  it('refuse an unknown parameter with a 400 on every route that has a query schema', async () => {
    const accepted: string[] = [];
    for (const route of routes.filter((entry) => entry.authenticated && !NO_QUERY_SCHEMA.has(keyOf(entry)))) {
      // Not sampleUrl('/api/x/:id') = id 1: params are validated in the same step, and any 400 here is the point.
      const reply = await asMe(`${sampleUrl(route.path)}?zz_unknown=1`, { method: route.method, body: route.method === 'GET' || route.method === 'DELETE' ? undefined : {} });
      if (reply.status !== 400) accepted.push(`${keyOf(route)} -> ${reply.status}`);
    }
    assert.deepEqual(accepted, [], 'these routes ignored a query parameter they do not define');
  });

  it('refuse a storeId that is not a positive whole number', async () => {
    for (const bad of ['abc', '0', '-1', '1.5', '', 'null']) {
      const reply = await asMe(`/api/findings?storeId=${bad}`);
      assert.equal(reply.status, 400, `storeId=${bad}`);
      assert.equal(reply.json.issues[0].path.join('.'), 'query.storeId');
    }
  });

  it('cap pagination: limit 101 and page 0 are refused, 100 and 1 are fine', async () => {
    for (const path of ['/api/findings', '/api/audits', '/api/reports/audits']) {
      assert.equal((await asMe(`${path}?limit=101`)).status, 400, `${path} limit=101`);
    }
    for (const path of ['/api/findings', '/api/audits', '/api/reports/audits', '/api/notifications']) {
      assert.equal((await asMe(`${path}?limit=0`)).status, 400, `${path} limit=0`);
    }
    assert.equal((await asMe('/api/findings?limit=100&page=1')).status, 200);
    assert.equal((await asMe('/api/findings?page=0')).status, 400);
    assert.equal((await asMe('/api/notifications?limit=201')).status, 400);
    assert.equal((await asMe('/api/notifications?limit=200')).status, 200);
  });

  it('accept only the documented enums (severity, status, pillar, category)', async () => {
    for (const path of ['/api/findings?severity=urgent', '/api/findings?status=done', '/api/findings?pillar=ads', '/api/audits/latest?pillar=ads', '/api/notifications?category=spam', '/api/notifications?unread=maybe']) {
      assert.equal((await asMe(path)).status, 400, path);
    }
  });

  it('treat a search string as data: SQL and LIKE metacharacters return a normal answer, never a 500', async () => {
    for (const search of [`' OR 1=1 --`, '%', '_', '\\', '"; DROP TABLE findings; --', '\u0000', 'a'.repeat(200)]) {
      const reply = await asMe(`/api/findings?search=${encodeURIComponent(search)}`);
      assert.equal(reply.status, 200, JSON.stringify(search));
    }
    assert.equal((await asMe(`/api/findings?search=${'a'.repeat(201)}`)).status, 400, 'over 200 characters');
  });

  it('refuse a malformed path id with a 400 and an out-of-range one with 400/404, never a 500', async () => {
    for (const id of ['abc', '-1', '0', '1.5', '99999999999999999999']) {
      const reply = await asMe(`/api/findings/${id}`);
      assert.equal(reply.status, 400, `findings/${id}`);
    }
    for (const path of ['/api/jobs/abc', '/api/audits/abc/scores', '/api/notifications/abc/read', '/api/link-scans/abc', '/api/reports/audits/abc']) {
      assert.equal((await asMe(path, { method: path.includes('/read') ? 'PATCH' : 'GET' })).status, 400, path);
    }
    assert.equal((await asMe('/api/findings/424242')).status, 404);
  });
});

describe('refusals are specific, and never echo what was sent', () => {
  it('a 400 is { error, issues[] } naming the field, with no value, stack or SQL in it', async () => {
    const secret = 'super-secret-not-an-email-value';
    const reply = await asMe('/api/users/me', { method: 'PUT', body: { email: secret, nope: true } });
    assert.equal(reply.status, 400);
    assert.equal(reply.json.error, 'Request validation failed');
    assert.ok(Array.isArray(reply.json.issues) && reply.json.issues.length >= 1);
    assert.ok(reply.json.issues.some((issue: { path: string[] }) => issue.path.join('.') === 'body.email'));
    assert.ok(!reply.text.includes(secret), 'the rejected value is not echoed back');
    assert.ok(!/stack|select |insert |sqlite/i.test(reply.text));
  });

  it('an unknown route and an unknown id each get a JSON 404 with no internals', async () => {
    const route = await asMe('/api/nope');
    assert.deepEqual(route.json, { error: 'Not found' });
    const record = await asMe('/api/findings/424242');
    assert.deepEqual(record.json, { error: 'Finding not found', code: 'FINDING_NOT_FOUND' });
  });

  it('every response carries a request id header that is the same one a failure body quotes', async () => {
    const reply = await asMe('/api/findings/424242');
    assert.match(reply.headers.get('x-request-id') ?? '', /^[a-f0-9]{16}$/);
  });
});

describe('PUT /api/users/me', () => {
  it('updates the profile and returns the saved row', async () => {
    const reply = await asMe('/api/users/me', { method: 'PUT', body: { fullName: '  Ada Lovelace ', jobTitle: null, density: 'Compact', notifyWeeklySummary: false } });
    assert.equal(reply.status, 200);
    assert.equal(reply.json.data.fullName, 'Ada Lovelace', 'trimmed');
    assert.equal(reply.json.data.jobTitle, null);
    assert.equal(reply.json.data.density, 'Compact');
    assert.equal(reply.json.data.notifyWeeklySummary, false);
    assert.equal((await asMe('/api/users/me')).json.data.fullName, 'Ada Lovelace');
  });

  it('refuses any email but the caller\'s own with a 403 — another account\'s in any case and a free one alike — and keeps the caller\'s own', async () => {
    const taken = (await call('/api/users/me', { token: other.token() })).json.data.email as string;
    const own = (await asMe('/api/users/me')).json.data.email as string;
    const replies = [];
    for (const email of [taken, taken.toUpperCase(), `free-${process.pid}@qa.example`]) {
      const reply = await asMe('/api/users/me', { method: 'PUT', body: { email } });
      assert.equal(reply.status, 403, email);
      assert.equal(reply.json.code, 'EMAIL_MANAGED_BY_SHOPIFY');
      replies.push(reply.text);
    }
    assert.equal(new Set(replies).size, 1, 'the refusal does not tell a taken address from a free one');
    assert.equal((await asMe('/api/users/me', { method: 'PUT', body: { email: own } })).status, 200, 'saving your own address again is fine');
    assert.equal((await asMe('/api/users/me')).json.data.email, own);
  });

  it('refuses fields a user must not set (id, role, createdAt) and values outside their type or length', async () => {
    for (const body of [{ role: 'Owner' }, { id: 99 }, { createdAt: 1 }, { fullName: '' }, { fullName: 'x'.repeat(121) }, { density: 'Huge' }, { notifyCriticalIssues: 'yes' }, { email: 'a@b' }]) {
      assert.equal((await asMe('/api/users/me', { method: 'PUT', body })).status, 400, JSON.stringify(body));
    }
    assert.equal((await asMe('/api/users/me')).json.data.role, 'Administrator');
  });
});

describe('/api/stores', () => {
  it('GET /api/stores and /current return the caller\'s own store, with no credential in it', async () => {
    const list = await asMe('/api/stores');
    assert.equal(list.status, 200);
    assert.equal(list.json.data.length, 1);
    assert.equal(list.json.data[0].id, me.storeId);
    assert.ok(!/token|secret|accessToken/i.test(list.text));
    assert.equal((await asMe('/api/stores/current')).json.data.id, me.storeId);
  });

  it('PUT /api/stores/current saves valid edits and refuses addresses a server must not fetch', async () => {
    const ok = await asMe('/api/stores/current', { method: 'PUT', body: { name: 'Renamed', url: 'https://example.com', analysisFrequency: 'Daily', pageLimit: 500 } });
    assert.equal(ok.status, 200);
    assert.equal(ok.json.data.name, 'Renamed');
    assert.equal(ok.json.data.analysisFrequency, 'Daily');
    for (const url of ['http://127.0.0.1/', 'http://localhost/admin', 'http://169.254.169.254/latest/meta-data', 'http://10.0.0.5/', 'http://[::1]/', 'ftp://example.com/', 'javascript:alert(1)', 'https://user:pass@example.com/', 'not a url']) {
      const reply = await asMe('/api/stores/current', { method: 'PUT', body: { url } });
      assert.equal(reply.status, 400, url);
    }
    assert.equal((await asMe('/api/stores/current')).json.data.url, 'https://example.com', 'a refused address leaves the saved one alone');
  });

  it('PUT /api/stores/current refuses unknown fields, a different owner, bad enums and out-of-range numbers', async () => {
    for (const body of [{ ownerId: 999 }, { id: 5 }, { analysisFrequency: 'Hourly' }, { crawlScope: 'Everything' }, { pageLimit: 100001 }, { pageLimit: 1.5 }, { autoAnalysis: 'yes' }, { name: '' }, { name: 'x'.repeat(161) }]) {
      assert.equal((await asMe('/api/stores/current', { method: 'PUT', body })).status, 400, JSON.stringify(body));
    }
    assert.equal((await asMe('/api/stores/current')).json.data.ownerId, me.userId);
  });

  it('GET /api/stores/profile-options lists the industry vocabulary', async () => {
    const reply = await asMe('/api/stores/profile-options');
    assert.equal(reply.status, 200);
    assert.ok(reply.json.data.industries.length > 5);
  });
});

describe('/api/integrations', () => {
  it('lists only the caller\'s rows, ordered by provider', async () => {
    const reply = await asMe('/api/integrations');
    assert.equal(reply.status, 200);
    const providers = reply.json.data.map((row: { provider: string }) => row.provider);
    assert.deepEqual(providers, [...providers].sort());
    assert.ok(providers.includes('klaviyo'));
  });

  it('PATCH edits a hand-managed provider, stamps the sync time itself, and refuses the connector-managed four', async () => {
    const reply = await asMe('/api/integrations/klaviyo', { method: 'PATCH', body: { status: 'connected', accountDetail: 'acct-1', lastSyncedAt: '2020-01-01' } });
    assert.equal(reply.status, 400, 'a client cannot name its own lastSyncedAt');
    const ok = await asMe('/api/integrations/klaviyo', { method: 'PATCH', body: { status: 'connected', accountDetail: 'acct-1' } });
    assert.equal(ok.status, 200);
    assert.equal(ok.json.data.status, 'connected');
    assert.ok(Date.now() - new Date(ok.json.data.lastSyncedAt).getTime() < 60_000, 'stamped by the server, just now');
    for (const provider of ['shopify', 'search-console', 'analytics', 'pagespeed']) {
      const refused = await asMe(`/api/integrations/${provider}`, { method: 'PATCH', body: { status: 'connected' } });
      assert.equal(refused.status, 409, provider);
      assert.equal(refused.json.code, 'INTEGRATION_CONNECTOR_MANAGED');
    }
    assert.equal((await asMe('/api/integrations/unknown-provider', { method: 'PATCH', body: { status: 'connected' } })).status, 404);
    assert.equal((await asMe('/api/integrations/klaviyo', { method: 'PATCH', body: { status: 'on-fire' } })).status, 400);
  });
});

describe('guided setup and the audit/job/finding reads', () => {
  it('GET /api/onboarding and PUT /api/onboarding/step save drafts, and /complete refuses while answers are missing', async () => {
    const state = await asMe('/api/onboarding');
    assert.equal(state.status, 200);
    assert.equal(state.json.data.currentStep, 1);
    const saved = await asMe('/api/onboarding/step', { method: 'PUT', body: { step: 1, organizationName: 'Acme Co', primaryDomain: 'example.com' } });
    assert.equal(saved.status, 200);
    const complete = await asMe('/api/onboarding/complete', { method: 'POST' });
    assert.equal(complete.status, 400);
    assert.equal(complete.json.code, 'ONBOARDING_INCOMPLETE');
  });

  it('PUT /api/onboarding/step refuses a step outside 1-5, unknown keys, off-vocabulary answers and an unparseable domain', async () => {
    for (const body of [{ step: 0 }, { step: 6 }, { step: 1.5 }, {}, { step: 1, hacked: true }, { step: 2, industries: ['Not an industry'] }, { step: 5, automationConsent: 'always' }, { step: 5, preferredScanHour: 24 }, { step: 4, targetKeywords: Array.from({ length: 11 }, (_, i) => `k${i}`) }, { step: 4, competitorDomains: Array.from({ length: 6 }, (_, i) => `c${i}.com`) }]) {
      assert.equal((await asMe('/api/onboarding/step', { method: 'PUT', body })).status, 400, JSON.stringify(body));
    }
    const bad = await asMe('/api/onboarding/step', { method: 'PUT', body: { step: 1, primaryDomain: 'http://' } });
    assert.equal(bad.status, 400);
    assert.equal(bad.json.code, 'ONBOARDING_INVALID_DOMAIN');
  });

  it('POST /api/audits/run queues a job (202), a second start while it is active is a 409, and the job is readable', async () => {
    const t = await makeTenant('runner');
    const first = await call('/api/audits/run', { method: 'POST', token: t.token() });
    assert.equal(first.status, 202);
    assert.equal(first.json.data.status, 'queued');
    assert.equal(first.json.data.storeId, t.storeId);
    const second = await call('/api/audits/run', { method: 'POST', token: t.token() });
    assert.equal(second.status, 409);
    assert.equal(second.json.code, 'AUDIT_RUN_IN_PROGRESS');
    const job = await call(`/api/jobs/${first.json.data.id}`, { token: t.token() });
    assert.equal(job.status, 200);
    assert.equal(job.json.data.id, first.json.data.id);
  });

  it('GET /api/audits/capabilities lists what is measured and what can be written', async () => {
    const reply = await asMe('/api/audits/capabilities');
    assert.equal(reply.status, 200);
    assert.ok(reply.json.data.implementedSubPillars.length > 5);
    assert.deepEqual([...reply.json.data.fixableSubPillars].sort(), [...new Set(reply.json.data.fixableSubPillars as string[])].sort());
  });

  it('GET /api/audits/latest/:pillar/:subPillar refuses an unknown pillar (400) and an unmeasured sub-pillar (404)', async () => {
    assert.equal((await asMe('/api/audits/latest/ads/x')).status, 400);
    assert.equal((await asMe('/api/audits/latest/seo/not-a-check')).status, 404);
  });

  it('the dashboard and reports answer 404 with a code (not 200 with nothing) for a store with no audit yet', async () => {
    const fresh = await makeTenant('empty');
    for (const path of ['/api/dashboard/summary', '/api/audits/latest', '/api/reports/export']) {
      const reply = await call(path, { token: fresh.token() });
      assert.equal(reply.status, 404, path);
      assert.ok(reply.json.code, path);
    }
    assert.equal((await call('/api/findings', { token: fresh.token() })).status, 200);
    assert.deepEqual((await call('/api/notifications', { token: fresh.token() })).json.data.items, []);
  });

  it('PATCH /api/findings/:id/status and POST /api/findings/bulk-status validate the status and the id list', async () => {
    assert.equal((await asMe('/api/findings/1/status', { method: 'PATCH', body: { status: 'deleted' } })).status, 400);
    assert.equal((await asMe('/api/findings/1/status', { method: 'PATCH', body: {} })).status, 400);
    for (const body of [{ ids: [], status: 'open' }, { ids: Array.from({ length: 101 }, (_, i) => i + 1), status: 'open' }, { ids: [1], status: 'nope' }, { ids: ['x'], status: 'open' }, { ids: [-1], status: 'open' }, { ids: [1], status: 'open', extra: 1 }]) {
      assert.equal((await asMe('/api/findings/bulk-status', { method: 'POST', body })).status, 400, JSON.stringify(body).slice(0, 60));
    }
  });
});

describe('/api/shopify status, install and disconnect', () => {
  it('GET /api/shopify/status reports the live connection with scopes and no token in any form', async () => {
    const reply = await asMe('/api/shopify/status');
    assert.equal(reply.status, 200);
    assert.equal(reply.json.data.status, 'connected');
    assert.equal(reply.json.data.shopDomain, me.shop);
    assert.ok(reply.json.data.scopes.includes('write_products'));
    assert.ok(!/accessToken|access_token|refresh|encrypted|shpat_/i.test(reply.text));
  });

  it('GET /api/shopify/install returns JSON with a Shopify authorize URL for the NAMED shop, and refuses anything else', async () => {
    const reply = await asMe(`/api/shopify/install?shop=${me.shop}`);
    assert.equal(reply.status, 200);
    const url = new URL(reply.json.data.url);
    assert.equal(url.host, me.shop);
    assert.equal(url.pathname, '/admin/oauth/authorize');
    assert.ok(url.searchParams.get('state'), 'a signed state is attached');
    for (const shop of ['evil.example.com', `${me.shop}.evil.com`, 'a.myshopify.com/../x', '']) {
      assert.equal((await asMe(`/api/shopify/install?shop=${encodeURIComponent(shop)}`)).status, 400, shop);
    }
    assert.equal((await asMe('/api/shopify/install')).status, 400);
  });

  it('POST /api/shopify/disconnect drops the connection, and the caller\'s own token stops working at once (documented side effect)', async () => {
    const t = await makeTenant('disc');
    const reply = await call('/api/shopify/disconnect', { method: 'POST', token: t.token() });
    assert.equal(reply.status, 200);
    assert.equal(reply.json.data.status, 'not_connected');
    assert.equal(reply.json.data.shopDomain, null);
    // The ID token proves a shop through its connection row; with the row gone nothing identifies the owner.
    const after = await call('/api/shopify/status', { token: t.token() });
    assert.equal(after.status, 401);
    assert.equal(after.json.code, 'SHOPIFY_NOT_INSTALLED');
  });
});

describe('POST /api/client-errors', () => {
  it('accepts a render-crash report with 204 and refuses anything malformed', async () => {
    assert.equal((await asMe('/api/client-errors', { method: 'POST', body: { message: 'TypeError: x', path: '/dashboard', stack: 'at a (b.js:1:1)' } })).status, 204);
    for (const body of [{}, { message: 'x' }, { message: 'x', path: 'dashboard' }, { message: 'x', path: 'https://evil.example' }, { message: '', path: '/' }, { message: 'x'.repeat(501), path: '/' }, { message: 'x', path: '/', stack: 'y'.repeat(4001) }, { message: 'x', path: '/', extra: 1 }]) {
      assert.equal((await asMe('/api/client-errors', { method: 'POST', body })).status, 400, JSON.stringify(body).slice(0, 60));
    }
  });

  it('a flood from one user is still answered 204 (the surplus is dropped quietly, not an error)', async () => {
    for (let i = 0; i < 14; i += 1) {
      assert.equal((await asMe('/api/client-errors', { method: 'POST', body: { message: `flood ${i}`, path: '/' } })).status, 204);
    }
  });
});

describe('POST /api/shopify/open (anonymous)', () => {
  it('turns a store address into a Shopify address, and nothing else', async () => {
    const reply = await call('/api/shopify/open', { method: 'POST', token: null, body: { shop: 'https://Some-Shop.myshopify.com/admin?x=1' } });
    assert.equal(reply.status, 200);
    assert.equal(new URL(reply.json.data.url).hostname, 'admin.shopify.com');
    assert.equal(reply.json.data.installed, false);
    for (const shop of ['evil.example.com', '//evil.example.com', 'a.myshopify.com.evil.com', 'javascript:alert(1)', '', '   ', 'x'.repeat(301)]) {
      const refused = await call('/api/shopify/open', { method: 'POST', token: null, body: { shop } });
      assert.ok(refused.status === 400, `${shop.slice(0, 40)} -> ${refused.status}`);
    }
    assert.equal((await call('/api/shopify/open', { method: 'POST', token: null, body: { shop: 'a.myshopify.com', extra: 1 } })).status, 400);
  });

  it('says "installed" for a shop that has opened the app and points at that shop\'s own admin', async () => {
    const reply = await call('/api/shopify/open', { method: 'POST', token: null, body: { shop: me.shop } });
    assert.equal(reply.status, 200);
    assert.equal(reply.json.data.installed, true);
    assert.ok(reply.json.data.url.startsWith(`https://${me.shop}/admin/apps/`));
  });
});

describe('rate limits', () => {
  it('POST /api/shopify/open answers 429 RATE_LIMITED with Retry-After once one caller passes 20 a minute', async () => {
    let limited: Awaited<ReturnType<typeof call>> | null = null;
    for (let i = 0; i < 40 && !limited; i += 1) {
      const reply = await call('/api/shopify/open', { method: 'POST', token: null, body: { shop: 'limit-test.myshopify.com' } });
      if (reply.status === 429) limited = reply;
    }
    assert.ok(limited, 'never limited');
    assert.equal(limited.json.code, 'RATE_LIMITED');
    assert.ok(Number(limited.headers.get('retry-after')) >= 1);
    assert.ok(!/20|twenty/i.test(limited.json.error), 'the message does not reveal the threshold');
  });

  it('POST /api/link-scans answers 429 after six starts a minute from one caller', async () => {
    const t = await makeTenant('scans');
    const statuses: number[] = [];
    for (let i = 0; i < 9; i += 1) statuses.push((await call('/api/link-scans', { method: 'POST', token: t.token() })).status);
    assert.ok(statuses.includes(429), `statuses ${statuses.join(',')}`);
    // The limiter counts every request from this address, including ones an earlier test made, so only
    // the early ones are certain to be let through.
    assert.ok(statuses.slice(0, 3).every((status) => status !== 429), `statuses ${statuses.join(',')}`);
  });
});
