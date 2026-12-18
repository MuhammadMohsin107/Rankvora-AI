// ─── Index coverage: saved whole or not at all, a lock only its owner gives back, a failed read is not an empty sitemap (npm test) ───
// Real services against a real (in-memory SQLite) database. The storefront and Google's URL Inspection API exist
// only in this file: nothing leaves the machine.
//
// What these protect:
//   · A check is several documents written one after another. A failure part-way used to leave the old summary
//     beside page groups from two different listings, and the screen showed that mixture as if it were a result.
//   · The lock was deleted unconditionally when a request finished, so a request whose lock had run out deleted
//     the lock a NEWER request had taken, and a third request could then run beside it.
//   · A sitemap that could not be read (a dropped connection, a 503) was reported as an empty one.

import assert from 'node:assert/strict';
import { after, afterEach, beforeEach, describe, it, mock } from 'node:test';
import { eq } from 'drizzle-orm';

await import('./helpers/database.js');
const { db, runWithDatabase } = await import('../db/client.js');
const { insertReturning } = await import('../db/returning.js');
const { googleConnections, pageSettings, stores, users } = await import('../db/schema.js');
const { encryptToken } = await import('../lib/crypto.js');
const coverage = await import('../services/index-coverage.service.js');
const { deleteDocument, readDocument, writeDocument } = await import('../services/store-document.service.js');

const ORIGIN = 'https://shop.example';
const INSPECTION = 'https://searchconsole.googleapis.com/v1/urlInspection/index:inspect';
const LOCK = 'index-coverage:lock';

interface Hold { reached: () => void; gate: Promise<void> }

interface World {
  /** Child sitemaps by file name; null is a file the store answers 404 for. */
  children: Record<string, string[] | null>;
  /** What /sitemap.xml answers. May throw, as a dropped connection does. */
  root: () => Response;
  /** Requests for /sitemap.xml to hold open, one each, in the order they arrive. */
  holds: Hold[];
}

let world: World;

const pages = (count: number, kind = 'products') => Array.from({ length: count }, (_, index) => `${ORIGIN}/${kind}/p${index}`);
const urlset = (urls: string[]) => `<?xml version="1.0"?><urlset>${urls.map((url) => `<url><loc>${url}</loc></url>`).join('')}</urlset>`;
const sitemapIndex = () => `<?xml version="1.0"?><sitemapindex>${Object.keys(world.children).map((name) => `<sitemap><loc>${ORIGIN}/${name}</loc></sitemap>`).join('')}</sitemapindex>`;

const realFetch = globalThis.fetch;
globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = String(input instanceof Request ? input.url : input);
  if (url === `${ORIGIN}/sitemap.xml`) {
    const hold = world.holds.shift();
    if (hold) {
      hold.reached();
      await hold.gate;
    }
    return world.root();
  }
  if (url.startsWith(`${ORIGIN}/`)) {
    const child = world.children[url.slice(ORIGIN.length + 1)];
    return child ? new Response(urlset(child)) : new Response('missing', { status: 404 });
  }
  if (url === INSPECTION) {
    const { inspectionUrl } = JSON.parse(String(init?.body)) as { inspectionUrl: string };
    return new Response(JSON.stringify({
      inspectionResult: {
        inspectionResultLink: 'https://search.google.com/search-console/inspect?x=1',
        indexStatusResult: { verdict: 'PASS', coverageState: 'Submitted and indexed', robotsTxtState: 'ALLOWED', googleCanonical: inspectionUrl },
      },
    }));
  }
  throw new Error(`No test may call ${url}`);
}) as typeof fetch;

beforeEach(() => {
  world = {
    children: { 'sitemap_products_1.xml': pages(30), 'sitemap_pages_1.xml': pages(3, 'pages') },
    root: () => new Response(sitemapIndex()),
    holds: [],
  };
});
afterEach(() => { mock.restoreAll(); });
after(() => { globalThis.fetch = realFetch; });

/** Holds the next request for /sitemap.xml open until `open()` is called; `reached` settles once it is being held. */
function holdNextSitemapRead() {
  let reachedIt!: () => void;
  let open!: () => void;
  const reached = new Promise<void>((resolve) => { reachedIt = resolve; });
  const gate = new Promise<void>((resolve) => { open = resolve; });
  world.holds.push({ reached: reachedIt, gate });
  return { reached, open };
}

let counter = 0;

async function fixture() {
  counter += 1;
  const user = await insertReturning(users, { fullName: 'Test', email: `integrity${counter}@example.com` });
  const store = await insertReturning(stores, {
    ownerId: user.id, workspaceName: 'W', name: `Store ${counter}`, url: ORIGIN, platform: 'Shopify',
    industry: 'x', country: 'PK', timezone: 'UTC', currency: 'PKR',
  });
  await db.insert(googleConnections).values({
    storeId: store.id,
    siteUrl: 'sc-domain:shop.example',
    accessTokenEncrypted: encryptToken('google-token'),
    accessTokenExpiresAt: new Date(Date.now() + 60 * 60 * 1000),
    scope: 'https://www.googleapis.com/auth/webmasters.readonly',
  });
  return store.id;
}

const refusedWith = (code: string) => (error: unknown) => (error as { code?: string }).code === code;
const LONG_AGO = () => new Date(Date.now() - 60 * 60 * 1000).toISOString();

/**
 * A database in which the Nth write of a document whose name `failsOn` accepts throws, as a failing D1
 * call would. Everything else goes to the real database. Use it with runWithDatabase().
 */
function failingWrite(failsOn: (slug: string) => boolean, nth: number) {
  // Captured here, outside any run, where `db` still points at the real database.
  const real = { select: db.select, insert: db.insert, update: db.update, delete: db.delete, run: db.run, batch: db.batch };
  let seen = 0;
  const insert = (table: unknown) => {
    const builder = (real.insert as (table: unknown) => { values: (row: { slug?: string }) => unknown })(table);
    const values = builder.values.bind(builder);
    builder.values = (row) => {
      if (typeof row.slug === 'string' && failsOn(row.slug) && (seen += 1) === nth) throw new Error('D1_ERROR: simulated write failure');
      return values(row);
    };
    return builder;
  };
  return { database: { ...real, insert } as never, writes: () => seen };
}

const isGroup = (slug: string) => slug.startsWith('sys:index-coverage:pages:');

async function savedGroups(storeId: number): Promise<number> {
  const rows = await db.select({ slug: pageSettings.slug }).from(pageSettings).where(eq(pageSettings.storeId, storeId));
  return rows.filter((row) => isGroup(row.slug)).length;
}

/** The warning lines this service wrote while the test ran (not those of the sitemap reader it calls). */
function captureWarnings(): () => string[] {
  const warn = mock.method(console, 'warn', () => undefined);
  // This module's own lines, and the shared lock's (store-document.service.ts withClaim), which it logs under its own name.
  return () => warn.mock.calls.map((call) => String(call.arguments[0])).filter((line) => line.startsWith('[scorelo-index-coverage]') || /claim could not be given back/.test(line));
}

const LARGE = coverage.PAGES_PER_DOCUMENT + 45;

describe('a check is saved whole or not at all', () => {
  /** A saved check of two groups with some pages already answered, and what the screen shows for it. */
  async function savedCheck() {
    const storeId = await fixture();
    world.children = { 'sitemap_products_1.xml': pages(LARGE) };
    await coverage.startIndexCheck(storeId, ORIGIN);
    await coverage.runIndexBatch(storeId);
    const view = await coverage.getIndexCoverage(storeId, { pageSize: 100 });
    assert.equal(view.check!.pages, LARGE);
    assert.equal(view.check!.counts.indexed, coverage.BATCH_SIZE, 'some pages are answered, so a mixture could lose them');
    // The store's sitemap has changed since: one page left and a new one arrived.
    world.children = { 'sitemap_products_1.xml': [...pages(LARGE - 1), `${ORIGIN}/products/brand-new`] };
    return { storeId, view };
  }

  it('shows the earlier check, exactly as it was, when saving the next listing fails after some of its pages were written', async () => {
    const { storeId, view } = await savedCheck();
    const failing = failingWrite(isGroup, 2);

    await assert.rejects(runWithDatabase(failing.database, () => coverage.startIndexCheck(storeId, ORIGIN)), /simulated write failure/);
    assert.equal(failing.writes(), 2, 'the first group was written and the second is where it failed');

    assert.deepEqual(await coverage.getIndexCoverage(storeId, { pageSize: 100 }), view);
    assert.equal(await savedGroups(storeId), 2, 'what the failed listing wrote was taken away again');

    // And the check carries on from where it was.
    const next = await coverage.runIndexBatch(storeId);
    assert.deepEqual([next.checked, next.finished], [coverage.BATCH_SIZE, false]);
  });

  it('does the same when the summary that makes a listing the check cannot be written', async () => {
    const { storeId, view } = await savedCheck();
    const failing = failingWrite((slug) => slug === 'sys:index-coverage', 1);

    await assert.rejects(runWithDatabase(failing.database, () => coverage.startIndexCheck(storeId, ORIGIN)), /simulated write failure/);

    assert.deepEqual(await coverage.getIndexCoverage(storeId, { pageSize: 100 }), view);
    assert.equal(await savedGroups(storeId), 2);
  });

  it('starts again from the earlier answers once the failure has passed', async () => {
    const { storeId } = await savedCheck();
    const failing = failingWrite(isGroup, 2);
    await assert.rejects(runWithDatabase(failing.database, () => coverage.startIndexCheck(storeId, ORIGIN)));

    await coverage.startIndexCheck(storeId, ORIGIN);
    const view = await coverage.getIndexCoverage(storeId, { pageSize: 100 });
    assert.equal(view.check!.pages, LARGE);
    assert.equal(view.check!.counts.indexed, coverage.BATCH_SIZE, 'the answers already given are kept');
    assert.equal(view.results.total, LARGE);
    assert.equal(view.check!.run!.remaining, LARGE);
    assert.equal(await savedGroups(storeId), 2);
  });

  it('shows no check, and keeps nothing, when the very first listing fails part-way', async () => {
    const storeId = await fixture();
    world.children = { 'sitemap_products_1.xml': pages(LARGE) };
    const failing = failingWrite(isGroup, 2);

    await assert.rejects(runWithDatabase(failing.database, () => coverage.startIndexCheck(storeId, ORIGIN)), /simulated write failure/);

    const view = await coverage.getIndexCoverage(storeId);
    assert.equal(view.check, null);
    assert.deepEqual(view.results.items, []);
    assert.equal(await savedGroups(storeId), 0, 'the one group that was written was taken away again');
  });

  it('shows nothing, rather than what is left, when a group is missing or belongs to another listing', async () => {
    const storeId = await fixture();
    world.children = { 'sitemap_products_1.xml': pages(LARGE) };
    await coverage.startIndexCheck(storeId, ORIGIN);
    const summary = (await readDocument<{ generation: string }>(storeId, 'index-coverage'))!;
    const group = (index: number) => `index-coverage:pages:${summary.generation}:${index}`;

    // A group written by some other listing.
    await writeDocument(storeId, group(0), { generation: 'another-listing', pages: [] });
    const foreign = await coverage.getIndexCoverage(storeId);
    assert.equal(foreign.check, null);
    assert.equal(foreign.results.total, 0);
    await assert.rejects(coverage.runIndexBatch(storeId), refusedWith('CHECK_INCOMPLETE'));
    await assert.rejects(coverage.recheckPages(storeId, 'unanswered'), refusedWith('CHECK_INCOMPLETE'));
    await assert.rejects(coverage.exportIndexCoverageCsv(storeId, {}), refusedWith('CHECK_INCOMPLETE'));

    // Starting the check again puts it right.
    await coverage.startIndexCheck(storeId, ORIGIN);
    assert.equal((await coverage.getIndexCoverage(storeId)).check!.pages, LARGE);

    // A group that is gone altogether.
    const repaired = (await readDocument<{ generation: string }>(storeId, 'index-coverage'))!;
    await deleteDocument(storeId, `index-coverage:pages:${repaired.generation}:1`);
    assert.equal((await coverage.getIndexCoverage(storeId)).check, null);
  });

  it('still reads, carries on with, and then replaces a check saved before listings had a generation', async () => {
    const storeId = await fixture();
    const [answered, notIndexed, waiting] = pages(3);
    const at = '2026-12-01T10:00:00.000Z';
    await writeDocument(storeId, 'index-coverage', {
      siteUrl: 'sc-domain:shop.example', listedAt: at, sitemapUrlCount: 3, outsideProperty: 0, notes: [],
      groups: [{ total: 3, due: 1, indexed: 1, notIndexed: 1, unanswered: 0, pending: 1 }],
      run: { kind: 'all', startedAt: at, total: 3, done: 2, failed: 0 },
      history: [], usage: [],
    });
    await writeDocument(storeId, 'index-coverage:pages:0', {
      pages: [
        { url: answered, status: 'indexed', checkedAt: at, reason: 'Submitted and indexed' },
        { url: notIndexed, status: 'not-indexed', checkedAt: at, reason: 'Crawled - currently not indexed' },
        { url: waiting, status: 'pending', due: true },
      ],
    });

    const old = await coverage.getIndexCoverage(storeId, { pageSize: 100 });
    assert.deepEqual(old.check!.counts, { indexed: 1, notIndexed: 1, unanswered: 0, pending: 1 });
    assert.equal(old.results.total, 3);

    assert.equal((await coverage.runIndexBatch(storeId)).checked, 1);
    assert.equal((await coverage.getIndexCoverage(storeId)).check!.counts.indexed, 2);

    world.children = { 'sitemap_products_1.xml': [answered, notIndexed, waiting] };
    await coverage.startIndexCheck(storeId, ORIGIN);
    const renewed = await coverage.getIndexCoverage(storeId);
    assert.deepEqual(renewed.check!.counts, { indexed: 2, notIndexed: 1, unanswered: 0, pending: 0 });
    assert.equal(await readDocument(storeId, 'index-coverage:pages:0'), null, 'the group under the old name is removed');
  });
});

describe('the check lock', () => {
  it('is never given back by a request whose own lock had run out', async () => {
    const storeId = await fixture();

    // Request A is slow: it is still reading the sitemap when its lock runs out.
    const holdA = holdNextSitemapRead();
    const requestA = coverage.startIndexCheck(storeId, ORIGIN);
    // Racing the request itself, so a request that is refused outright fails the test instead of waiting for ever.
    await Promise.race([holdA.reached, requestA]);
    const held = (await readDocument<Record<string, unknown>>(storeId, LOCK))!;
    await writeDocument(storeId, LOCK, { ...held, at: LONG_AGO() });

    // Request B finds the lock stale and takes it over. It, too, is still working.
    const holdB = holdNextSitemapRead();
    const requestB = coverage.startIndexCheck(storeId, ORIGIN);
    try {
      await Promise.race([holdB.reached, requestB]);

      // A finishes first. Its lock is no longer the one in place, so it must leave B's alone.
      holdA.open();
      await requestA;
      await assert.rejects(coverage.runIndexBatch(storeId), refusedWith('CHECK_BUSY'), 'B still holds the lock, so a third request is refused');

      // B finishes and gives its own lock back, so the next request may go ahead.
      holdB.open();
      await requestB;
      await assert.doesNotReject(coverage.runIndexBatch(storeId));
    } finally {
      // Whatever happened above, nothing is left waiting on a gate.
      holdA.open();
      holdB.open();
      await Promise.allSettled([requestA, requestB]);
    }
  });

  it('is given back when the work is done and when it fails', async () => {
    const storeId = await fixture();
    await coverage.startIndexCheck(storeId, ORIGIN);
    await assert.doesNotReject(coverage.runIndexBatch(storeId));

    world.root = () => new Response('unavailable', { status: 503 });
    await assert.rejects(coverage.startIndexCheck(storeId, ORIGIN), refusedWith('SITEMAP_UNREADABLE'));
    await assert.doesNotReject(coverage.runIndexBatch(storeId));
  });

  it('does not turn finished work into an error when it cannot be given back', async () => {
    const storeId = await fixture();
    const warnings = captureWarnings();
    const real = { select: db.select, insert: db.insert, run: db.run };
    const refusing = () => { throw new Error('D1_ERROR: simulated'); };
    const failing = { ...real, update: refusing, delete: refusing } as never;

    assert.deepEqual(await runWithDatabase(failing, () => coverage.startIndexCheck(storeId, ORIGIN)), { pages: 33 });
    assert.match(warnings().join('\n'), /could not be given back/);
    // It expires by itself, so the check is not stuck for ever; until then another request is turned away.
    await assert.rejects(coverage.runIndexBatch(storeId), refusedWith('CHECK_BUSY'));
  });
});

describe('a sitemap that could not be read', () => {
  const failures: Array<[string, () => Response, RegExp]> = [
    ['the store answers 503', () => new Response('unavailable', { status: 503 }), /HTTP 503/],
    ['the store answers 429 (asked too often)', () => new Response('slow down', { status: 429 }), /HTTP 429/],
    ['the connection drops', () => { throw new TypeError('fetch failed'); }, /request failed/],
    ['the store does not answer in time', () => { throw Object.assign(new Error('timed out'), { name: 'TimeoutError' }); }, /did not answer in time/],
  ];

  for (const [name, root, why] of failures) {
    it(`is not reported as an empty one when ${name}`, async () => {
      const storeId = await fixture();
      const warnings = captureWarnings();
      world.root = root;

      await assert.rejects(coverage.startIndexCheck(storeId, ORIGIN), (error: unknown) => {
        const refused = error as { statusCode: number; code: string; message: string };
        assert.equal(refused.code, 'SITEMAP_UNREADABLE');
        assert.equal(refused.statusCode, 502);
        assert.equal(refused.message, 'We could not read your sitemap right now. Try again in a moment.');
        return true;
      });

      const lines = warnings();
      assert.equal(lines.length, 1, 'one line says why');
      assert.match(lines[0]!, why);
      assert.ok(!lines[0]!.includes('sitemap.xml') && !lines[0]!.includes('?'), 'no address or query string in the log');
      assert.equal((await coverage.getIndexCoverage(storeId)).check, null, 'nothing was saved');
    });
  }

  it('is reported as unreadable when every sitemap file it lists fails, and the log says how many', async () => {
    const storeId = await fixture();
    const warnings = captureWarnings();
    world.children = { 'sitemap_products_1.xml': null, 'sitemap_pages_1.xml': null };

    await assert.rejects(coverage.startIndexCheck(storeId, ORIGIN), refusedWith('SITEMAP_UNREADABLE'));
    assert.match(warnings().join('\n'), /2 of the sitemaps listed in \/sitemap\.xml could not be read/);
  });

  it('leaves the saved check as it was', async () => {
    const storeId = await fixture();
    await coverage.startIndexCheck(storeId, ORIGIN);
    const view = await coverage.getIndexCoverage(storeId, { pageSize: 100 });

    world.root = () => new Response('unavailable', { status: 503 });
    await assert.rejects(coverage.startIndexCheck(storeId, ORIGIN), refusedWith('SITEMAP_UNREADABLE'));
    assert.deepEqual(await coverage.getIndexCoverage(storeId, { pageSize: 100 }), view);
  });

  it('is still reported as empty when it was read and lists nothing', async () => {
    const warnings = captureWarnings();
    const empty = [
      ['a sitemap with no pages in it', () => new Response('<?xml version="1.0"?><urlset></urlset>')],
      ['a web page where the sitemap should be (a password page answers 200)', () => new Response('<html><body>Enter store password</body></html>')],
    ] as const;
    for (const [, root] of empty) {
      world.root = root;
      await assert.rejects(coverage.startIndexCheck(await fixture(), ORIGIN), (error: unknown) => {
        assert.equal((error as { statusCode: number }).statusCode, 422);
        return refusedWith('SITEMAP_EMPTY')(error);
      });
    }

    world.root = () => new Response(sitemapIndex());
    world.children = { 'sitemap_products_1.xml': [] };
    await assert.rejects(coverage.startIndexCheck(await fixture(), ORIGIN), refusedWith('SITEMAP_EMPTY'));
    assert.deepEqual(warnings(), [], 'an empty sitemap is not a failure, so nothing is logged as one');
  });

  it('is reported as empty, not as "try again", when the store says there is no sitemap there (404 or 410)', async () => {
    const warnings = captureWarnings();
    for (const status of [404, 410]) {
      world.root = () => new Response('missing', { status });
      await assert.rejects(coverage.startIndexCheck(await fixture(), ORIGIN), (error: unknown) => {
        const refused = error as { statusCode: number; message: string };
        assert.equal(refused.statusCode, 422, `HTTP ${status}`);
        assert.match(refused.message, /sitemap\.xml returns XML/);
        return refusedWith('SITEMAP_EMPTY')(error);
      });
    }
    assert.deepEqual(warnings(), [], 'an answer that says "no sitemap" is not a failure to read one');
  });
});
