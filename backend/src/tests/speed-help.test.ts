// ─── Speed help: oversized images, apps and theme files (npm test) ───
// Real services against a real (in-memory SQLite) database. Shopify, its image CDN, a third-party
// script and Google PageSpeed exist only in this file: nothing leaves the machine, and every request is
// recorded, so a test can say that nothing in the store was written.

import assert from 'node:assert/strict';
import { after, beforeEach, describe, it } from 'node:test';

await import('./helpers/database.js');
const { db } = await import('../db/client.js');
const { insertReturning } = await import('../db/returning.js');
const { shopifyConnections, stores, users } = await import('../db/schema.js');
const { encryptToken } = await import('../lib/crypto.js');
const help = await import('../services/speed-help.service.js');
const { runPageSpeedMeasurement } = await import('../services/pagespeed.service.js');

interface Call { url: string; query: string; accept: string | null; variables: any }
let calls: Call[];

const image = (id: number, width: number | null, height: number | null) => ({
  id: `gid://shopify/MediaImage/${id}`, alt: id === 1 ? 'A mug' : '',
  image: { url: `https://cdn.shopify.com/s/files/1/1/files/photo-${id}.png?v=7`, width, height },
});

const realFetch = globalThis.fetch;
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = String(input instanceof Request ? input.url : input);
  const accept = new Headers(init?.headers).get('Accept');
  if (url.includes('.myshopify.com/admin/api/')) {
    const { query, variables } = JSON.parse(String(init?.body)) as { query: string; variables: any };
    calls.push({ url, query, accept, variables });
    const name = /query\s+(\w+)/.exec(query)?.[1];
    if (name === 'RankvoraSpeedImages') {
      const second = variables.after === 'p2';
      return json({ data: { products: {
        pageInfo: { hasNextPage: !second, endCursor: second ? null : 'p2' },
        nodes: second
          ? [{ id: 'gid://shopify/Product/12', title: 'Tall poster', media: { pageInfo: { hasNextPage: true }, nodes: [image(3, 2000, 3000)] } }]
          : [{ id: 'gid://shopify/Product/11', title: 'Blue Mug', media: { pageInfo: { hasNextPage: false }, nodes: [image(1, 6000, 4000), image(2, 1000, 1000), image(4, null, null)] } }],
      } } });
    }
    if (name === 'RankvoraSpeedImage') return json({ data: { node: variables.id.endsWith('/1') ? image(1, 6000, 4000) : null } });
    if (name === 'ScoreloMainTheme') return json({ data: { themes: { nodes: [{ id: 'gid://shopify/OnlineStoreTheme/555', name: 'Dawn' }] } } });
    if (name === 'ScoreloThemeFiles') {
      return json({ data: { theme: { files: { pageInfo: { hasNextPage: false }, nodes: [
        { filename: 'assets/theme.js', size: '240000', contentType: 'application/javascript' },
        { filename: 'assets/base.css', size: '30000', contentType: 'text/css' },
        { filename: 'assets/hero.jpg', size: '900000', contentType: 'image/jpeg' },
        { filename: 'sections/header.liquid', size: '999999', contentType: 'text/plain' },
      ] } } } });
    }
    if (name === 'ScoreloThemeNamedFiles') {
      return json({ data: { theme: { files: { nodes: [
        { filename: 'config/settings_data.json', body: { content: JSON.stringify({ current: { blocks: {
          a: { type: 'shopify://apps/judge-me-reviews/blocks/judgeme_core/123', disabled: false },
          b: { type: 'shopify://apps/old-popup/blocks/popup/456', disabled: true },
        } } }) } },
        { filename: 'layout/theme.liquid', body: { content: '<script src="https://widgets.example.net/chat.js"></script><script src="https://127.0.0.1/x.js"></script>' } },
      ] } } } });
    }
    throw new Error(`Unexpected Shopify query: ${name}`);
  }
  calls.push({ url, query: '', accept, variables: null });
  if (url.startsWith('https://cdn.shopify.com/s/files/')) return new Response(new Uint8Array([1, 2, 3, 4]), { headers: { 'Content-Type': 'image/png' } });
  if (url === 'https://widgets.example.net/chat.js') return new Response('x'.repeat(5000));
  if (url.startsWith('https://www.googleapis.com/pagespeedonline/')) {
    const item = (address: string, transferSize: number, resourceType: string) => ({ url: address, transferSize, resourceType });
    return json({ analysisUTCTimestamp: '2026-12-09T10:00:00Z', lighthouseResult: {
      finalDisplayedUrl: 'https://shop.example/',
      categories: { performance: { score: 0.4 } },
      audits: { 'network-requests': { details: { type: 'table', items: [
        item('https://cdn.shopify.com/extensions/0192-abc/judge-me-reviews-451/assets/loader.js', 180_000, 'Script'),
        item('https://shop.example/cdn/shop/t/4/assets/theme.js?v=1', 60_000, 'Script'),
        item('https://widgets.example.net/chat.js', 90_000, 'Script'),
        item('https://cdn.shopify.com/shopifycloud/shopify/assets/storefront/load_feature.js', 4_000, 'Script'),
        item('https://shop.example/hero.jpg', 900_000, 'Image'),
        item('data:text/javascript,1', 10, 'Script'),
        item('https://cdn.shopify.com/s/files/cached.css', 0, 'Stylesheet'),
      ] } } },
    } });
  }
  throw new Error(`No test may call ${url}`);
}) as typeof fetch;

after(() => { globalThis.fetch = realFetch; });
beforeEach(() => { calls = []; });

let counter = 0;

async function fixture(options: { connected?: boolean } = {}) {
  counter += 1;
  const user = await insertReturning(users, { fullName: 'Test', email: `speed${counter}@example.org` });
  const store = await insertReturning(stores, {
    ownerId: user.id, workspaceName: 'W', name: `Speed ${counter}`, url: 'https://shop.example', platform: 'Shopify',
    industry: 'x', country: 'PK', timezone: 'UTC', currency: 'PKR',
  });
  const domain = `speed-${process.pid}-${counter}.myshopify.com`;
  if (options.connected !== false) {
    await db.insert(shopifyConnections).values({ storeId: store.id, shopDomain: domain, accessTokenEncrypted: encryptToken('token'), scope: 'read_products,read_themes' });
  }
  return { storeId: store.id, domain };
}

const refusedWith = (code: string) => (error: unknown) => (error as { code?: string }).code === code;

describe('the size to bring an image down to', () => {
  it('fits within 2048 × 2560 without changing the shape or enlarging', () => {
    assert.deepEqual(help.targetSize(6000, 4000), { width: 2048, height: 1365 });
    assert.deepEqual(help.targetSize(2000, 3000), { width: 1706, height: 2559 });
    assert.deepEqual(help.targetSize(800, 600), { width: 800, height: 600 });
    assert.equal(help.resizedUrl('https://cdn.shopify.com/a.jpg?v=3&width=9', 2048), 'https://cdn.shopify.com/a.jpg?v=3&width=2048');
  });
});

describe('oversized images', () => {
  it('lists only the oversized ones, across pages, with the smaller copy and the admin link', async () => {
    const { storeId, domain } = await fixture();
    const page = await help.listOversizedImages(storeId);
    assert.deepEqual(page.images.map((entry) => [entry.id, entry.productTitle, entry.targetWidth, entry.alt]), [
      ['1', 'Blue Mug', 2048, 'A mug'],
      ['3', 'Tall poster', 1706, null],
    ]);
    assert.equal(page.images[0]!.adminUrl, `https://${domain}/admin/products/11`);
    assert.equal(page.images[0]!.resizedUrl, 'https://cdn.shopify.com/s/files/1/1/files/photo-1.png?v=7&width=2048');
    // An image with no dimensions is not counted as measured.
    assert.deepEqual([page.scannedProducts, page.scannedImages, page.partialProducts, page.nextCursor], [2, 3, 1, null]);
    assert.equal(calls.every((call) => !call.query.includes('mutation')), true, 'nothing in the store is written');
  });

  it('hands back the smaller copy as a file, asking for a format every editor opens', async () => {
    const { storeId } = await fixture();
    const file = await help.resizedImageFile(storeId, '1');
    assert.deepEqual([file.filename, file.contentType, file.bytes.length], ['photo-1-2048x1365.png', 'image/png', 4]);
    const cdn = calls.find((call) => call.url.startsWith('https://cdn.shopify.com/'))!;
    assert.match(cdn.url, /width=2048/);
    assert.doesNotMatch(cdn.accept!, /webp|avif/);
  });

  it('refuses an image this store does not have, and a store that is not connected', async () => {
    const { storeId } = await fixture();
    await assert.rejects(help.resizedImageFile(storeId, '999'), refusedWith('IMAGE_NOT_FOUND'));
    await assert.rejects(help.listOversizedImages((await fixture({ connected: false })).storeId), refusedWith('SHOPIFY_NOT_CONNECTED'));
  });
});

describe('apps and theme', () => {
  it('names the heaviest theme files, the app embeds and the layout scripts, with where to change each', async () => {
    const { storeId, domain } = await fixture();
    const result = await help.getThemeHelp(storeId);
    assert.equal(result.theme.appEmbedsUrl, `https://${domain}/admin/themes/555/editor?context=apps`);
    assert.deepEqual(result.heaviest.map((file) => [file.filename, file.heavy]), [['assets/theme.js', true], ['assets/base.css', false]]);
    assert.equal(result.heaviest[0]!.editUrl, `https://${domain}/admin/themes/555?key=assets%2Ftheme.js`);
    assert.deepEqual(result.totals, { js: 240_000, css: 30_000, font: 0, files: 2 });
    assert.deepEqual(result.appEmbeds, [
      { app: 'Judge Me Reviews', block: 'Judgeme Core', disabled: false },
      { app: 'Old Popup', block: 'Popup', disabled: true },
    ]);
    // The script's size is read; an address that is not a public web host is never requested.
    assert.deepEqual(result.layoutScripts!.map((script) => [script.host, script.bytes]), [['widgets.example.net', 5000], ['127.0.0.1', null]]);
    assert.equal(calls.some((call) => call.url.includes('127.0.0.1')), false);
    assert.deepEqual(result.measured, { state: 'not-measured' });
    assert.equal(calls.every((call) => !call.query.includes('mutation')), true);
  });

  it('adds up what a real PageSpeed run downloaded, by who it comes from', async () => {
    const { storeId } = await fixture();
    await runPageSpeedMeasurement(storeId);
    const { measured } = await help.getThemeHelp(storeId);
    assert.equal(measured.state, 'measured');
    if (measured.state !== 'measured') return;
    assert.equal(measured.strategy, 'mobile');
    assert.deepEqual(measured.resources.map((file) => [file.source, file.bytes]), [['app', 180_000], ['third-party', 90_000], ['theme', 60_000], ['shopify', 4_000]]);
    assert.deepEqual(measured.owners.map((entry) => [entry.owner, entry.bytes, entry.files]), [['Judge Me Reviews', 180_000, 1], ['widgets.example.net', 90_000, 1]]);
  });

  it('judges whose a file is from its address', () => {
    const hosts = new Set(['shop.example']);
    assert.equal(help.classifyResource('https://shop.example/apps/bundles/widget.js', hosts).source, 'app');
    assert.equal(help.classifyResource('https://shop.example/cdn/shop/t/12/assets/app.css', hosts).source, 'theme');
    assert.equal(help.classifyResource('https://shop.example/some/file.js', hosts).source, 'store');
    assert.equal(help.classifyResource('https://monorail-edge.shopifysvc.com/a.js', hosts).source, 'shopify');
    assert.equal(help.classifyResource('https://notshopify.com/a.js', hosts).source, 'third-party');
  });
});
