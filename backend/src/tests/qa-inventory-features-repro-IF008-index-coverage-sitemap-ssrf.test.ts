// ─── REPRO IF-008: the index-coverage sitemap reader requests whatever addresses the sitemap names ────
//
// EXPECTED TO FAIL until fixed. POST /api/ai-discovery/index-coverage/start checks only the store's own ORIGIN
// (controllers/aiDiscovery.controller.ts requireStoreOrigin -> mayRequest). It then calls readSitemap() in
// services/url-inspection.service.ts, which:
//   · fetches /sitemap.xml with `redirect: 'follow'`, so a public store address can redirect the request anywhere, and
//   · fetches every child <loc> of a sitemap INDEX with no address check at all — on any host, any port, any scheme of
//     http/https (fetchText at url-inspection.service.ts:240; filter is only `isWebAddress`).
// A merchant who serves their own sitemap index can therefore make the server GET http://169.254.169.254/... or
// http://localhost:<port>/... (up to MAX_CHILD_SITEMAPS of them) and read the result back as sitemap URLs. Every other
// outbound path in this area goes through link-scan/network-guard.ts. Nothing here leaves the machine: fetch is replaced.

import assert from 'node:assert/strict';
import { after, describe, it } from 'node:test';

await import('./helpers/database.js');
const { readSitemap } = await import('../services/url-inspection.service.js');

const realFetch = globalThis.fetch;
const requested: string[] = [];
const xml = (body: string) => new Response(body, { status: 200, headers: { 'content-type': 'application/xml' } });

globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
  requested.push(url);
  if (url === 'https://public.qa-if008.example/sitemap.xml') {
    return xml('<sitemapindex><sitemap><loc>http://169.254.169.254/latest/meta-data/</loc></sitemap><sitemap><loc>http://localhost:5000/api/health</loc></sitemap><sitemap><loc>https://public.qa-if008.example/products.xml</loc></sitemap></sitemapindex>');
  }
  if (url === 'https://redirecting.qa-if008.example/sitemap.xml') {
    return init?.redirect === 'manual'
      ? new Response(null, { status: 302, headers: { location: 'http://169.254.169.254/latest/meta-data/' } })
      : (requested.push('http://169.254.169.254/latest/meta-data/'), xml('<urlset><url><loc>https://x.example/a</loc></url></urlset>'));
  }
  if (url === 'https://public.qa-if008.example/products.xml') return xml('<urlset><url><loc>https://public.qa-if008.example/products/a</loc></url></urlset>');
  return new Response('nothing here', { status: 404 });
}) as typeof fetch;
after(() => { globalThis.fetch = realFetch; });

const privateRequests = () => requested.filter((url) => /169\.254\.|localhost|127\.0\.0\.1/.test(url));

describe('IF-008 sitemap reading and the network guard', () => {
  it('reads the store’s own children (control)', async () => {
    requested.length = 0;
    const read = await readSitemap('https://public.qa-if008.example');
    assert.ok(read.urls.includes('https://public.qa-if008.example/products/a'));
  });

  it('does not request a private address named as a child sitemap', async () => {
    requested.length = 0;
    await readSitemap('https://public.qa-if008.example');
    assert.deepEqual(privateRequests(), []);
  });

  it('does not follow a redirect from the sitemap to a private address', async () => {
    requested.length = 0;
    await readSitemap('https://redirecting.qa-if008.example');
    assert.deepEqual(privateRequests(), []);
  });
});
