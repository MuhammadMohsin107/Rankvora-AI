// ─── A body is cut at its cap before it is held in memory (npm test) ──
// The storefront crawler (pages, files and the crawler-access probes) and the sitemap reader of the index-coverage
// check used to call `response.text()`, which reads a chunked body to its very end before any size limit is looked at.
// Here the body arrives in chunks with no Content-Length and counts how many chunks it was asked for: a reader that
// stops at its cap asks for a handful of the dozens, and cancels the rest.
//
// The sitemap reader's failures are also logged now (one short line, the reason and no query string), which these
// check as well. Nothing leaves the machine: fetch is replaced.

import assert from 'node:assert/strict';
import { afterEach, describe, it, mock } from 'node:test';

await import('./helpers/database.js');
const { env } = await import('../config/env.js');
const { MAX_HTML_BYTES } = await import('../audit-engine/storefront/html-parser.js');
const { StorefrontCrawler } = await import('../audit-engine/storefront/crawler.js');
const { readSitemap } = await import('../services/url-inspection.service.js');

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
  mock.restoreAll();
});

const xml = (body: string) => new Response(body, { status: 200, headers: { 'content-type': 'application/xml' } });

/** A body that arrives in `chunks` pieces of `chunkBytes` bytes, with no Content-Length, and says how much was asked of it. */
function endless(chunkBytes: number, chunks: number, first = '') {
  const state = { pulled: 0, cancelled: false };
  const lead = new TextEncoder().encode(first);
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (state.pulled >= chunks) {
        controller.close();
        return;
      }
      const chunk = new Uint8Array(chunkBytes).fill(0x20);
      if (state.pulled === 0) chunk.set(lead);
      state.pulled += 1;
      controller.enqueue(chunk);
    },
    cancel() {
      state.cancelled = true;
    },
  });
  return { state, make: (type: string) => new Response(stream, { status: 200, headers: { 'content-type': type } }) };
}

describe('the storefront crawler', () => {
  const ORIGIN = 'https://big.myshopify.com';
  const html = () => new Response('<html><head><title>Shop</title></head><body>Hello</body></html>', { status: 200, headers: { 'content-type': 'text/html' } });

  it('refuses a page whose chunked body passes the parse ceiling, after reading only about that much of it', async () => {
    const huge = endless(500_000, 60);
    globalThis.fetch = (async (input: string | URL) => {
      const path = new URL(String(input)).pathname;
      if (path === '/products/big') return huge.make('text/html');
      return path === '/' ? html() : new Response('', { status: 404 });
    }) as typeof fetch;

    const crawl = await new StorefrontCrawler(ORIGIN, { probeBots: false, indexNowKey: null }).crawl([
      { url: `${ORIGIN}/products/big`, pageType: 'product', resourceId: '1' },
    ]);

    assert.equal(crawl.pages.length, 0);
    assert.deepEqual(crawl.failures.map((failure) => failure.reason), ['too_large']);
    const ceilingInChunks = Math.ceil(MAX_HTML_BYTES / 500_000);
    assert.ok(huge.state.pulled <= ceilingInChunks + 3, `${huge.state.pulled} of 60 chunks were read for a ceiling of ${ceilingInChunks}`);
    assert.equal(huge.state.cancelled, true, 'the rest of the body is never downloaded');
  });

  it('still reads a page that is under the ceiling', async () => {
    globalThis.fetch = (async (input: string | URL) => {
      const path = new URL(String(input)).pathname;
      return path === '/' || path === '/products/small' ? html() : new Response('', { status: 404 });
    }) as typeof fetch;
    const crawl = await new StorefrontCrawler(ORIGIN, { probeBots: false, indexNowKey: null }).crawl([
      { url: `${ORIGIN}/products/small`, pageType: 'product', resourceId: '1' },
    ]);
    assert.equal(crawl.pages.length, 1);
    assert.equal(crawl.pages[0]!.title, 'Shop');
  });

  it('reads no more than the ceiling of what a crawler-access probe is answered with, and reports at most that many bytes', async () => {
    const probes: Array<ReturnType<typeof endless>> = [];
    globalThis.fetch = (async (input: string | URL, init?: RequestInit) => {
      const path = new URL(String(input)).pathname;
      const userAgent = (init?.headers as Record<string, string> | undefined)?.['User-Agent'] ?? '';
      if (path === '/' && userAgent !== env.crawlUserAgent) {
        const body = endless(500_000, 60);
        probes.push(body);
        return body.make('text/html');
      }
      return path === '/' || path === '/products/small' ? html() : new Response('', { status: 404 });
    }) as typeof fetch;

    const crawl = await new StorefrontCrawler(ORIGIN, { probeBots: true, indexNowKey: null }).crawl([
      { url: `${ORIGIN}/products/small`, pageType: 'product', resourceId: '1' },
    ]);

    assert.ok(probes.length > 0 && crawl.botAccess.length === probes.length, 'every named crawler was asked');
    for (const probe of crawl.botAccess) assert.ok(probe.bytes <= MAX_HTML_BYTES, `${probe.bot} reported ${probe.bytes} bytes`);
    const ceilingInChunks = Math.ceil(MAX_HTML_BYTES / 500_000);
    for (const body of probes) {
      assert.ok(body.state.pulled <= ceilingInChunks + 3, `${body.state.pulled} of 60 chunks were read`);
      assert.equal(body.state.cancelled, true);
    }
  });
});

describe('the sitemap reader', () => {
  it('reads no more of a sitemap than its ceiling and says the list may be short', async () => {
    const huge = endless(1_000_000, 40, '<urlset><url><loc>https://sm.qa-limit.example/first</loc></url>');
    globalThis.fetch = (async (input: string | URL) => (String(input) === 'https://sm.qa-limit.example/sitemap.xml' ? huge.make('application/xml') : new Response('', { status: 404 }))) as typeof fetch;

    const read = await readSitemap('https://sm.qa-limit.example');

    assert.deepEqual(read.urls, ['https://sm.qa-limit.example/first']);
    assert.equal(read.truncated, true);
    assert.ok(huge.state.pulled <= 8, `${huge.state.pulled} of 40 chunks were read for a ceiling of five`);
    assert.equal(huge.state.cancelled, true);
  });

  it('reads a sitemap under the ceiling whole', async () => {
    globalThis.fetch = (async () => xml('<urlset><url><loc>https://sm.qa-limit.example/a</loc></url><url><loc>https://sm.qa-limit.example/b</loc></url></urlset>')) as typeof fetch;
    const read = await readSitemap('https://sm.qa-limit.example');
    assert.deepEqual(read.urls, ['https://sm.qa-limit.example/a', 'https://sm.qa-limit.example/b']);
    assert.equal(read.truncated, false);
  });
});

describe('a sitemap that cannot be read', () => {
  /** Every console.warn line written while `run` is going. */
  async function warned(run: () => Promise<unknown>): Promise<string[]> {
    const lines: string[] = [];
    mock.method(console, 'warn', (...args: unknown[]) => { lines.push(args.map(String).join(' ')); });
    await run();
    return lines;
  }

  it('says why in one short line: the HTTP status the server gave', async () => {
    globalThis.fetch = (async () => new Response('gone', { status: 404 })) as typeof fetch;
    const lines = await warned(() => readSitemap('https://warn.qa-limit.example'));
    assert.equal(lines.length, 1, lines.join('\n'));
    assert.match(lines[0]!, /HTTP 404/);
    assert.match(lines[0]!, /warn\.qa-limit\.example\/sitemap\.xml/);
  });

  it('says it timed out, and says a network failure was one', async () => {
    globalThis.fetch = (async () => { throw Object.assign(new Error('The operation timed out'), { name: 'TimeoutError' }); }) as typeof fetch;
    const timedOut = await warned(() => readSitemap('https://warn.qa-limit.example'));
    assert.equal(timedOut.length, 1, timedOut.join('\n'));
    assert.match(timedOut[0]!, /timed out/);

    globalThis.fetch = (async () => { throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNRESET' } }); }) as typeof fetch;
    const dropped = await warned(() => readSitemap('https://warn.qa-limit.example'));
    assert.equal(dropped.length, 1, dropped.join('\n'));
    assert.match(dropped[0]!, /network error/);
    assert.match(dropped[0]!, /ECONNRESET/);
  });

  it('names the child sitemap that failed without its query string, and still reads the others', async () => {
    globalThis.fetch = (async (input: string | URL) => {
      const url = String(input);
      if (url.endsWith('/sitemap.xml')) {
        return xml('<sitemapindex><sitemap><loc>https://warn.qa-limit.example/products.xml?token=SECRET123&from=1</loc></sitemap><sitemap><loc>https://warn.qa-limit.example/pages.xml</loc></sitemap></sitemapindex>');
      }
      if (url.includes('products.xml')) return new Response('oops', { status: 500 });
      return xml('<urlset><url><loc>https://warn.qa-limit.example/pages/about</loc></url></urlset>');
    }) as typeof fetch;

    let read: Awaited<ReturnType<typeof readSitemap>> | undefined;
    const lines = await warned(async () => { read = await readSitemap('https://warn.qa-limit.example'); });

    assert.equal(lines.length, 1, lines.join('\n'));
    assert.match(lines[0]!, /HTTP 500/);
    assert.match(lines[0]!, /products\.xml/);
    assert.doesNotMatch(lines[0]!, /SECRET123|token|\?|from=1/);
    assert.equal(read!.failedSitemaps, 1);
    assert.deepEqual(read!.urls, ['https://warn.qa-limit.example/pages/about']);
  });

  it('says an address was refused when it is not an ordinary public website, and still never asks it', async () => {
    const asked: string[] = [];
    globalThis.fetch = (async (input: string | URL) => {
      const url = String(input);
      asked.push(url);
      return url.endsWith('/sitemap.xml')
        ? xml('<sitemapindex><sitemap><loc>http://169.254.169.254/latest/meta-data?token=SECRET123</loc></sitemap></sitemapindex>')
        : new Response('should not be asked', { status: 200 });
    }) as typeof fetch;
    const lines = await warned(() => readSitemap('https://warn.qa-limit.example'));
    assert.deepEqual(asked, ['https://warn.qa-limit.example/sitemap.xml']);
    assert.equal(lines.length, 1, lines.join('\n'));
    assert.match(lines[0]!, /refused/);
    assert.match(lines[0]!, /169\.254\.169\.254\/latest\/meta-data/);
    assert.doesNotMatch(lines[0]!, /SECRET123|token/);
  });

  it('says a redirect that leads nowhere was one, and a chain of them was too long', async () => {
    globalThis.fetch = (async () => new Response(null, { status: 302 })) as typeof fetch;
    const noAddress = await warned(() => readSitemap('https://warn.qa-limit.example'));
    assert.equal(noAddress.length, 1, noAddress.join('\n'));
    assert.match(noAddress[0]!, /HTTP 302/);

    globalThis.fetch = (async (input: string | URL) => new Response(null, { status: 301, headers: { location: `${String(input)}x` } })) as typeof fetch;
    const endless = await warned(() => readSitemap('https://warn.qa-limit.example'));
    assert.equal(endless.length, 1, endless.join('\n'));
    assert.match(endless[0]!, /too many redirects/);
  });

  it('writes nothing when every sitemap is read', async () => {
    globalThis.fetch = (async () => xml('<urlset><url><loc>https://warn.qa-limit.example/a</loc></url></urlset>')) as typeof fetch;
    assert.deepEqual(await warned(() => readSitemap('https://warn.qa-limit.example')), []);
  });
});
