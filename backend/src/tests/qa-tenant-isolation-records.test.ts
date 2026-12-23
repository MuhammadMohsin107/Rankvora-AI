// ─── QA tenant isolation: Shop B can reach none of Shop A's records, and changes none of them (npm test) ─
// Two synthetic merchants against the REAL app over HTTP, on the in-memory database. Shop A owns a row in
// every tenant table (audits, findings, jobs, notifications, integrations, link scans, fix proposals, prompt
// questions, Google connection, page settings, schema template, onboarding, IndexNow key, PageSpeed run) and,
// through the API, content drafts, tracked keywords and competitors. Shop B holds a valid token and tries
// EVERY authenticated route of the app, with A's ids in the path/body, both naming A's store and not.
//
// What it proves:
//   • not one B response contains any marker string of A's (data, ids, shop domain, e-mail, secrets);
//   • A's data after the barrage is byte-for-byte what it was before (a snapshot of every tenant table);
//   • A, with its own token, sees every one of those markers (so "B saw nothing" is a meaningful result);
//   • B's own writes land under B and are visible to B only.
// Outbound network is refused by the harness, so nothing here can call Shopify, Google or an AI provider.

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import {
  call, db, insertReturning, listRoutes, makeTenant, outboundCalls, schema, seedAuditWithFinding, snapshot, startApp, stopApp,
  SECRET_PLAINTEXT, type RouteInfo, type Reply,
} from './helpers/qa-tenant-isolation.js';
import { encryptToken } from '../lib/crypto.js';

const { and, eq } = await import('drizzle-orm');
const t = schema;

// Strings that exist only in A's data. If one appears in a response to B, A's data has leaked.
const M = {
  finding: 'ZZA-finding-title',
  note: 'ZZA-notification-body',
  integration: 'ZZA-integration-account',
  scanUrl: 'zza-scan-url.example',
  prompt: 'ZZA prompt question',
  brand: 'ZZA-brand-term',
  googleEmail: 'zza-google@qa.example',
  site: 'sc-domain:zza-site.example',
  indexNowKey: 'zzaindexnowkey0123456789',
  pageSetting: 'ZZA-page-setting-value',
  schemaProp: 'ZZA-schema-property',
  org: 'ZZA Organisation Name',
  pagespeed: 'zza-speed.example',
  draft: 'ZZA draft title',
  keyword: 'zza tracked keyword',
  competitor: 'zza-competitor.example.com',
  proposal: 'ZZA proposed value',
} as const;

let a: Awaited<ReturnType<typeof makeTenant>>;
let b: Awaited<ReturnType<typeof makeTenant>>;
let routes: RouteInfo[] = [];
const ids = { finding: 0, audit: 0, job: 0, note: 0, scan: 0, scanUrl: 0, proposal: 0, appliedProposal: 0, query: 0, draft: '' };
let aMarkers: string[] = [];

before(async () => {
  await startApp();
  routes = await listRoutes();
  a = await makeTenant('shopa');
  b = await makeTenant('shopb');

  ({ auditId: ids.audit, findingId: ids.finding } = await seedAuditWithFinding(a.storeId, M.finding));
  ids.job = (await insertReturning(t.jobs, { storeId: a.storeId, status: 'succeeded', progress: 100, auditId: ids.audit })).id;
  ids.note = (await insertReturning(t.notifications, { storeId: a.storeId, type: 'analysis_complete', title: 'A only', message: M.note })).id;
  await insertReturning(t.integrations, { storeId: a.storeId, provider: 'klaviyo', status: 'not_connected', accountDetail: M.integration });
  ids.scan = (await insertReturning(t.linkScans, { storeId: a.storeId, status: 'completed', phase: 'finishing', shopDomain: a.shop, origin: `https://${M.scanUrl}`, hosts: { list: [M.scanUrl] } })).id;
  ids.scanUrl = (await insertReturning(t.linkScanUrls, { scanId: ids.scan, url: `https://${M.scanUrl}/page`, role: 'page' })).id;
  ids.proposal = (await insertReturning(t.aiFixProposals, {
    findingId: ids.finding, storeId: a.storeId, resourceType: 'product', resourceId: '1', field: 'seo.title',
    currentValue: 'old', proposedValue: M.proposal, reason: 'r',
  })).id;
  ids.appliedProposal = (await insertReturning(t.aiFixProposals, {
    findingId: ids.finding, storeId: a.storeId, resourceType: 'product', resourceId: '2', field: 'seo.title',
    currentValue: 'old2', proposedValue: `${M.proposal} applied`, reason: 'r', status: 'applied',
  })).id;
  ids.query = (await insertReturning(t.promptQueries, { storeId: a.storeId, query: M.prompt, brandTerm: M.brand })).id;
  await db.insert(t.promptChecks).values({ queryId: ids.query, storeId: a.storeId, model: 'm', mentioned: true, mentionContext: `says ${M.brand}` });
  await insertReturning(t.googleConnections, {
    storeId: a.storeId, googleEmail: M.googleEmail, siteUrl: M.site, accessTokenEncrypted: encryptToken('ZZA-google-access'),
    refreshTokenEncrypted: encryptToken('ZZA-google-refresh'), scope: 'x',
  });
  await insertReturning(t.aiDiscoverySettings, { storeId: a.storeId, indexNowKey: M.indexNowKey, indexNowKeySetAt: new Date() });
  await insertReturning(t.pageSettings, { storeId: a.storeId, slug: 'title-tags', values: { note: M.pageSetting } });
  await insertReturning(t.schemaTemplates, { storeId: a.storeId, schemaType: 'Product', context: 'product', enabled: true, properties: { name: { source: 'static', value: M.schemaProp } } as never });
  await insertReturning(t.pagespeedReports, { storeId: a.storeId, requestedUrl: `https://${M.pagespeed}/`, strategy: 'mobile', fetchedAt: new Date() });

  // Through the API, as A, so the documents are written exactly as the product writes them.
  const asA = (path: string, method: string, body?: unknown) => call(path, { method, token: a.token(), body });
  assert.equal((await asA('/api/onboarding/step', 'PUT', { step: 1, organizationName: M.org })).status, 200);
  const draft = await asA('/api/content-studio/drafts', 'POST', { type: 'blog', title: M.draft, body: `<p>${M.draft}</p>` });
  assert.equal(draft.status, 201, draft.text);
  ids.draft = draft.json.data.id;
  assert.equal((await asA('/api/research/keywords/tracked', 'POST', { keywords: [M.keyword] })).status, 200);
  assert.equal((await asA('/api/ai-discovery/competitors', 'POST', { domain: M.competitor })).status, 201);

  aMarkers = [...Object.values(M), a.shop, a.email, a.label === 'shopa' ? `Store ${a.label}` : '', SECRET_PLAINTEXT + a.label, a.ciphertext, 'ZZA-google-access', 'ZZA-google-refresh', `Owner ${a.label}`]
    .filter(Boolean);
});
after(stopApp);

// ─── How A's ids go into a route ─────────────────────────────────────

function fill(route: RouteInfo): string {
  const byPrefix = (path: string): Record<string, string> => {
    if (path.startsWith('/api/findings/')) return { id: String(ids.finding) };
    if (path.startsWith('/api/audits/')) return { id: String(ids.audit), pillar: 'seo', subPillar: 'title-tags' };
    if (path.startsWith('/api/reports/')) return { id: String(ids.audit) };
    if (path.startsWith('/api/jobs/')) return { id: String(ids.job) };
    if (path.startsWith('/api/link-scans/')) return { id: String(ids.scan), urlId: String(ids.scanUrl) };
    if (path.startsWith('/api/notifications/')) return { id: String(ids.note) };
    if (path.startsWith('/api/ai-fixes/')) return { id: String(ids.proposal) };
    if (path.startsWith('/api/ai-discovery/prompt-queries/')) return { id: String(ids.query) };
    if (path.startsWith('/api/content-studio/drafts/')) return { id: ids.draft };
    if (path.startsWith('/api/integrations/')) return { provider: 'klaviyo' };
    if (path.startsWith('/api/page-settings/')) return { slug: 'title-tags', pillar: 'seo', subPillar: 'title-tags' };
    if (path.startsWith('/api/schema/')) return { type: 'Product', context: 'product' };
    if (path.startsWith('/api/content-studio/resources')) return { type: 'product', resourceId: '1' };
    if (path.startsWith('/api/product-images/')) return { productId: '1', mediaId: '1' };
    return {};
  };
  const values = byPrefix(route.path);
  return route.path.replace(/:([A-Za-z]+)/g, (_m, name: string) => values[name] ?? '1');
}

/** Queries that routes with a strict schema need in order to get past validation to the store lookup. */
const QUERY: Record<string, string> = {
  'GET /api/content-studio/resources': 'type=product',
  'GET /api/shopify/install': 'shop=zz-whatever.myshopify.com',
  'DELETE /api/ai-discovery/competitors': `domain=${M.competitor}`,
  'DELETE /api/research/keywords/tracked': `keyword=${encodeURIComponent(M.keyword)}`,
  'GET /api/reports/export': 'auditId=AUDIT',
  'GET /api/reports/comparison': 'currentId=AUDIT',
};

/** Bodies that name A's records, so the service is reached rather than the validator. */
function bodyFor(route: RouteInfo): unknown {
  const key = `${route.method} ${route.path}`;
  const bodies: Record<string, unknown> = {
    'PUT /api/stores/current': { name: 'Hijacked' },
    'PUT /api/users/me': { jobTitle: 'Hijacked' },
    'PUT /api/onboarding/step': { step: 1, organizationName: 'Hijacked' },
    'POST /api/findings/bulk-status': { ids: [ids.finding], status: 'resolved' },
    'PATCH /api/findings/:id/status': { status: 'resolved' },
    'POST /api/findings/:id/ai-recommendation': {},
    'POST /api/findings/:id/ai-fix-plan': {},
    'POST /api/ai-fixes/plan': { findingIds: [ids.finding] },
    'POST /api/ai-fixes/apply': { fixes: [{ proposalId: ids.proposal }, { proposalId: ids.appliedProposal }] },
    'POST /api/ai-fixes/decisions': { approve: [ids.proposal], reject: [ids.appliedProposal] },
    'POST /api/ai-fixes/:id/decision': { decision: 'approve' },
    'PATCH /api/integrations/:provider': { status: 'connected', accountDetail: 'taken over' },
    'PUT /api/page-settings/image-alt-text/template': { config: { products: { template: '{{product}}', characterLimit: 125, autoFormat: 'sentence', skipExisting: true, removeDuplicateWords: true, autoGenerate: false } } },
    'PUT /api/schema/templates/:type/:context': { enabled: false, properties: {} },
    'PUT /api/page-settings/:pillar/:subPillar': { values: { overwritten: 'B' } },
    'PUT /api/page-settings/:slug': { values: { overwritten: 'B' } },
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
    'PATCH /api/ai-discovery/competitors': { current: M.competitor, domain: 'example.org' },
    'POST /api/ai-discovery/competitors/compare': { domain: M.competitor },
    'POST /api/ai-discovery/visibility/run': { pairs: [{ queryId: ids.query, engine: 'chatgpt' }] },
    'POST /api/ai-discovery/indexnow-key': { key: 'bbbbbbbbbbbbbbbbbbbb' },
    'POST /api/publishing/indexnow/submit': { mode: 'all' },
    'PUT /api/publishing/indexnow/settings': { autoSubmit: true },
    'POST /api/publishing/schema/check': {},
    'POST /api/content-studio/drafts': { type: 'blog' },
    'PUT /api/content-studio/drafts/:id': { version: 'v1', title: 'overwritten by B' },
    'POST /api/content-studio/drafts/:id/publish': { version: 'v1' },
    'POST /api/content-studio/ai-draft': { type: 'blog' },
    'POST /api/content-studio/preview': { body: '<p>x</p>' },
    'POST /api/research/keywords/tracked': { keywords: ['b-keyword'] },
    'POST /api/product-images/products/:productId/apply-generated': { token: 'x'.repeat(20) },
  };
  if (key in bodies) return bodies[key];
  return route.method === 'GET' || route.method === 'DELETE' ? undefined : {};
}

function requestFor(route: RouteInfo, storeQuery: string) {
  const key = `${route.method} ${route.path}`;
  const path = fill(route);
  const query = [QUERY[key]?.replace('AUDIT', String(ids.audit)), storeQuery].filter(Boolean).join('&');
  const upload = key === 'POST /api/product-images/products/:productId/upload';
  return {
    url: query ? `${path}?${query}` : path,
    init: upload ? { method: route.method, rawBody: 'not-really-a-png', headers: { 'Content-Type': 'image/png' } } : { method: route.method, body: bodyFor(route) },
  };
}

/** Routes whose body is the caller's own (no store data to reach), so a marker cannot be in them and no ids are involved. */
const INERT = new Set(['POST /api/client-errors', 'POST /api/content-studio/preview']);

function leakedIn(reply: Reply): string[] {
  const haystack = `${reply.text}\n${[...reply.headers.entries()].map(([k, v]) => `${k}: ${v}`).join('\n')}`;
  return aMarkers.filter((marker) => haystack.includes(marker));
}

/** Routes that are not authenticated by design (webhooks, OAuth callbacks, the anonymous "open" form, health). */
const authenticated = () => routes.filter((route) => route.authenticated);

describe('A sees its own data (the control: every marker is really reachable by its owner)', () => {
  it('A\'s own reads return the markers B must never see', async () => {
    const own = async (path: string) => (await call(path, { token: a.token() })).text;
    // The tracked keyword is read back through Search Console (not configured here), so check the stored document instead.
    const docs = JSON.stringify((await snapshot(a.storeId, a.userId)).pageSettings);
    assert.ok(docs.includes(M.keyword), 'A\'s tracked keyword was not stored');
    const seen = [
      await own('/api/findings'),
      await own('/api/notifications'),
      await own('/api/integrations'),
      await own('/api/ai-discovery/settings'),
      await own('/api/ai-discovery/prompt-queries'),
      await own('/api/page-settings/title-tags'),
      await own('/api/schema/templates'),
      await own('/api/onboarding'),
      await own('/api/content-studio/drafts'),
      await own('/api/ai-discovery/competitors'),
      await own('/api/google/status'),
      await own('/api/stores/current'),
      await own('/api/users/me'),
      await own('/api/ai-fixes/history'),
      await own(`/api/link-scans/${ids.scan}/export`),
    ].join('\n');
    for (const marker of [M.finding, M.note, M.integration, M.indexNowKey, M.prompt, M.pageSetting, M.org, M.draft, M.competitor, M.googleEmail, a.email, a.shop]) {
      assert.ok(seen.includes(marker), `A cannot see its own ${marker}: the leak check below would prove nothing`);
    }
    assert.ok(!seen.includes(SECRET_PLAINTEXT) && !seen.includes(a.ciphertext) && !seen.includes('ZZA-google-access'), 'A\'s own responses carry a stored credential');
  });
});

describe('stored credentials never leave the server, not even to their own owner', () => {
  it('no GET route answers A with A\'s Shopify or Google token (plain text or as stored)', async () => {
    const secrets = [SECRET_PLAINTEXT, a.ciphertext, 'ZZA-google-access', 'ZZA-google-refresh', encryptToken('ZZA-google-access'), 'accessTokenEncrypted', 'refreshTokenEncrypted', 'access_token_encrypted'];
    const leaks: string[] = [];
    let sent = 0;
    for (const route of authenticated().filter((entry) => entry.method === 'GET')) {
      const { url, init } = requestFor(route, '');
      const reply = await call(url, { ...init, token: a.token() });
      sent += 1;
      for (const secret of secrets) if (reply.text.includes(secret)) leaks.push(`${url} -> contains ${secret.slice(0, 24)}`);
    }
    assert.ok(sent > 50, `only ${sent} GET routes were exercised`);
    assert.deepEqual(leaks, []);
  });
});

describe('Shop B against every authenticated route, with A\'s ids', () => {
  let before: Record<string, unknown[]>;
  const replies: Array<{ label: string; reply: Reply }> = [];
  let outboundBefore = 0;

  it('covers the whole route table (a new route is picked up automatically)', async () => {
    assert.ok(authenticated().length > 120, `only ${authenticated().length} authenticated routes found`);
    before = await snapshot(a.storeId, a.userId);
    outboundBefore = outboundCalls.length;
    for (const table of ['audits', 'findings', 'jobs', 'notifications', 'integrations', 'linkScans', 'linkScanUrls', 'aiFixProposals', 'promptQueries', 'promptChecks', 'googleConnections', 'aiDiscoverySettings', 'pageSettings', 'schemaTemplates', 'onboardingState', 'pagespeedReports', 'shopifyConnections']) {
      assert.ok((before[table] as unknown[]).length > 0, `A has no ${table} row: the snapshot would prove nothing for that table`);
    }
    // 3 page_settings documents: title-tags + content drafts index/body + keywords + competitors ... at least the 5 written above.
    assert.ok((before.pageSettings as unknown[]).length >= 5, 'A\'s API-written documents are missing');
  });

  for (const variant of [
    { name: 'no storeId (B\'s own store is the default)', query: '' },
    { name: 'naming A\'s store with ?storeId=', query: () => `storeId=${a.storeId}` },
  ]) {
    it(`B -> every route, ${variant.name}: no marker of A's in any response`, async () => {
      const leaks: string[] = [];
      const naming = typeof variant.query === 'function';
      const wrongStatus: string[] = [];
      let sent = 0;
      for (const route of authenticated()) {
        if (INERT.has(`${route.method} ${route.path}`)) continue;
        // B disconnecting its OWN shop removes B's access for the rest of the run; it has its own test at the end.
        if (!naming && `${route.method} ${route.path}` === 'POST /api/shopify/disconnect') continue;
        const { url, init } = requestFor(route, naming ? (variant.query as () => string)() : '');
        const reply = await call(url, { ...init, token: b.token() });
        sent += 1;
        replies.push({ label: `${route.method} ${url}`, reply });
        const found = leakedIn(reply);
        if (found.length > 0) leaks.push(`${route.method} ${url} -> ${reply.status} leaked ${found.join(', ')}`);
        // Naming A's store must be refused as "no such store" by every route that acts on a store.
        if (naming && reply.status === 200) wrongStatus.push(`${route.method} ${url} -> 200`);
      }
      assert.ok(sent > 120, `only ${sent} requests were sent`);
      assert.deepEqual(leaks, []);
      // Routes that ignore a storeId (user/profile/static lists) are the only 200s allowed when A's store is named.
      const allowed200 = new Set([
        'GET /api/users/me', 'PUT /api/users/me', 'GET /api/stores', 'GET /api/stores/profile-options', 'GET /api/audits/capabilities',
        'GET /api/findings/ai-status', 'GET /api/findings/ai-fix-status', 'GET /api/schema/catalog', 'GET /api/ai-discovery/bots',
        'POST /api/ai-fixes/decisions',
      ]);
      const unexpected = wrongStatus.filter((entry) => ![...allowed200].some((ok) => entry.startsWith(`${ok.split(' ')[0]} ${ok.split(' ')[1]!.replace(/\?.*/, '')}`)));
      assert.deepEqual(unexpected, [], 'a route answered 200 to a request that named another merchant\'s store');
    });
  }

  it('B never reached a real outside service (the harness refused every attempt)', () => {
    // Routes that call Shopify/Google/AI on B's behalf are refused by the harness; none may have gone anywhere real.
    const during = outboundCalls.slice(outboundBefore);
    assert.ok(during.length > 0, 'expected some of B\'s own routes to try to reach B\'s (refused) shop');
    assert.deepEqual(during.filter((entry) => entry.includes(a.shop)), [], 'B\'s requests made the server call A\'s shop');
  });

  it('A\'s data is byte-for-byte unchanged after the barrage (every tenant table)', async () => {
    const after = await snapshot(a.storeId, a.userId);
    for (const table of Object.keys(before)) {
      assert.deepEqual(after[table], before[table], `A's ${table} changed while B was calling every route`);
    }
  });

  it('B\'s own writes landed under B (and only B): the barrage did write, just not to A', async () => {
    const [bStore] = await db.select().from(t.stores).where(eq(t.stores.id, b.storeId));
    assert.equal(bStore!.name, 'Hijacked', 'B\'s PUT /stores/current should have renamed B\'s own store');
    const [row] = await db.select().from(t.pageSettings).where(and(eq(t.pageSettings.storeId, b.storeId), eq(t.pageSettings.slug, 'title-tags')));
    assert.deepEqual(row?.values, { overwritten: 'B' });
    const [aRow] = await db.select().from(t.pageSettings).where(and(eq(t.pageSettings.storeId, a.storeId), eq(t.pageSettings.slug, 'title-tags')));
    assert.deepEqual(aRow?.values, { note: M.pageSetting });
    const bJobs = await db.select().from(t.jobs).where(eq(t.jobs.storeId, b.storeId));
    assert.ok(bJobs.length >= 1, 'POST /audits/run as B should have queued a job under B');
    const aJobs = await db.select().from(t.jobs).where(eq(t.jobs.storeId, a.storeId));
    assert.equal(aJobs.length, 1, 'no job may be created under A by B\'s runs');
  });

  it('B\'s own reads afterwards carry B\'s data only', async () => {
    const mine = (await Promise.all(['/api/findings', '/api/notifications', '/api/integrations', '/api/ai-discovery/settings', '/api/ai-discovery/prompt-queries', '/api/schema/templates', '/api/content-studio/drafts', '/api/research/keywords/tracked', '/api/ai-discovery/competitors', '/api/stores', '/api/stores/current', '/api/users/me', '/api/jobs/' + ids.job].map((p) => call(p, { token: b.token() })))).map((r) => r.text).join('\n');
    assert.deepEqual(aMarkers.filter((marker) => mine.includes(marker)), []);
    const stores = await call('/api/stores', { token: b.token() });
    assert.deepEqual(stores.json.data.map((s: { id: number }) => s.id), [b.storeId]);
    const me = await call('/api/users/me', { token: b.token() });
    assert.equal(me.json.data.id, b.userId);
    assert.equal(me.json.data.email, b.email);
  });
});

describe('the ids of A\'s records are not oracles', () => {
  it('"not yours" and "does not exist" are the same answer on every record-id route (no existence probing)', async () => {
    const pairs: Array<[string, string, string, unknown]> = [
      ['GET', `/api/findings/${ids.finding}`, '/api/findings/99999999', undefined],
      ['GET', `/api/audits/${ids.audit}/scores`, '/api/audits/99999999/scores', undefined],
      ['GET', `/api/jobs/${ids.job}`, '/api/jobs/99999999', undefined],
      ['GET', `/api/link-scans/${ids.scan}`, '/api/link-scans/99999999', undefined],
      ['GET', `/api/reports/audits/${ids.audit}`, '/api/reports/audits/99999999', undefined],
      ['PATCH', `/api/findings/${ids.finding}/status`, '/api/findings/99999999/status', { status: 'ignored' }],
      ['PATCH', `/api/notifications/${ids.note}/read`, '/api/notifications/99999999/read', undefined],
      ['DELETE', `/api/notifications/${ids.note}`, '/api/notifications/99999999', undefined],
      ['POST', `/api/link-scans/${ids.scan}/cancel`, '/api/link-scans/99999999/cancel', undefined],
      ['POST', `/api/ai-fixes/${ids.proposal}/decision`, '/api/ai-fixes/99999999/decision', { decision: 'reject' }],
      ['POST', `/api/ai-fixes/${ids.appliedProposal}/revert`, '/api/ai-fixes/99999999/revert', undefined],
      ['GET', `/api/content-studio/drafts/${ids.draft}`, '/api/content-studio/drafts/ffffffffffffffff', undefined],
      ['DELETE', `/api/content-studio/drafts/${ids.draft}`, '/api/content-studio/drafts/ffffffffffffffff', undefined],
    ];
    for (const [method, real, fake, body] of pairs) {
      const theirs = await call(real, { method, token: b.token(), body });
      const nothing = await call(fake, { method, token: b.token(), body });
      assert.equal(theirs.status, nothing.status, `${method} ${real}: status differs from a missing id`);
      assert.ok(theirs.status === 404, `${method} ${real} -> ${theirs.status}`);
      assert.deepEqual(theirs.json?.code, nothing.json?.code, `${method} ${real}: error code differs from a missing id`);
    }
  });
});

describe('A, with its own token, still can use its records (so the refusals above are about ownership, not breakage)', () => {
  it('A reads and changes its own finding, notification and draft', async () => {
    const finding = await call(`/api/findings/${ids.finding}`, { token: a.token() });
    assert.equal(finding.status, 200);
    assert.equal(finding.json.data.title, M.finding);
    assert.equal((await call(`/api/jobs/${ids.job}`, { token: a.token() })).status, 200);
    assert.equal((await call(`/api/audits/${ids.audit}/scores`, { token: a.token() })).status, 200);
    assert.equal((await call(`/api/link-scans/${ids.scan}`, { token: a.token() })).status, 200);
    assert.equal((await call(`/api/content-studio/drafts/${ids.draft}`, { token: a.token() })).status, 200);
    const changed = await call(`/api/findings/${ids.finding}/status`, { method: 'PATCH', token: a.token(), body: { status: 'reviewed' } });
    assert.equal(changed.status, 200);
    assert.equal(changed.json.data.status, 'reviewed');
    const read = await call(`/api/notifications/${ids.note}/read`, { method: 'PATCH', token: a.token() });
    assert.equal(read.status, 200);
    assert.equal(read.json.data.isRead, true);
  });
});

describe('B disconnecting its own shop (last, because it ends B\'s access)', () => {
  it('removes B\'s connection only: A\'s connection, token and sign-in are untouched', async () => {
    const beforeA = await snapshot(a.storeId, a.userId);
    const reply = await call('/api/shopify/disconnect', { method: 'POST', token: b.token() });
    assert.equal(reply.status, 200);
    const left = await db.select().from(t.shopifyConnections).where(eq(t.shopifyConnections.shopDomain, b.shop));
    assert.equal(left.length, 0, 'B\'s own connection should be gone');
    assert.deepEqual(await snapshot(a.storeId, a.userId), beforeA);
    assert.equal((await call('/api/users/me', { token: a.token() })).status, 200);
    // B's token no longer opens anything (the shop is not installed any more) and certainly not A's data.
    const afterB = await call(`/api/findings?storeId=${a.storeId}`, { token: b.token() });
    assert.equal(afterB.status, 401);
    assert.ok(!afterB.text.includes(M.finding));
  });
});
