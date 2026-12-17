/**
 * Content · Blog freshness: what it reports for a store with no blog, an unreadable blog, and articles of
 * every age.
 *
 * The rule under test is the one this check exists to keep: it scores only what Shopify returned. A store
 * with no articles has nothing to measure, so it is "not measured" (never 100, never 0). A store whose
 * articles could not be read is "unavailable" for a different reason. An article of unknown age is
 * counted as stale rather than dropped, so it cannot make the score look better than it is.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { blogFreshnessCheck } from '../audit-engine/checks/content/blog-freshness.js';
import { DEFAULT_CHECK_SETTINGS } from '../audit-engine/check-settings.js';
import type { SnapshotArticle, StoreSnapshot } from '../audit-engine/store-data/types.js';
import type { SubPillarResult } from '../audit-engine/types.js';

const ORIGIN = 'https://blog.myshopify.com';
const NOW = new Date('2026-12-17T10:00:00Z');
const DAY = 86_400_000;
const daysAgo = (days: number) => new Date(NOW.getTime() - days * DAY).toISOString();

function snapshot(overrides: Partial<StoreSnapshot> = {}): StoreSnapshot {
  return {
    storeId: 1,
    capturedAt: NOW,
    shop: { domain: 'blog.myshopify.com', primaryUrl: ORIGIN, name: 'Blog Store', email: null, currency: 'PKR', country: 'PK', timezone: null, planName: null },
    products: [],
    collections: [],
    pages: [],
    articles: [],
    policies: [],
    policyAccess: { available: true },
    theme: null,
    storefront: null,
    redirects: { available: false, reason: 'scope', detail: 'not granted' },
    crawl: null,
    coverage: { shop: true, products: true, collections: true, pages: true, articles: true, policies: true, metafields: true, theme: false, storefront: false, crawl: false },
    scope: { productLimit: 250, productsAvailable: null, collectionsAvailable: null, productsTruncated: false, collectionsTruncated: false, pagesTruncated: false, articlesTruncated: false },
    warnings: [],
    ...overrides,
  };
}

function article(id: string, overrides: Partial<SnapshotArticle> = {}): SnapshotArticle {
  return {
    id, blogId: '1', blogHandle: 'news', title: `Article ${id}`, handle: `a-${id}`, url: `${ORIGIN}/blogs/news/a-${id}`, bodyHtml: '',
    publishedAt: daysAgo(1), updatedAt: daysAgo(1), image: null, seoTitle: null, seoDescription: null,
    ...overrides,
  };
}

function run(input: StoreSnapshot): SubPillarResult {
  const result = blogFreshnessCheck.execute(input);
  if (result instanceof Promise) throw new Error('blog freshness unexpectedly returned a promise');
  return result;
}

const statuses = (result: SubPillarResult) => (result.details.evidenceRows ?? []).map((row) => row.status).sort();

describe('blog freshness, when there is nothing to measure', () => {
  it('reports a store with no articles as not measured, without a score, and says why', () => {
    const result = run(snapshot({ articles: [] }));
    assert.equal(result.status, 'unavailable');
    assert.equal(result.details.status, 'unavailable');
    assert.equal(result.analyzedCount, 0);
    assert.equal(result.healthyCount, 0);
    assert.match(result.details.unavailableReason ?? '', /no blog articles, so there is nothing to measure/);
    assert.deepEqual(result.findings, []);
  });

  it('reports articles Shopify would not let the app read as unavailable, not as an empty blog', () => {
    const result = run(snapshot({ articles: [], coverage: { ...snapshot().coverage, articles: false } }));
    assert.equal(result.status, 'unavailable');
    assert.match(result.details.unavailableReason ?? '', /could not read blog articles/);
  });
});

describe('blog freshness, when there are articles', () => {
  it('scores a single article published today as fresh and healthy, with no finding', () => {
    const result = run(snapshot({ articles: [article('1', { publishedAt: daysAgo(0), updatedAt: daysAgo(0) })] }));
    assert.equal(result.status, 'ok');
    assert.equal(result.score, 100);
    assert.equal(result.analyzedCount, 1);
    assert.equal(result.healthyCount, 1);
    assert.deepEqual(statuses(result), ['Fresh']);
    assert.deepEqual(result.findings, []);
    assert.match(result.details.summary, /1 of 1 articles were updated within the last 90 days/);
    assert.equal(result.details.contextValue, '0 days');
  });

  it('bands articles at the default 90 and 365 days: fresh, aging, stale', () => {
    assert.equal(DEFAULT_CHECK_SETTINGS.blogAgingAfterDays, 90);
    const result = run(snapshot({
      articles: [
        article('fresh-edge', { updatedAt: daysAgo(90) }),
        article('aging-low', { updatedAt: daysAgo(91) }),
        article('aging-edge', { updatedAt: daysAgo(365) }),
        article('stale', { updatedAt: daysAgo(366) }),
      ],
    }));
    assert.deepEqual(statuses(result), ['Aging', 'Aging', 'Fresh', 'Stale']);
    assert.equal(result.analyzedCount, 4);
    assert.equal(result.healthyCount, 1, 'only the fresh article counts as healthy');
    assert.equal(result.details.contextValue, '366 days', 'the oldest article is reported as measured');
    const titles = result.findings.map((finding) => `${finding.severity}:${finding.affectedCount}`).sort();
    assert.deepEqual(titles, ['low:2', 'medium:1']);
  });

  it('measures age from the last update, and falls back to the publish date when there is no update', () => {
    const result = run(snapshot({
      articles: [
        article('edited', { publishedAt: daysAgo(500), updatedAt: daysAgo(3) }),
        article('never-edited', { publishedAt: daysAgo(500), updatedAt: null }),
      ],
    }));
    assert.deepEqual(statuses(result), ['Fresh', 'Stale']);
  });

  it('counts an article with no usable date as stale instead of leaving it out', () => {
    const result = run(snapshot({ articles: [article('1'), article('undated', { publishedAt: null, updatedAt: null })] }));
    assert.equal(result.analyzedCount, 2, 'the undated article stays in the count');
    assert.equal(result.healthyCount, 1);
    assert.deepEqual(statuses(result), ['Fresh', 'Stale']);
  });

  it('measures against the moment the store was read, so the same snapshot always scores the same', () => {
    const input = snapshot({ articles: [article('1', { updatedAt: daysAgo(40) })] });
    assert.deepEqual(run(input), run(input));
  });
});
