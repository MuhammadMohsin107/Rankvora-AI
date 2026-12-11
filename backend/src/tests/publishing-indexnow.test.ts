/**
 * IndexNow submission, against a storefront and an IndexNow endpoint that exist only in this file.
 * What is asserted is the promise the feature makes: nothing is sent before the key file answers, and
 * nothing is ever recorded as accepted that was not.
 */
import assert from 'node:assert/strict';
import { after, beforeEach, describe, it } from 'node:test';

await import('./helpers/database.js');
const { stores, users } = await import('../db/schema.js');
const { insertReturning } = await import('../db/returning.js');
const { setIndexNowKey } = await import('../services/ai-discovery.service.js');
const {
  changedSince,
  getIndexNowOverview,
  INDEXNOW_ENDPOINT,
  listSubmissions,
  normaliseSelected,
  previewSitemap,
  readIndexNowSettings,
  setIndexNowAutoSubmit,
  submitToIndexNow,
  submitToIndexNowAfterAnalysis,
  verifyKeyFile,
} = await import('../services/indexnow.service.js');

const KEY = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';

// ─── A storefront and an IndexNow endpoint ───────────────────────────

type Route = () => Response | Promise<Response>;

let routes: Map<string, Route>;
let replies: Route[];
let posts: Array<{ host: string; key: string; keyLocation: string; urlList: string[] }>;
let requested: string[];

const text = (body: string, status = 200, type = 'text/plain') => () => new Response(body, { status, headers: { 'Content-Type': type } });
const redirect = (location: string) => () => new Response(null, { status: 302, headers: { Location: location } });
const offline: Route = () => { throw new TypeError('fetch failed'); };

const realFetch = globalThis.fetch;
globalThis.fetch = (async (input: string | URL, init: RequestInit = {}) => {
  const url = String(input);
  if (url === INDEXNOW_ENDPOINT) {
    posts.push(JSON.parse(String(init.body)));
    const reply = replies.shift();
    assert.ok(reply, 'IndexNow was called more often than this test expected');
    return reply();
  }
  const route = routes.get(url);
  if (!route) throw new Error(`No test may call ${url}`);
  requested.push(url);
  return route();
}) as typeof fetch;
after(() => { globalThis.fetch = realFetch; });

beforeEach(() => {
  routes = new Map();
  replies = [];
  posts = [];
  requested = [];
});

// ─── Fixtures ────────────────────────────────────────────────────────

let counter = 0;

async function fixture(options: { key?: boolean } = {}) {
  counter += 1;
  const host = `shop${counter}.example.com`;
  const origin = `https://${host}`;
  const user = await insertReturning(users, { fullName: 'Test', email: `indexnow${counter}@example.com` });
  const store = await insertReturning(stores, {
    ownerId: user.id, workspaceName: 'W', name: `Store ${counter}`, url: origin, platform: 'Shopify',
    industry: 'x', country: 'PK', timezone: 'UTC', currency: 'PKR',
  });
  if (options.key !== false) await setIndexNowKey(store.id, KEY);
  return { storeId: store.id, userId: user.id, host, origin };
}

const entry = (loc: string, lastmod?: string) => `<url><loc>${loc}</loc>${lastmod ? `<lastmod>${lastmod}</lastmod>` : ''}</url>`;
const urlset = (entries: string) => `<?xml version="1.0" encoding="UTF-8"?><urlset>${entries}</urlset>`;

function publishStorefront(origin: string, entries: string) {
  routes.set(`${origin}/${KEY}.txt`, text(KEY));
  routes.set(`${origin}/sitemap.xml`, text(urlset(entries), 200, 'application/xml'));
}

const twoPages = (origin: string) => entry(`${origin}/products/mug`, '2020-01-01T00:00:00Z') + entry(`${origin}/pages/about`, '2020-01-02');

// ─── Pure parts ──────────────────────────────────────────────────────

describe('which pages count as changed', () => {
  it('compares lastmod with the last submission and counts the pages that carry no date', () => {
    const since = '2026-06-10T12:00:00.000Z';
    const result = changedSince(
      [
        { url: 'older', lastmod: '2026-06-09T00:00:00Z' },
        { url: 'newer', lastmod: '2026-06-11T00:00:00+00:00' },
        // A date with no time may be later that day than the submission was, so it is kept.
        { url: 'same-day', lastmod: '2026-06-10' },
        { url: 'undated', lastmod: null },
        { url: 'nonsense', lastmod: 'last Tuesday' },
      ],
      since,
    );
    assert.deepEqual(result, { urls: ['newer', 'same-day'], undated: 2 });
  });
});

describe('hand-picked addresses', () => {
  const storefront = { origin: 'https://shop.example.com', host: 'shop.example.com', shopDomain: null };

  it('accepts paths and full addresses, upgrades them to https and drops repeats', () => {
    assert.deepEqual(
      normaliseSelected(['/products/mug', 'shop.example.com/products/mug', 'http://shop.example.com/pages/about#team', '  '], storefront),
      ['https://shop.example.com/products/mug', 'https://shop.example.com/pages/about'],
    );
  });

  it('names an address that is not on the store instead of dropping it', () => {
    for (const foreign of ['https://other.example.com/a', '//other.example.com/a', 'https://me@shop.example.com/a']) {
      assert.throws(() => normaliseSelected(['/ok', foreign], storefront), (error: { code?: string; message: string }) => {
        assert.equal(error.code, 'INDEXNOW_URL_NOT_ON_STORE');
        assert.ok(error.message.includes(foreign));
        return true;
      });
    }
  });

  it('refuses an empty list and more than 500', () => {
    assert.throws(() => normaliseSelected(['  '], storefront), { code: 'INDEXNOW_NO_URLS' });
    assert.throws(() => normaliseSelected(Array.from({ length: 501 }, (_, i) => `/p/${i}`), storefront), { code: 'INDEXNOW_TOO_MANY_URLS' });
  });
});

describe('checking the key file', () => {
  const storefront = { origin: 'https://shop.example.com', host: 'shop.example.com', shopDomain: 'mugs.myshopify.com' };
  const address = `${storefront.origin}/${KEY}.txt`;
  const cdn = `https://cdn.shopify.com/s/files/1/files/${KEY}.txt`;

  const cases: Array<[string, () => void, string, boolean]> = [
    ['a file that returns the key', () => routes.set(address, text(`${KEY}\n`)), 'ok', true],
    ['no file', () => routes.set(address, text('Not found', 404, 'text/html')), 'missing', false],
    ['a theme page at that address', () => routes.set(address, text('<!doctype html><title>x</title>', 200, 'text/html')), 'html', false],
    ['another value in the file', () => routes.set(address, text('something-else')), 'mismatch', false],
    ['a server fault', () => routes.set(address, text('', 500)), 'http-error', false],
    ['the password page', () => {
      routes.set(address, redirect('/password'));
      routes.set(`${storefront.origin}/password`, text('<html></html>', 200, 'text/html'));
    }, 'password', false],
    ['a redirect to Shopify’s file host', () => {
      routes.set(address, redirect(cdn));
      routes.set(cdn, text(KEY));
    }, 'ok-redirect', true],
    ['a redirect to somebody else’s host', () => {
      routes.set(address, redirect('https://files.elsewhere.com/key.txt'));
      routes.set('https://files.elsewhere.com/key.txt', text(KEY));
    }, 'redirect-elsewhere', false],
    ['a request that fails', () => routes.set(address, offline), 'unreachable', false],
  ];

  for (const [name, set, verdict, usable] of cases) {
    it(`reports ${name} as ${verdict}`, async () => {
      set();
      const check = await verifyKeyFile(storefront, KEY);
      assert.deepEqual([check.verdict, check.usable], [verdict, usable]);
      assert.ok(check.explanation.length > 10);
    });
  }

  it('does not request a redirect that points into a private network', async () => {
    routes.set(address, redirect('http://169.254.169.254/latest'));
    const check = await verifyKeyFile(storefront, KEY);
    assert.deepEqual([check.verdict, requested], ['unreachable', [address]]);
  });
});

// ─── Submitting ──────────────────────────────────────────────────────

describe('submitting to IndexNow', () => {
  it('needs a saved key, and sends nothing without one', async () => {
    const { storeId } = await fixture({ key: false });
    await assert.rejects(submitToIndexNow(storeId, { mode: 'all' }), { code: 'INDEXNOW_NO_KEY' });
    assert.deepEqual([posts, await listSubmissions(storeId)], [[], []]);
  });

  it('sends nothing when the key file is not published, and records that', async () => {
    const { storeId, origin } = await fixture();
    routes.set(`${origin}/${KEY}.txt`, text('', 404));

    const result = await submitToIndexNow(storeId, { mode: 'all' });

    assert.deepEqual([result.outcome, result.httpStatus, result.keyFile?.verdict], ['not-sent', null, 'missing']);
    assert.match(result.explanation, /Nothing was sent/);
    assert.equal(posts.length, 0);
    assert.equal((await listSubmissions(storeId))[0]!.id, result.id);
    assert.equal((await readIndexNowSettings(storeId)).baselineAt, null);
  });

  it('submits the sitemap in the documented shape and records a 200 as accepted', async () => {
    const { storeId, origin, host } = await fixture();
    publishStorefront(origin, twoPages(origin) + entry('https://elsewhere.example.com/x'));
    replies.push(text('', 200));

    const result = await submitToIndexNow(storeId, { mode: 'all' });

    assert.deepEqual(posts, [{ host, key: KEY, keyLocation: `${origin}/${KEY}.txt`, urlList: [`${origin}/products/mug`, `${origin}/pages/about`] }]);
    assert.deepEqual([result.outcome, result.httpStatus, result.urlCount, result.receivedCount], ['accepted', 200, 2, 2]);
    assert.ok((await readIndexNowSettings(storeId)).baselineAt);
  });

  it('does not call a 202 accepted', async () => {
    const { storeId, origin } = await fixture();
    publishStorefront(origin, twoPages(origin));
    replies.push(text('', 202));

    const result = await submitToIndexNow(storeId, { mode: 'all' });

    assert.deepEqual([result.outcome, result.httpStatus], ['pending', 202]);
    assert.match(result.explanation, /not confirmation of acceptance/);
    assert.doesNotMatch(result.explanation, /IndexNow accepted/);
  });

  for (const [status, outcome] of [[400, 'rejected'], [403, 'rejected'], [422, 'rejected'], [500, 'failed']] as const) {
    it(`records HTTP ${status} as ${outcome}, with the status and the reply`, async () => {
      const { storeId, origin } = await fixture();
      publishStorefront(origin, twoPages(origin));
      replies.push(text('{"message":"no"}', status));

      const result = await submitToIndexNow(storeId, { mode: 'all' });

      assert.deepEqual([result.outcome, result.httpStatus, result.receivedCount, result.responseDetail], [outcome, status, 0, '{"message":"no"}']);
      assert.match(result.explanation, /Nothing was accepted/);
      assert.equal((await readIndexNowSettings(storeId)).baselineAt, null);
    });
  }

  it('records an endpoint that cannot be reached, with no status', async () => {
    const { storeId, origin } = await fixture();
    publishStorefront(origin, twoPages(origin));
    replies.push(offline);

    const result = await submitToIndexNow(storeId, { mode: 'all' });

    assert.deepEqual([result.outcome, result.httpStatus], ['failed', null]);
    assert.match(result.explanation, /could not be reached/);
  });

  it('honours Retry-After after a 429', async () => {
    const { storeId, origin } = await fixture();
    publishStorefront(origin, twoPages(origin));
    replies.push(() => new Response('', { status: 429, headers: { 'Retry-After': '3600' } }));

    const first = await submitToIndexNow(storeId, { mode: 'all' });
    assert.deepEqual([first.outcome, first.httpStatus], ['rejected', 429]);
    assert.equal((await getIndexNowOverview(storeId)).waiting, true);

    await assert.rejects(submitToIndexNow(storeId, { mode: 'all' }), { code: 'INDEXNOW_RETRY_LATER' });
    assert.equal(posts.length, 1);
  });

  it('submits only hand-picked pages, without reading the sitemap or moving the baseline', async () => {
    const { storeId, origin } = await fixture();
    routes.set(`${origin}/${KEY}.txt`, text(KEY));
    replies.push(text('', 200));

    const result = await submitToIndexNow(storeId, { mode: 'selected', urls: ['/products/mug'] });

    assert.deepEqual(posts[0]!.urlList, [`${origin}/products/mug`]);
    assert.equal(result.outcome, 'accepted');
    assert.equal((await readIndexNowSettings(storeId)).baselineAt, null);
  });

  it('sends only what changed since the last complete submission', async () => {
    const { storeId, origin } = await fixture();
    await assert.rejects(submitToIndexNow(storeId, { mode: 'changed' }), { code: 'INDEXNOW_NO_BASELINE' });

    publishStorefront(origin, twoPages(origin));
    replies.push(text('', 200));
    await submitToIndexNow(storeId, { mode: 'all' });

    const nothing = await submitToIndexNow(storeId, { mode: 'changed' });
    assert.equal(nothing.outcome, 'nothing-to-send');
    assert.equal(posts.length, 1);

    publishStorefront(origin, twoPages(origin) + entry(`${origin}/products/new`, '2999-01-01T00:00:00Z') + entry(`${origin}/products/undated`));
    replies.push(text('', 200));
    const changed = await submitToIndexNow(storeId, { mode: 'changed' });

    assert.deepEqual(posts[1]!.urlList, [`${origin}/products/new`]);
    assert.match(changed.explanation, /carry no date/);

    const preview = await previewSitemap(storeId);
    assert.deepEqual([preview.total, preview.changed, preview.undated], [4, 1, 1]);
  });

  it('sends nothing when the sitemap cannot be read', async () => {
    const { storeId, origin } = await fixture();
    routes.set(`${origin}/${KEY}.txt`, text(KEY));
    routes.set(`${origin}/sitemap.xml`, text('<html></html>', 200, 'text/html'));

    const result = await submitToIndexNow(storeId, { mode: 'all' });

    assert.equal(result.outcome, 'not-sent');
    assert.match(result.explanation, /sitemap\.xml could not be read/);
    assert.equal(posts.length, 0);
  });

  it('follows a sitemap index, and keeps the baseline where it was when a part is missing', async () => {
    const { storeId, origin } = await fixture();
    routes.set(`${origin}/${KEY}.txt`, text(KEY));
    routes.set(`${origin}/sitemap.xml`, text(`<sitemapindex><sitemap><loc>${origin}/sitemap_products_1.xml?from=1&amp;to=2</loc></sitemap><sitemap><loc>${origin}/sitemap_pages_1.xml</loc></sitemap></sitemapindex>`));
    routes.set(`${origin}/sitemap_products_1.xml?from=1&to=2`, text(urlset(entry(`${origin}/products/mug`))));
    routes.set(`${origin}/sitemap_pages_1.xml`, text('', 500));
    replies.push(text('', 200));

    const result = await submitToIndexNow(storeId, { mode: 'all' });

    assert.deepEqual(posts[0]!.urlList, [`${origin}/products/mug`]);
    assert.match(result.explanation, /incomplete/);
    assert.equal((await readIndexNowSettings(storeId)).baselineAt, null);
  });

  it('splits more than 10,000 addresses and reports a refused second batch as partial', async () => {
    const { storeId, origin } = await fixture();
    publishStorefront(origin, Array.from({ length: 10_001 }, (_, i) => entry(`${origin}/products/${i}`)).join(''));
    replies.push(text('', 200), text('', 500));

    const result = await submitToIndexNow(storeId, { mode: 'all' });

    assert.deepEqual(posts.map((post) => post.urlList.length), [10_000, 1]);
    assert.deepEqual([result.outcome, result.urlCount, result.receivedCount], ['partial', 10_001, 10_000]);
    assert.equal((await readIndexNowSettings(storeId)).baselineAt, null);
  });

  it('keeps the newest 50 attempts', async () => {
    const { storeId, origin } = await fixture();
    routes.set(`${origin}/${KEY}.txt`, text('', 404));
    for (let i = 0; i < 52; i += 1) await submitToIndexNow(storeId, { mode: 'all' });
    assert.equal((await listSubmissions(storeId)).length, 50);
  });
});

describe('submitting after an analysis', () => {
  it('does nothing until the merchant switches it on', async () => {
    const { storeId } = await fixture();
    await submitToIndexNowAfterAnalysis(storeId);
    assert.deepEqual([requested, posts, await listSubmissions(storeId)], [[], [], []]);
  });

  it('submits everything the first time and records that an analysis started it', async () => {
    const { storeId, origin } = await fixture();
    await setIndexNowAutoSubmit(storeId, true);
    publishStorefront(origin, twoPages(origin));
    replies.push(text('', 200));

    await submitToIndexNowAfterAnalysis(storeId);

    const [logged] = await listSubmissions(storeId);
    assert.deepEqual([logged!.trigger, logged!.mode, logged!.outcome], ['after-analysis', 'all', 'accepted']);
  });

  it('writes a problem to the log instead of failing the analysis', async () => {
    const { storeId } = await fixture({ key: false });
    await setIndexNowAutoSubmit(storeId, true);

    await assert.doesNotReject(submitToIndexNowAfterAnalysis(storeId));

    const [logged] = await listSubmissions(storeId);
    assert.equal(logged!.outcome, 'not-sent');
    assert.match(logged!.explanation, /IndexNow key/);
  });
});
