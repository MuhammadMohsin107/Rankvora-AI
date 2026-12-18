// ─── Google index coverage: every sitemap page, in batches (npm test) ───
// Real services against a real (in-memory SQLite) database. The storefront sitemap and Google's URL
// Inspection API exist only in this file: nothing leaves the machine, and every inspection asked for is
// recorded, so a test can say exactly what quota would have been spent.

import assert from 'node:assert/strict';
import { after, beforeEach, describe, it } from 'node:test';

await import('./helpers/database.js');
const { db } = await import('../db/client.js');
const { insertReturning } = await import('../db/returning.js');
const { googleConnections, stores, users } = await import('../db/schema.js');
const { encryptToken } = await import('../lib/crypto.js');
const coverage = await import('../services/index-coverage.service.js');
const { writeDocument, claimDocument } = await import('../services/store-document.service.js');
const { indexCoverageQuerySchema, indexRecheckSchema } = await import('../schemas/index-coverage.schema.js');

const ORIGIN = 'https://shop.example';

interface World {
  /** Child sitemaps by file name. */
  sitemaps: Record<string, string[] | null>;
  /** What Google says about a path. */
  states: Record<string, string>;
  /** Paths Google does not answer for. */
  silent: Set<string>;
  /** Set to make every inspection from the Nth onwards fail with this status. */
  failFrom: { after: number; status: number } | null;
  inspected: string[];
}

let world: World;

const pages = (count: number, kind = 'products') => Array.from({ length: count }, (_, index) => `${ORIGIN}/${kind}/p${index}`);
const urlset = (urls: string[]) => `<?xml version="1.0"?><urlset>${urls.map((url) => `<url><loc>${url}</loc></url>`).join('')}</urlset>`;

const realFetch = globalThis.fetch;
globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = String(input instanceof Request ? input.url : input);
  if (url === `${ORIGIN}/sitemap.xml`) {
    const children = Object.keys(world.sitemaps).map((name) => `<sitemap><loc>${ORIGIN}/${name}</loc></sitemap>`).join('');
    return new Response(`<?xml version="1.0"?><sitemapindex>${children}</sitemapindex>`);
  }
  if (url.startsWith(`${ORIGIN}/`)) {
    const child = world.sitemaps[url.slice(ORIGIN.length + 1)];
    return child ? new Response(urlset(child)) : new Response('missing', { status: 404 });
  }
  if (url === 'https://searchconsole.googleapis.com/v1/urlInspection/index:inspect') {
    const { inspectionUrl } = JSON.parse(String(init?.body)) as { inspectionUrl: string };
    world.inspected.push(inspectionUrl);
    if (world.failFrom && world.inspected.length > world.failFrom.after) return new Response('{}', { status: world.failFrom.status });
    const path = new URL(inspectionUrl).pathname;
    if (world.silent.has(path)) throw new TypeError('fetch failed');
    const coverageState = world.states[path] ?? 'Submitted and indexed';
    return new Response(JSON.stringify({
      inspectionResult: {
        inspectionResultLink: 'https://search.google.com/search-console/inspect?x=1',
        indexStatusResult: { verdict: 'PASS', coverageState, robotsTxtState: 'ALLOWED', lastCrawlTime: '2026-12-01T10:00:00Z', googleCanonical: inspectionUrl },
      },
    }));
  }
  throw new Error(`No test may call ${url}`);
}) as typeof fetch;

after(() => { globalThis.fetch = realFetch; });
beforeEach(() => {
  world = { sitemaps: { 'sitemap_products_1.xml': pages(30), 'sitemap_pages_1.xml': pages(3, 'pages') }, states: {}, silent: new Set(), failFrom: null, inspected: [] };
});

let counter = 0;

async function fixture(options: { siteUrl?: string | null; connected?: boolean } = {}) {
  counter += 1;
  const user = await insertReturning(users, { fullName: 'Test', email: `coverage${counter}@example.com` });
  const store = await insertReturning(stores, {
    ownerId: user.id, workspaceName: 'W', name: `Store ${counter}`, url: ORIGIN, platform: 'Shopify',
    industry: 'x', country: 'PK', timezone: 'UTC', currency: 'PKR',
  });
  if (options.connected !== false) {
    await db.insert(googleConnections).values({
      storeId: store.id,
      siteUrl: options.siteUrl === undefined ? 'sc-domain:shop.example' : options.siteUrl,
      accessTokenEncrypted: encryptToken('google-token'),
      accessTokenExpiresAt: new Date(Date.now() + 60 * 60 * 1000),
      scope: 'https://www.googleapis.com/auth/webmasters.readonly',
    });
  }
  return store.id;
}

const refusedWith = (code: string) => (error: unknown) => (error as { code?: string }).code === code;

async function runToEnd(storeId: number) {
  let outcome = await coverage.runIndexBatch(storeId);
  while (!outcome.finished && !outcome.stopped) outcome = await coverage.runIndexBatch(storeId);
  return outcome;
}

describe('starting a check', () => {
  it('needs Google connected and a property chosen, and asks Google nothing', async () => {
    const none = await fixture({ connected: false });
    await assert.rejects(coverage.startIndexCheck(none, ORIGIN), refusedWith('GOOGLE_NOT_CONNECTED'));
    await assert.rejects(coverage.startIndexCheck(await fixture({ siteUrl: null }), ORIGIN), refusedWith('GSC_SITE_NOT_SELECTED'));
    const view = await coverage.getIndexCoverage(none);
    assert.equal(view.connection.connected, false);
    assert.equal(view.check, null);
    assert.equal(world.inspected.length, 0);
  });

  it('queues every page of every sitemap, without asking Google about any of them yet', async () => {
    const storeId = await fixture();
    assert.deepEqual(await coverage.startIndexCheck(storeId, ORIGIN), { pages: 33 });
    const view = await coverage.getIndexCoverage(storeId, { pageSize: 100 });
    assert.deepEqual(view.check!.counts, { indexed: 0, notIndexed: 0, unanswered: 0, pending: 33 });
    assert.equal(view.check!.run!.remaining, 33);
    assert.equal(view.results.total, 33);
    assert.equal(world.inspected.length, 0);
    assert.equal(view.quota.used, 0);
  });

  it('refuses a property that does not cover the storefront, rather than spending calls on refusals', async () => {
    const storeId = await fixture({ siteUrl: 'sc-domain:somewhere-else.example' });
    await assert.rejects(coverage.startIndexCheck(storeId, ORIGIN), refusedWith('PROPERTY_MISMATCH'));
    assert.equal(world.inspected.length, 0);
  });

  it('says when there is no sitemap to read, and names a part of it that could not be read', async () => {
    const storeId = await fixture();
    // The one file the index lists cannot be read, so the pages it should hold are missing: that is not an empty sitemap.
    world.sitemaps = { 'sitemap_products_1.xml': null };
    await assert.rejects(coverage.startIndexCheck(storeId, ORIGIN), refusedWith('SITEMAP_UNREADABLE'));

    // A file that was read and lists no pages is empty.
    world.sitemaps = { 'sitemap_products_1.xml': [] };
    await assert.rejects(coverage.startIndexCheck(storeId, ORIGIN), refusedWith('SITEMAP_EMPTY'));

    world.sitemaps = { 'sitemap_products_1.xml': pages(2), 'sitemap_blogs_1.xml': null };
    await coverage.startIndexCheck(storeId, ORIGIN);
    assert.match((await coverage.getIndexCoverage(storeId)).check!.notes.join(' '), /1 of the sitemaps/);
  });
});

describe('checking in batches', () => {
  it('asks about a few pages at a time until each has been asked about exactly once', async () => {
    const storeId = await fixture();
    await coverage.startIndexCheck(storeId, ORIGIN);

    const first = await coverage.runIndexBatch(storeId);
    assert.deepEqual([first.checked, first.done, first.total, first.remaining, first.finished], [coverage.BATCH_SIZE, 20, 33, 13, false]);
    assert.equal(world.inspected.length, 20);

    const second = await coverage.runIndexBatch(storeId);
    assert.deepEqual([second.checked, second.done, second.remaining, second.finished], [13, 33, 0, true]);
    assert.equal(world.inspected.length, 33);
    assert.equal(new Set(world.inspected).size, 33);

    const view = await coverage.getIndexCoverage(storeId);
    assert.equal(view.check!.counts.indexed, 33);
    assert.equal(view.check!.run, null);
    assert.equal(view.quota.used, 33);
    assert.deepEqual(view.check!.history.map((run) => [run.kind, run.checked, run.indexed]), [['all', 33, 33]]);

    // Nothing is left, so another call asks Google nothing.
    const idle = await coverage.runIndexBatch(storeId);
    assert.deepEqual([idle.checked, idle.finished], [0, true]);
    assert.equal(world.inspected.length, 33);
  });

  it('keeps Google’s reason, lists problems first, and filters by status, reason and address', async () => {
    const storeId = await fixture();
    world.states['/products/p1'] = 'Crawled - currently not indexed';
    world.states['/products/p2'] = 'Discovered - currently not indexed';
    world.states['/pages/p0'] = 'Crawled - currently not indexed';
    await coverage.startIndexCheck(storeId, ORIGIN);
    await runToEnd(storeId);

    const view = await coverage.getIndexCoverage(storeId, { pageSize: 5 });
    assert.deepEqual([view.check!.counts.indexed, view.check!.counts.notIndexed], [30, 3]);
    assert.deepEqual(view.results.items.slice(0, 3).map((item) => item.status), ['not-indexed', 'not-indexed', 'not-indexed']);
    assert.equal(view.check!.reasons.find((entry) => entry.reason === 'Crawled - currently not indexed')!.count, 2);

    const crawled = await coverage.getIndexCoverage(storeId, { reason: 'Crawled - currently not indexed' });
    assert.equal(crawled.results.total, 2);
    const searched = await coverage.getIndexCoverage(storeId, { filter: 'not-indexed', search: '/PAGES/' });
    assert.deepEqual(searched.results.items.map((item) => item.url), [`${ORIGIN}/pages/p0`]);
    assert.equal(searched.results.items[0]!.googleCanonical, `${ORIGIN}/pages/p0`);
    // The counts describe the whole check, whatever the list is filtered to.
    assert.equal(searched.check!.counts.indexed, 30);

    const last = await coverage.getIndexCoverage(storeId, { page: 99, pageSize: 10 });
    assert.deepEqual([last.results.page, last.results.items.length], [4, 3]);
  });

  it('records a page Google did not answer for as unanswered, never as not indexed', async () => {
    const storeId = await fixture();
    world.silent.add('/products/p4');
    await coverage.startIndexCheck(storeId, ORIGIN);
    await runToEnd(storeId);

    const view = await coverage.getIndexCoverage(storeId, { filter: 'unanswered' });
    assert.deepEqual([view.check!.counts.unanswered, view.check!.counts.notIndexed, view.check!.counts.indexed], [1, 0, 32]);
    assert.match(view.results.items[0]!.error!, /did not answer/);
    assert.equal(view.check!.history[0]!.failed, 1);
  });

  it('stops asking when Google reports its limit, and keeps the page queued', async () => {
    const storeId = await fixture();
    await coverage.startIndexCheck(storeId, ORIGIN);
    world.failFrom = { after: 7, status: 429 };

    const outcome = await coverage.runIndexBatch(storeId);
    assert.equal(outcome.stopped, 'google-limit');
    assert.equal(outcome.checked, 7);
    assert.equal(outcome.remaining, 26);
    // Calls already in flight finish; no more are started.
    assert.ok(world.inspected.length <= 12, `asked ${world.inspected.length} times`);

    const view = await coverage.getIndexCoverage(storeId);
    assert.deepEqual([view.check!.counts.indexed, view.check!.counts.pending, view.check!.counts.notIndexed], [7, 26, 0]);

    world.failFrom = null;
    assert.equal((await runToEnd(storeId)).finished, true);
    assert.equal((await coverage.getIndexCoverage(storeId)).check!.counts.indexed, 33);
  });

  it('keeps what was answered when the connection stops working part-way', async () => {
    const storeId = await fixture();
    await coverage.startIndexCheck(storeId, ORIGIN);
    world.failFrom = { after: 4, status: 401 };
    await assert.rejects(coverage.runIndexBatch(storeId), refusedWith('GOOGLE_REAUTH_REQUIRED'));
    const view = await coverage.getIndexCoverage(storeId);
    assert.equal(view.check!.counts.indexed, 4);
    assert.equal(view.check!.run!.remaining, 29);
  });

  it('stops at the daily allowance before Google has to refuse', async () => {
    const storeId = await fixture();
    await coverage.startIndexCheck(storeId, ORIGIN);
    await runToEnd(storeId);
    // As if the day's allowance had been used earlier.
    const { readDocument } = await import('../services/store-document.service.js');
    const summary = (await readDocument<{ usage: Array<[number, number]> }>(storeId, 'index-coverage'))!;
    summary.usage = [[Date.now() - 60 * 60 * 1000, coverage.DAILY_LIMIT - 5]];
    await writeDocument(storeId, 'index-coverage', summary);

    await coverage.recheckPages(storeId, 'selected', pages(8));
    world.inspected = [];
    const five = await coverage.runIndexBatch(storeId);
    assert.equal(five.checked, 5);
    const stopped = await coverage.runIndexBatch(storeId);
    assert.equal(stopped.stopped, 'daily-limit');
    assert.equal(stopped.remaining, 3);
    assert.equal(world.inspected.length, 5);
  });

  it('waits when the per-minute allowance is used up', async () => {
    const storeId = await fixture();
    await coverage.startIndexCheck(storeId, ORIGIN);
    const { readDocument } = await import('../services/store-document.service.js');
    const summary = (await readDocument<{ usage: Array<[number, number]> }>(storeId, 'index-coverage'))!;
    summary.usage = [[Date.now() - 10_000, coverage.MINUTE_LIMIT]];
    await writeDocument(storeId, 'index-coverage', summary);

    const outcome = await coverage.runIndexBatch(storeId);
    assert.equal(outcome.stopped, null);
    assert.ok(outcome.retryAfterMs! > 40_000 && outcome.retryAfterMs! <= 50_000, String(outcome.retryAfterMs));
    assert.equal(world.inspected.length, 0);
  });

  it('refuses a second caller while one is running, so a page is not asked about twice', async () => {
    const storeId = await fixture();
    await coverage.startIndexCheck(storeId, ORIGIN);
    assert.equal(await claimDocument(storeId, 'index-coverage:lock', 60_000), true);
    await assert.rejects(coverage.runIndexBatch(storeId), refusedWith('CHECK_BUSY'));
    assert.equal(world.inspected.length, 0);
  });

  it('holds a large sitemap in several documents and still checks every page once', async () => {
    const storeId = await fixture();
    world.sitemaps = { 'sitemap_products_1.xml': pages(coverage.PAGES_PER_DOCUMENT + 45) };
    await coverage.startIndexCheck(storeId, ORIGIN);
    const total = coverage.PAGES_PER_DOCUMENT + 45;
    const outcome = await runToEnd(storeId);
    assert.equal(outcome.finished, true);
    assert.equal(new Set(world.inspected).size, total);
    assert.equal(world.inspected.length, total);
    assert.equal((await coverage.getIndexCoverage(storeId)).check!.counts.indexed, total);
  });
});

describe('checking again', () => {
  it('asks only about the pages chosen, and shows what moved', async () => {
    const storeId = await fixture();
    world.states['/products/p3'] = 'Crawled - currently not indexed';
    await coverage.startIndexCheck(storeId, ORIGIN);
    await runToEnd(storeId);

    world.inspected = [];
    world.states = {};
    assert.deepEqual(await coverage.recheckPages(storeId, 'not-indexed'), { queued: 1 });
    await runToEnd(storeId);
    assert.deepEqual(world.inspected, [`${ORIGIN}/products/p3`]);

    const view = await coverage.getIndexCoverage(storeId, { search: 'products/p3' });
    const page = view.results.items.find((item) => item.url === `${ORIGIN}/products/p3`)!;
    assert.equal(page.status, 'indexed');
    assert.equal(page.change, 'now-indexed');
    assert.deepEqual(page.changes.map((change) => change.status), ['indexed', 'not-indexed']);
    assert.deepEqual(view.check!.history.map((run) => run.kind), ['not-indexed', 'all']);

    await assert.rejects(coverage.recheckPages(storeId, 'not-indexed'), refusedWith('NOTHING_TO_CHECK'));
    await assert.rejects(coverage.recheckPages(storeId, 'selected', ['https://elsewhere.example/x']), refusedWith('NOTHING_TO_CHECK'));
  });

  it('keeps the earlier answers when the sitemap is read again, and drops pages that left it', async () => {
    const storeId = await fixture();
    world.states['/products/p1'] = 'Crawled - currently not indexed';
    await coverage.startIndexCheck(storeId, ORIGIN);
    await runToEnd(storeId);

    world.sitemaps = { 'sitemap_products_1.xml': [...pages(2), `${ORIGIN}/products/new`] };
    await coverage.startIndexCheck(storeId, ORIGIN);
    const view = await coverage.getIndexCoverage(storeId);
    assert.equal(view.check!.pages, 3);
    assert.deepEqual([view.check!.counts.indexed, view.check!.counts.notIndexed, view.check!.counts.pending], [1, 1, 1]);
    assert.equal(view.check!.run!.remaining, 3);
    assert.equal(view.check!.history.length, 1);
  });

  it('does not mix results from another Search Console property', async () => {
    const storeId = await fixture();
    await coverage.startIndexCheck(storeId, ORIGIN);
    await runToEnd(storeId);
    await db.update(googleConnections).set({ siteUrl: `${ORIGIN}/` });

    assert.equal((await coverage.getIndexCoverage(storeId)).check!.propertyChanged, true);
    await assert.rejects(coverage.runIndexBatch(storeId), refusedWith('PROPERTY_CHANGED'));
    await assert.rejects(coverage.recheckPages(storeId, 'not-indexed'), refusedWith('PROPERTY_CHANGED'));

    await coverage.startIndexCheck(storeId, ORIGIN);
    const view = await coverage.getIndexCoverage(storeId);
    assert.equal(view.check!.counts.indexed, 0);
    assert.equal(view.check!.history.length, 0);
    await db.update(googleConnections).set({ siteUrl: 'sc-domain:shop.example' });
  });
});

describe('export', () => {
  it('has a row for each page with Google’s reason, and respects the filter', async () => {
    const storeId = await fixture();
    world.states['/products/p1'] = 'Excluded by ‘noindex’ tag, not indexed';
    await assert.rejects(coverage.exportIndexCoverageCsv(storeId, {}), refusedWith('NO_CHECK'));
    await coverage.startIndexCheck(storeId, ORIGIN);
    await runToEnd(storeId);

    const all = await coverage.exportIndexCoverageCsv(storeId, {});
    assert.equal(all.csv.trim().split('\r\n').length, 34);
    assert.match(all.filename, /^rankvora-ai-index-coverage-\d{4}-\d{2}-\d{2}\.csv$/);

    const missing = await coverage.exportIndexCoverageCsv(storeId, { filter: 'not-indexed' });
    const rows = missing.csv.trim().split('\r\n');
    assert.equal(rows.length, 2);
    assert.ok(rows[1]!.startsWith(`${ORIGIN}/products/p1,Not indexed,"Excluded by ‘noindex’ tag, not indexed",`), rows[1]);
  });
});

describe('request shapes', () => {
  it('bounds what a browser may ask for', () => {
    assert.equal(indexCoverageQuerySchema.safeParse({ page: '2', pageSize: '100', filter: 'indexed' }).success, true);
    assert.equal(indexCoverageQuerySchema.safeParse({ pageSize: '1000' }).success, false);
    assert.equal(indexCoverageQuerySchema.safeParse({ filter: 'everything' }).success, false);
    assert.equal(indexRecheckSchema.safeParse({ scope: 'selected' }).success, false);
    assert.equal(indexRecheckSchema.safeParse({ scope: 'not-indexed' }).success, true);
    assert.equal(indexRecheckSchema.safeParse({ scope: 'all' }).success, false);
  });
});
