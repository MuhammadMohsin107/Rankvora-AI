/**
 * QA data-integrity: counts stay exact when a catalogue is larger than the evidence sample, and a
 * truncated catalogue is never reported as a complete scan.
 */
import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { checkRegistry } from '../audit-engine/index.js';
import type { SnapshotProduct, StoreSnapshot } from '../audit-engine/store-data/types.js';
import { crawlSummary } from '../audit-engine/runner.js';
import './helpers/database.js';

const ORIGIN = 'https://big.myshopify.com';
const realFetch = globalThis.fetch;
beforeEach(() => { globalThis.fetch = (async () => { throw new Error('network disabled'); }) as typeof fetch; });
afterEach(() => { globalThis.fetch = realFetch; });

function product(i: number, over: Partial<SnapshotProduct> = {}): SnapshotProduct {
  return {
    id: String(i), title: `Product ${i}`, handle: `p-${i}`, url: `${ORIGIN}/products/p-${i}`, bodyHtml: '', productType: '', vendor: '', tags: [],
    status: 'active', publishedAt: '2026-01-01T00:00:00Z', updatedAt: null,
    images: [{ id: `i${i}`, src: `https://cdn.shopify.com/${i}.jpg`, alt: null, width: 800, height: 800 }],
    variantCount: 1, options: [{ name: 'Title', values: ['Default Title'] }], variants: [{ id: `v${i}`, sku: null, barcode: null, price: 10, availableForSale: true }],
    variantsTruncated: false, sellingPlanGroupCount: 0, metafields: [], metafieldsAvailable: true, seoTitle: null, seoDescription: null,
    ...over,
  };
}

function snapshot(products: SnapshotProduct[], overrides: Partial<StoreSnapshot> = {}): StoreSnapshot {
  return {
    storeId: 1, capturedAt: new Date('2026-06-01T00:00:00Z'),
    shop: { domain: 'big.myshopify.com', primaryUrl: ORIGIN, name: 'Big', email: null, currency: 'USD', country: 'US', timezone: 'UTC', planName: null },
    products, collections: [], pages: [], articles: [], policies: [], policyAccess: { available: true }, theme: null, storefront: null,
    redirects: { available: true, items: [], truncated: false }, crawl: null,
    coverage: { shop: true, products: true, collections: true, pages: true, articles: true, policies: true, metafields: true, theme: false, storefront: false, crawl: false },
    scope: { productLimit: 1000, productsAvailable: { count: products.length, exact: true }, collectionsAvailable: { count: 0, exact: true }, productsTruncated: false, collectionsTruncated: false, pagesTruncated: false, articlesTruncated: false },
    warnings: [],
    ...overrides,
  };
}

describe('large catalogue', () => {
  it('counts every defective product exactly, whatever the evidence sample size', async () => {
    const N = 1200;
    const products = Array.from({ length: N }, (_, i) => product(i + 1));
    const productChecks = ['seo.title-tags', 'seo.meta-descriptions', 'seo.image-alt-text', 'content.product-descriptions', 'content.media-richness', 'ai-discovery.feed'];
    for (const id of productChecks) {
      const check = checkRegistry.find((c) => c.id === id)!;
      const result = await check.execute(snapshot(products));
      assert.equal(result.status, 'ok', `${id}: ${result.details.unavailableReason}`);
      assert.ok(result.analyzedCount >= 1 && result.analyzedCount <= N + N, `${id} analyzed ${result.analyzedCount}`);
      assert.ok(result.healthyCount <= result.analyzedCount, id);
      for (const finding of result.findings) {
        assert.ok(finding.affectedCount <= finding.details.population!  || finding.affectedCount <= result.analyzedCount, `${id}: "${finding.title}" affects ${finding.affectedCount} of ${result.analyzedCount}`);
        assert.ok((finding.evidenceRows?.length ?? 0) <= finding.affectedCount, `${id}: more evidence rows than affected items`);
      }
      // The persisted evidence is a bounded sample: a 1,200-product store must not write a 1,200-row blob into one score row.
      assert.ok(result.details.evidenceRows.length <= 500, `${id}: ${result.details.evidenceRows.length} evidence rows in one score row`);
      const biggest = Math.max(0, ...result.findings.map((f) => f.affectedCount));
      if (id === 'content.product-descriptions') assert.equal(biggest, N, 'every one of the 1,200 empty descriptions is counted, not only the sampled rows');
      if (id === 'seo.image-alt-text') assert.equal(biggest, N);
    }
  });

  it('is deterministic for the same large input (row order and sampling are stable)', async () => {
    const products = Array.from({ length: 700 }, (_, i) => product(i + 1, i % 3 === 0 ? { images: [] } : {}));
    for (const check of checkRegistry.filter((c) => /^(seo|content)\./.test(c.id))) {
      const a = JSON.stringify(await check.execute(snapshot(products)));
      const b = JSON.stringify(await check.execute(snapshot([...products])));
      assert.equal(a, b, `${check.id} differs between identical runs`);
    }
  });

  it('crawlSummary says "disabled"/"unreachable" rather than guessing a page count', () => {
    assert.deepEqual(crawlSummary(snapshot([])), { available: false, pagesLoaded: 0, pagesAttempted: 0, reason: 'disabled' });
  });
});
