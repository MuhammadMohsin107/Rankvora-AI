// ─── REAL-DATA AUDIT: nothing the API says is invented (npm test) ──────
//
// Three guards, so the "no dummy, seeded, mock or hard-coded fallback data" rule is held by tests and
// not by anyone remembering it:
//
//   1. SOURCE SCAN. Production code (everything under src/ except tests/ and the developer-only scripts/)
//      has no random-number fabricator, no fake-data library, no import of test or seed code, and the
//      tables that hold MEASURED results (audits, scores, findings, prompt checks, PageSpeed reports) are
//      written by exactly the one service that measures them. A second writer is how a made-up row gets in.
//   2. EMPTY STORE. The REAL app, over HTTP, for an account that has connected Shopify and nothing else:
//      every read route that can answer without Shopify returns an honest empty / "not connected" /
//      "not measured" answer. No route returns a score, count, rate or series nobody measured, and none
//      fails with a 500.
//   3. GOOGLE NUMBERS. Search Console and Analytics figures pass through unchanged, and a window Google
//      has no data for reports zero clicks and sessions but NO click-through rate, average position or
//      engagement rate (a rate over nothing is unknown, not 0).
//
// Nothing leaves the machine: outbound fetch is refused by the harness except the Google calls this file
// answers itself.

import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { call, insertReturning, listRoutes, makeTenant, sampleUrl, startApp, stopApp, type RouteInfo, type Tenant } from './helpers/qa-inventory-core.js';

const { env } = await import('../config/env.js');
const { googleConnections, integrations } = await import('../db/schema.js');
const { encryptToken } = await import('../lib/crypto.js');

// ─── 1. Source scan ──────────────────────────────────────────────────

const SRC = path.resolve(import.meta.dirname, '..');

function productionFiles(dir = SRC, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) {
      // tests/ is the harness; scripts/ are developer tools that are never bundled or reachable from a route.
      if (dir === SRC && (name === 'tests' || name === 'scripts')) continue;
      productionFiles(full, out);
    } else if (name.endsWith('.ts') && !name.endsWith('.d.ts')) {
      out.push(full);
    }
  }
  return out;
}

const relative = (file: string) => path.relative(SRC, file).split(path.sep).join('/');
const files = productionFiles().map((file) => ({ name: relative(file), text: readFileSync(file, 'utf8') }));

/** Strips comments, so a sentence explaining why something is NOT done is not mistaken for doing it. */
const code = (text: string) => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`\\])\/\/.*$/gm, '$1');

describe('production source holds no fabricated data', () => {
  it('scans the whole production tree, not a sample of it', () => {
    assert.ok(files.length > 150, `expected the full tree, found ${files.length} files`);
  });

  it('never draws a random number to stand in for a measurement', () => {
    const offenders = files.filter((file) => /\bMath\.random\s*\(/.test(code(file.text))).map((file) => file.name);
    assert.deepEqual(offenders, []);
  });

  it('uses no fake-data library', () => {
    const offenders = files.filter((file) => /from\s+['"](?:@faker-js\/faker|faker|chance|casual|msw|nock)['"]/.test(code(file.text))).map((file) => file.name);
    assert.deepEqual(offenders, []);
  });

  it('imports nothing from the test harness or the developer scripts', () => {
    const offenders = files.filter((file) => /from\s+['"](?:\.\.?\/)+(?:tests|scripts)\//.test(code(file.text))).map((file) => file.name);
    assert.deepEqual(offenders, []);
  });

  it('never writes a "seed" audit', () => {
    const offenders = files.filter((file) => /source\s*:\s*['"]seed['"]/.test(code(file.text))).map((file) => file.name);
    assert.deepEqual(offenders, []);
  });

  it('keeps "lorem ipsum" only where it is DETECTED and refused, or forbidden in the AI prompt, never where it is written', () => {
    const detected = new Set(['lib/ai/fix-policy.ts', 'lib/content/markup.ts']);
    // The AI instructions tell the model NOT to write placeholder text, so the phrase appears there inside a prohibition.
    const forbidden = new Set(['lib/ai/prompt.ts']);
    for (const file of files) {
      if (!/lorem ipsum/i.test(file.text)) continue;
      assert.ok(detected.has(file.name) || forbidden.has(file.name), `${file.name} mentions "lorem ipsum" and is not an allowed place for it`);
      if (detected.has(file.name)) assert.match(code(file.text), /\.test\(|matchAll\(/, `${file.name} should only test for the phrase`);
      if (forbidden.has(file.name)) assert.match(file.text, /never[^\n]*lorem ipsum/i, `${file.name} should only forbid the phrase`);
    }
  });

  it('writes each measured result from exactly the service that measures it', () => {
    const writers: Record<string, string[]> = {
      audits: ['audit-engine/runner.ts'],
      auditScores: ['audit-engine/runner.ts'],
      findings: ['audit-engine/runner.ts'],
      promptChecks: ['services/prompt-tracking.service.ts'],
      pagespeedReports: ['services/pagespeed.service.ts'],
      linkScanUrls: ['link-scan/engine.ts'],
    };
    for (const [table, expected] of Object.entries(writers)) {
      const pattern = new RegExp(`\\b(?:insert|insertReturning)\\(\\s*${table}\\b`);
      const actual = files.filter((file) => pattern.test(code(file.text))).map((file) => file.name).sort();
      assert.deepEqual(actual, expected, `${table} is written by ${actual.join(', ') || 'nothing'}, expected only ${expected.join(', ')}`);
    }
  });

  it('puts no merchant shop address in production code (a shop comes from the token or the database)', () => {
    const offenders: string[] = [];
    for (const file of files) {
      for (const match of code(file.text).matchAll(/['"`]([^'"`\s]*[a-z0-9-]+\.myshopify\.com[^'"`]*)['"`]/g)) {
        // Messages that show the SHAPE of an address ("my-store.myshopify.com") are examples, not data.
        if (!/my-store|example|\$\{|\\\\|\[/.test(match[1]!)) offenders.push(`${file.name}: ${match[1]}`);
      }
    }
    assert.deepEqual(offenders, []);
  });
});

// ─── 2. An empty store reads as empty ────────────────────────────────

/** Answers that mean "Shopify cannot be reached" (billing included) or "this server has no Google credentials" — both are true of the test setup, and both are honest refusals, not faults. */
const EXPECTED_REFUSALS = new Set(['SHOPIFY_UNAVAILABLE', 'BILLING_UNAVAILABLE', 'SITEMAP_UNREADABLE', 'GOOGLE_NOT_CONFIGURED']);

let routes: RouteInfo[] = [];
let empty: Tenant;

// One app for the whole file: stopApp closes the database, so it is started once and stopped once.
before(async () => {
  await startApp();
  routes = await listRoutes();
  empty = await makeTenant('empty');
});
after(stopApp);

describe('an account with nothing measured yet', () => {
  it('never answers a read with a 500', async () => {
    const failures: string[] = [];
    const reads = routes.filter((route) => route.authenticated && route.method === 'GET');
    assert.ok(reads.length >= 60, `expected the full set of read routes, got ${reads.length}`);
    for (const route of reads) {
      const url = sampleUrl(route.path);
      const reply = await call(url, { token: empty.token() });
      const refused = (reply.status === 502 || reply.status === 503) && EXPECTED_REFUSALS.has(reply.json?.code);
      if (reply.status >= 500 && !refused) failures.push(`GET ${url} -> ${reply.status} ${reply.text.slice(0, 100)}`);
    }
    assert.deepEqual(failures, []);
  });

  const read = (url: string) => call(url, { token: empty.token() });

  it('has no audits, findings, fixes, reports or notifications', async () => {
    assert.deepEqual((await read('/api/audits')).json.data.items, []);
    assert.equal((await read('/api/audits')).json.data.pagination.total, 0);
    assert.equal((await read('/api/audits/latest')).status, 404);
    assert.deepEqual((await read('/api/findings')).json.data.items, []);
    assert.deepEqual((await read('/api/ai-fixes/history')).json.data.items, []);
    assert.deepEqual((await read('/api/reports/trend')).json.data, []);
    assert.deepEqual((await read('/api/reports/audits')).json.data.items, []);
    assert.equal((await read('/api/reports/comparison')).status, 404);
    assert.equal((await read('/api/dashboard/summary')).status, 404);
    const notifications = (await read('/api/notifications')).json.data;
    assert.equal(notifications.total, 0);
    assert.equal(notifications.unreadCount, 0);
  });

  it('shows Google, PageSpeed and link scans as not connected / not measured, with no figures', async () => {
    const google = (await read('/api/google/status')).json.data;
    assert.equal(google.connected, false);
    assert.equal(google.siteUrl, null);
    assert.equal((await read('/api/google/performance')).json.code, 'GOOGLE_NOT_CONNECTED');
    assert.equal((await read('/api/google/ga4/performance')).json.code, 'GOOGLE_NOT_CONNECTED');
    assert.equal((await read('/api/ai-discovery/referrals')).json.code, 'GOOGLE_NOT_CONNECTED');
    const speed = (await read('/api/pagespeed/status')).json.data;
    assert.deepEqual(speed.reports, []);
    assert.equal(speed.lastMeasuredAt, null);
    assert.deepEqual((await read('/api/link-scans/latest')).json.data, { latest: null, lastCompleted: null });
  });

  it('reports every measured dashboard reading as unavailable with a reason, and the counts it keeps itself as real zeros', async () => {
    const signals = (await read('/api/dashboard/signals')).json.data;
    // Read from Google, PageSpeed and the AI assistants: nothing was measured, so nothing is shown.
    for (const name of ['searchTraffic', 'mobileSpeed', 'aiMentions', 'aiReferrals']) {
      const reading = signals[name] as { status: string; reason?: string; message?: string };
      assert.equal(reading.status, 'unavailable', `${name} reported a reading nobody took`);
      assert.ok(reading.reason && reading.message, `${name} is unavailable without saying why`);
    }
    // Counted from the store's own records, so an empty store has a true zero of each.
    assert.deepEqual(signals.approvals, { status: 'ready', data: { total: 0, areas: [] } });
    assert.deepEqual(signals.fixActivity, { status: 'ready', data: { waiting: [], applied: [] } });
  });

  it('has no AI answers, mention rate, competitors or tracked questions', async () => {
    const visibility = (await read('/api/ai-discovery/visibility')).json.data;
    for (const engine of visibility.engines) {
      assert.equal(engine.samples, 0, `${engine.id} has samples`);
      assert.equal(engine.mentions, 0);
      assert.equal(engine.rate, null, `${engine.id} invented a mention rate`);
    }
    const history = (await read('/api/ai-discovery/prompt-history')).json.data;
    assert.deepEqual(history.series, []);
    assert.equal(history.totalSamples, 0);
    assert.equal(history.overallRate, null);
    const competitors = (await read('/api/ai-discovery/competitors')).json.data;
    assert.deepEqual(competitors.competitors, []);
    assert.equal(competitors.recordedAnswers, 0);
    assert.deepEqual((await read('/api/ai-discovery/prompt-queries')).json.data, []);
  });

  it('has no keywords, drafts, templates or integrations it did not get from the merchant', async () => {
    const tracked = (await read('/api/research/keywords/tracked')).json.data;
    assert.deepEqual(tracked.keywords, []);
    assert.deepEqual(tracked.suggestions, []);
    assert.deepEqual((await read('/api/research/keywords/queries')).json.data.rows, []);
    assert.deepEqual((await read('/api/content-studio/drafts')).json.data, []);
    assert.deepEqual((await read('/api/schema/templates')).json.data, []);
    assert.deepEqual((await read('/api/integrations')).json.data, []);
  });

  it('does not make up store details Shopify has not given: the profile says "not known" or what was stored', async () => {
    const suggestions = (await read('/api/onboarding/suggestions')).json.data;
    assert.equal(suggestions.available, false);
    assert.equal(suggestions.industry, null);
    assert.deepEqual(suggestions.keywords, []);
    assert.deepEqual(suggestions.questions, []);
    assert.deepEqual(suggestions.brandedTerms, []);
  });
});

// ─── 3. Google numbers pass through, and "no data" stays unknown ─────

type GoogleMode = 'traffic' | 'none';
let mode: GoogleMode = 'traffic';

const SC_TOTALS = { keys: [], clicks: 412, impressions: 9800, ctr: 0.042, position: 14.3 };
const SC_QUERY = { keys: ['grey fabric sofa'], clicks: 31, impressions: 640, ctr: 0.048, position: 7.2 };
const SC_PAGE = { keys: ['https://shop.qa.example/products/sofa'], clicks: 90, impressions: 2100, ctr: 0.043, position: 9.5 };

const ga4Row = (dimension: string | null, sessions: string, engaged: string, rate: string, conversions: string) => ({
  ...(dimension ? { dimensionValues: [{ value: dimension }] } : {}),
  metricValues: [{ value: sessions }, { value: engaged }, { value: rate }, { value: conversions }],
});

function installGoogle(): void {
  const mutable = env as unknown as Record<string, unknown>;
  mutable.googleClientId = 'qa-client-id';
  mutable.googleClientSecret = 'qa-client-secret';
  const blocking = globalThis.fetch;
  globalThis.fetch = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
    if (!url.hostname.endsWith('googleapis.com')) return blocking(input, init);
    const body = init?.body ? (JSON.parse(String(init.body)) as { dimensions?: unknown[] }) : {};
    const json = (value: unknown) => new Response(JSON.stringify(value), { status: 200, headers: { 'content-type': 'application/json' } });
    if (mode === 'none') return json({});
    if (url.hostname === 'www.googleapis.com') {
      const dimension = body.dimensions?.[0];
      return json({ rows: [dimension === 'query' ? SC_QUERY : dimension === 'page' ? SC_PAGE : SC_TOTALS] });
    }
    // GA4 runReport: the totals call has no dimension, the others name one.
    const dimension = (body.dimensions?.[0] as { name?: string } | undefined)?.name ?? null;
    return json({
      rows: [dimension === 'landingPagePlusQueryString' ? ga4Row('/products/sofa', '120', '90', '0.75', '4')
        : dimension === 'sessionDefaultChannelGroup' ? ga4Row('Organic Search', '300', '210', '0.7', '9')
        : ga4Row(null, '1483', '1020', '0.6877', '31')],
    });
  }) as typeof fetch;
}

describe('Google figures', () => {
  let connected: Tenant;
  const realFetch = globalThis.fetch;
  const mutableEnv = env as unknown as Record<string, unknown>;
  const savedEnv = { id: mutableEnv.googleClientId, secret: mutableEnv.googleClientSecret };

  before(async () => {
    installGoogle();
    connected = await makeTenant('gsc');
    await insertReturning(googleConnections, {
      storeId: connected.storeId,
      accessTokenEncrypted: encryptToken('qa-access'),
      refreshTokenEncrypted: encryptToken('qa-refresh'),
      accessTokenExpiresAt: new Date(Date.now() + 3_600_000),
      scope: 'https://www.googleapis.com/auth/webmasters.readonly https://www.googleapis.com/auth/analytics.readonly',
      siteUrl: 'sc-domain:qa.example',
      ga4PropertyId: '123456789',
    });
    for (const provider of ['search-console', 'analytics']) {
      await insertReturning(integrations, { storeId: connected.storeId, provider, status: 'connected' });
    }
  });
  after(() => {
    globalThis.fetch = realFetch;
    mutableEnv.googleClientId = savedEnv.id;
    mutableEnv.googleClientSecret = savedEnv.secret;
  });

  it('reports Search Console totals, queries and pages exactly as Google gave them', async () => {
    mode = 'traffic';
    const reply = await call('/api/google/performance?days=28', { token: connected.token() });
    assert.equal(reply.status, 200, reply.text);
    const data = reply.json.data;
    assert.deepEqual(data.totals, { clicks: 412, impressions: 9800, ctr: 0.042, position: 14.3 });
    assert.deepEqual(data.topQueries, [{ key: 'grey fabric sofa', clicks: 31, impressions: 640, ctr: 0.048, position: 7.2 }]);
    assert.deepEqual(data.topPages, [{ key: 'https://shop.qa.example/products/sofa', clicks: 90, impressions: 2100, ctr: 0.043, position: 9.5 }]);
    assert.equal(data.siteUrl, 'sc-domain:qa.example');
  });

  it('reports Analytics totals, pages and channels exactly as Google gave them', async () => {
    mode = 'traffic';
    const reply = await call('/api/google/ga4/performance?days=28', { token: connected.token() });
    assert.equal(reply.status, 200, reply.text);
    const data = reply.json.data;
    assert.deepEqual(data.totals, { sessions: 1483, engagedSessions: 1020, engagementRate: 0.6877, conversions: 31 });
    assert.deepEqual(data.topLandingPages, [{ key: '/products/sofa', sessions: 120, engagedSessions: 90, conversions: 4 }]);
    assert.deepEqual(data.topChannels, [{ key: 'Organic Search', sessions: 300, engagedSessions: 210, conversions: 9 }]);
  });

  it('says zero clicks and impressions, but no click-through rate or position, when Google has no data', async () => {
    mode = 'none';
    const reply = await call('/api/google/performance?days=28', { token: connected.token() });
    assert.equal(reply.status, 200, reply.text);
    assert.deepEqual(reply.json.data.totals, { clicks: 0, impressions: 0, ctr: null, position: null });
    assert.deepEqual(reply.json.data.topQueries, []);
    assert.deepEqual(reply.json.data.topPages, []);
  });

  it('says zero sessions, but no engagement rate, when Analytics has no data', async () => {
    mode = 'none';
    const reply = await call('/api/google/ga4/performance?days=28', { token: connected.token() });
    assert.equal(reply.status, 200, reply.text);
    assert.deepEqual(reply.json.data.totals, { sessions: 0, engagedSessions: 0, engagementRate: null, conversions: 0 });
    assert.deepEqual(reply.json.data.topLandingPages, []);
    assert.deepEqual(reply.json.data.topChannels, []);
  });

  it('feeds the dashboard the same real clicks, and reads "no data" as a real zero', async () => {
    mode = 'traffic';
    const live = (await call('/api/dashboard/signals', { token: connected.token() })).json.data.searchTraffic;
    assert.equal(live.status, 'ready', JSON.stringify(live));
    assert.equal(live.data.clicks, 412);
    mode = 'none';
    const quiet = (await call('/api/dashboard/signals', { token: connected.token() })).json.data.searchTraffic;
    assert.equal(quiet.status, 'ready', JSON.stringify(quiet));
    assert.equal(quiet.data.clicks, 0);
  });
});
