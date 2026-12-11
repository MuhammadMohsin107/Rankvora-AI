/**
 * The merchant's Settings panels and what they do to an analysis.
 *
 * The rule under test: a store that saved nothing is analysed exactly as before, and every setting a
 * panel offers changes the check it belongs to. The last case runs the real worker against a real
 * (in-memory) database, so the path from a saved row to a persisted score is covered end to end.
 */

import assert from 'node:assert/strict';
import { after, describe, it } from 'node:test';
import { eq } from 'drizzle-orm';
import { closeDatabase, db } from '../db/client.js';
import { insertReturning } from '../db/returning.js';
import { auditScores, jobs, pageSettings, stores, users } from '../db/schema.js';
import { DEFAULT_CHECK_SETTINGS, parseCheckSettings, type CheckSettings } from '../audit-engine/check-settings.js';
import { runAuditJob } from '../audit-engine/runner.js';
import { blogFreshnessCheck } from '../audit-engine/checks/content/blog-freshness.js';
import { collectionDescriptionsCheck, productDescriptionsCheck } from '../audit-engine/checks/content/descriptions.js';
import { dupTemplatedCheck } from '../audit-engine/checks/content/dup-templated.js';
import { mediaRichnessCheck } from '../audit-engine/checks/content/media-richness.js';
import { titleTagsCheck } from '../audit-engine/checks/seo/title-tags.js';
import { themeWeightCheck } from '../audit-engine/checks/speed/theme-weight.js';
import type { SnapshotArticle, SnapshotCollection, SnapshotProduct, StoreSnapshot } from '../audit-engine/store-data/types.js';
import type { AuditCheck, SubPillarResult } from '../audit-engine/types.js';
import './helpers/database.js';

const ORIGIN = 'https://settings.myshopify.com';
const NOW = new Date('2026-06-01T00:00:00Z');

function snapshot(overrides: Partial<StoreSnapshot> = {}): StoreSnapshot {
  return {
    storeId: 1,
    capturedAt: NOW,
    shop: { domain: 'settings.myshopify.com', primaryUrl: ORIGIN, name: 'Acme', email: null, currency: 'GBP', country: 'GB', timezone: null, planName: null },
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

const settings = (overrides: Partial<CheckSettings>): CheckSettings => ({ ...DEFAULT_CHECK_SETTINGS, ...overrides });

function product(id: string, overrides: Partial<SnapshotProduct> = {}): SnapshotProduct {
  return {
    id, title: `Product ${id}`, handle: `p-${id}`, url: `${ORIGIN}/products/p-${id}`, bodyHtml: '', productType: '', vendor: '', tags: [],
    status: 'active', publishedAt: null, updatedAt: null, images: [], variantCount: 1, options: [], variants: [], variantsTruncated: false,
    sellingPlanGroupCount: null, metafields: [], metafieldsAvailable: true, seoTitle: null, seoDescription: null,
    ...overrides,
  };
}

const images = (count: number) => Array.from({ length: count }, (_, index) => ({ id: `${index}`, src: `https://cdn/${index}.jpg`, alt: null, width: null, height: null }));

const words = (count: number, seed = 'w') => Array.from({ length: count }, (_, index) => `${seed}${index}`).join(' ');

function run(check: AuditCheck, input: StoreSnapshot): SubPillarResult {
  const result = check.execute(input);
  if (result instanceof Promise) throw new Error(`${check.id} unexpectedly returned a promise`);
  return result;
}

const statuses = (result: SubPillarResult) => (result.details.evidenceRows ?? []).map((row) => row.status);

describe('reading the saved settings', () => {
  it('is every default when nothing was saved', () => {
    assert.deepEqual(parseCheckSettings({}), DEFAULT_CHECK_SETTINGS);
  });

  it('is every default for values no panel offers, including removed controls', () => {
    assert.deepEqual(parseCheckSettings({
      'title-tags': { titleTemplate: '{product_title}', titlePreview: 'Live preview', titleBrand: '   ' },
      'content/product-descriptions': { productDescriptionMinWords: '9000 words', productDescriptionReview: true },
      'content/collection-descriptions': { collectionDescriptionMinWords: 80 },
      'content/dup-templated': { duplicateSimilarityThreshold: 'toString' },
      'content/blog-freshness': null,
      'content/media-richness': { mediaVideoRecommended: 'yes' },
      'speed/theme-weight': { themeBudgetMb: 'No budget', themeLazyLoadRequired: true },
    }), DEFAULT_CHECK_SETTINGS);
  });

  it('reads every option a panel offers', () => {
    assert.deepEqual(parseCheckSettings({
      'title-tags': { titleBrand: '  |   Acme ' },
      'content/product-descriptions': { productDescriptionMinWords: '120 words' },
      'content/collection-descriptions': { collectionDescriptionMinWords: '30 words' },
      'content/dup-templated': { duplicateSimilarityThreshold: '80%' },
      'content/blog-freshness': { blogAgingMonths: '6 months' },
      'content/media-richness': { mediaMinimumImages: '6 images', mediaVideoRecommended: true },
      'speed/theme-weight': { themeBudgetMb: '2 MB' },
    }), {
      titleBrand: '| Acme',
      productDescriptionMinWords: 120,
      collectionDescriptionMinWords: 30,
      duplicateThreshold: 0.8,
      blogAgingAfterDays: 180,
      mediaMinimumImages: 6,
      mediaVideoRequired: true,
      themeBudgetBytes: 2 * 1024 * 1024,
    });
  });

  it('ignores a brand suffix longer than the field allows', () => {
    assert.equal(parseCheckSettings({ 'title-tags': { titleBrand: 'x'.repeat(51) } }).titleBrand, null);
  });
});

describe('brand suffix', () => {
  // 55 characters: inside the range on its own, over it with " | Acme Outdoors".
  const title = 'A forty-nine character product title for the test';
  const products = ['1', '2', '3', '4'].map((id) => product(id, { title: `${title} number ${id}` }));
  const crawlOf = (suffix: string, count: number) => ({
    available: true,
    pages: products.slice(0, count).map((item) => ({ resourceId: item.id, title: `${item.title}${suffix}` })),
    failures: [],
  }) as unknown as StoreSnapshot['crawl'];

  it('changes nothing when none was entered', () => {
    const result = run(titleTagsCheck, snapshot({ products }));
    assert.equal(result.details.titleSuffix, null);
    assert.deepEqual(statuses(result), ['Healthy', 'Healthy', 'Healthy', 'Healthy']);
  });

  it('is counted where the suffix cannot be measured, and says it was the merchant’s statement', () => {
    const result = run(titleTagsCheck, snapshot({ products, settings: settings({ titleBrand: '| Acme Outdoors' }) }));
    assert.deepEqual(result.details.titleSuffix, { value: ' | Acme Outdoors', observedOn: 0, comparedPages: 0, declared: true });
    assert.deepEqual(statuses(result), ['Too Long', 'Too Long', 'Too Long', 'Too Long']);
    assert.match(result.details.summary, /could not be measured/);
    assert.match(result.details.evidenceRows![0]!.current!.meta!, /for the brand suffix in your settings/);
  });

  it('gives way to a measured suffix', () => {
    const result = run(titleTagsCheck, snapshot({ products, crawl: crawlOf(' - A', 4), settings: settings({ titleBrand: '| Acme Outdoors' }) }));
    assert.equal(result.details.titleSuffix?.value, ' - A');
    assert.equal(result.details.titleSuffix?.declared, undefined);
  });

  it('is not counted when enough pages show the theme appends nothing', () => {
    const result = run(titleTagsCheck, snapshot({ products, crawl: crawlOf('', 4), settings: settings({ titleBrand: '| Acme Outdoors' }) }));
    assert.equal(result.details.titleSuffix, null);
    assert.match(result.details.summary, /is not counted/);
  });
});

describe('description word counts', () => {
  const products = [product('1', { bodyHtml: words(60, 'a') }), product('2', { bodyHtml: words(100, 'b') })];
  const collections: SnapshotCollection[] = [
    { id: '1', title: 'C', handle: 'c', url: `${ORIGIN}/collections/c`, bodyHtml: words(40), productCount: 1, updatedAt: null, image: null, seoTitle: null, seoDescription: null },
  ];

  it('uses 50 words until the merchant picks another floor', () => {
    assert.deepEqual(statuses(run(productDescriptionsCheck, snapshot({ products }))), ['Good', 'Good']);
    assert.deepEqual(statuses(run(collectionDescriptionsCheck, snapshot({ collections }))), ['Too Short']);
  });

  it('reports against the chosen floor, for each page separately', () => {
    const chosen = settings({ productDescriptionMinWords: 80, collectionDescriptionMinWords: 30 });
    const result = run(productDescriptionsCheck, snapshot({ products, settings: chosen }));
    assert.deepEqual(statuses(result), ['Too Short', 'Good']);
    assert.match(result.findings[0]!.problem, /under 80 words/);
    assert.deepEqual(statuses(run(collectionDescriptionsCheck, snapshot({ collections, settings: chosen }))), ['Good']);
  });
});

describe('duplicate threshold', () => {
  // Two descriptions sharing most of their opening: similar, not identical.
  const products = [
    product('1', { bodyHtml: `${words(40, 'shared')} ${words(6, 'one')}` }),
    product('2', { bodyHtml: `${words(40, 'shared')} ${words(6, 'two')}` }),
  ];

  it('moves what counts as a potential duplicate', () => {
    const defaults = run(dupTemplatedCheck, snapshot({ products }));
    const similarity = Number(defaults.details.evidenceRows![0]!.cells.similarity);
    assert.ok(similarity >= 60 && similarity < 90, `fixture similarity ${similarity}`);
    assert.deepEqual(statuses(defaults), ['Potential Duplicate', 'Potential Duplicate']);
    assert.doesNotMatch(defaults.details.summary, /threshold set on this page/);

    const strict = run(dupTemplatedCheck, snapshot({ products, settings: settings({ duplicateThreshold: 0.9 }) }));
    assert.deepEqual(statuses(strict), ['Unique', 'Unique']);
    assert.match(strict.details.summary, /from 90% similarity/);
  });
});

describe('blog aging', () => {
  const article: SnapshotArticle = {
    id: '1', blogId: '1', blogHandle: 'news', title: 'A', handle: 'a', url: `${ORIGIN}/blogs/news/a`, bodyHtml: '',
    publishedAt: null, updatedAt: '2026-01-01T00:00:00Z', image: null, seoTitle: null, seoDescription: null,
  };

  it('keeps an article fresh for as long as the merchant allows', () => {
    assert.deepEqual(statuses(run(blogFreshnessCheck, snapshot({ articles: [article] }))), ['Aging']);
    const result = run(blogFreshnessCheck, snapshot({ articles: [article], settings: settings({ blogAgingAfterDays: 180 }) }));
    assert.deepEqual(statuses(result), ['Fresh']);
    assert.match(result.details.summary, /within the last 180 days/);
  });
});

describe('media standard', () => {
  const products = [
    product('1', { images: images(3), hasVideo: false }),
    product('2', { images: images(4), hasVideo: true }),
    product('3', { images: images(4), hasVideo: null }),
  ];

  it('raises the image count a gallery needs', () => {
    assert.deepEqual(statuses(run(mediaRichnessCheck, snapshot({ products }))), ['Rich', 'Rich', 'Rich']);
    const result = run(mediaRichnessCheck, snapshot({ products, settings: settings({ mediaMinimumImages: 4 }) }));
    assert.deepEqual(statuses(result), ['Limited', 'Rich', 'Rich']);
    assert.match(result.findings[0]!.evidence[0]!, /1-3 images/);
  });

  it('reports a missing video only when asked to, and never one it could not read', () => {
    const result = run(mediaRichnessCheck, snapshot({ products, settings: settings({ mediaVideoRequired: true }) }));
    assert.deepEqual(statuses(result), ['No Video', 'Rich', 'Rich']);
    assert.equal(result.healthyCount, 2);
    assert.deepEqual(result.findings.map((finding) => [finding.title, finding.affectedCount]), [['Products with no video', 1]]);
  });
});

describe('theme budget', () => {
  const theme = {
    name: 'Dawn',
    assetsTruncated: false,
    assets: [{ filename: 'assets/a.js', size: 90 * 1024, contentType: null }, { filename: 'assets/b.css', size: 2 * 1024 * 1024, contentType: null }],
  } as unknown as StoreSnapshot['theme'];
  const themed = snapshot({ theme, coverage: { ...snapshot().coverage, theme: true } });

  it('says nothing about a total until a budget is set', () => {
    const result = run(themeWeightCheck, themed);
    assert.ok(!result.findings.some((finding) => finding.details.issueType === 'Over Budget'));
  });

  it('reports a theme over the chosen budget, with a row to show for it', () => {
    const result = run(themeWeightCheck, { ...themed, settings: settings({ themeBudgetBytes: 2 * 1024 * 1024 }) });
    const finding = result.findings.find((entry) => entry.details.issueType === 'Over Budget');
    assert.match(finding!.problem, /2\.09 MB, over the 2\.00 MB budget/);
    assert.ok(result.details.evidenceRows!.some((row) => row.status === 'Over Budget'));
    // The row stands for the whole theme: the files counted stay the files.
    assert.equal(result.analyzedCount, 2);

    const within = run(themeWeightCheck, { ...themed, settings: settings({ themeBudgetBytes: 3 * 1024 * 1024 }) });
    assert.ok(!within.findings.some((entry) => entry.details.issueType === 'Over Budget'));
  });
});

describe('from a saved panel to a persisted score', () => {
  after(() => closeDatabase());

  it('analyses with what this store saved, and no other store’s', async () => {
    const makeStore = async (email: string) => {
      const user = await insertReturning(users, { fullName: 'Settings', email });
      const store = await insertReturning(stores, {
        ownerId: user.id, workspaceName: 'S', name: 'S', url: ORIGIN, platform: 'Shopify', industry: 'x', country: 'x', timezone: 'UTC', currency: 'USD',
      });
      return { user, store };
    };
    const mine = await makeStore('settings-mine@test.local');
    const other = await makeStore('settings-other@test.local');
    await db.insert(pageSettings).values({ storeId: mine.store.id, slug: 'content/product-descriptions', values: { productDescriptionMinWords: '120 words' } });

    const analyse = async (storeId: number) => {
      const job = await insertReturning(jobs, { storeId, type: 'audit_run' });
      await runAuditJob(job.id, {
        resolveProvider: async () => ({ kind: 'test', buildSnapshot: async () => snapshot({ storeId, products: [product('1', { bodyHtml: words(60) })] }) }),
        checks: [productDescriptionsCheck],
      });
      const [finished] = await db.select().from(jobs).where(eq(jobs.id, job.id));
      assert.equal(finished.status, 'succeeded');
      const rows = await db.select().from(auditScores).where(eq(auditScores.auditId, finished.auditId!));
      return rows.find((row) => row.subPillar === 'product-descriptions')!.score;
    };

    assert.equal(await analyse(mine.store.id), 0);
    assert.equal(await analyse(other.store.id), 100);

    await db.delete(users).where(eq(users.id, mine.user.id));
    await db.delete(users).where(eq(users.id, other.user.id));
  });
});
