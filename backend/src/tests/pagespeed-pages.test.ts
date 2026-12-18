// ─── PageSpeed: product and collection pages, and the refresh beside an analysis ──
// Google is a stand-in for every test here (globalThis.fetch is replaced, nothing leaves the
// machine); the database is the in-memory one built from the real D1 migration.

import assert from 'node:assert/strict';
import { after, beforeEach, describe, it } from 'node:test';

await import('./helpers/database.js');
const { and, eq } = await import('drizzle-orm');
const { db } = await import('../db/client.js');
const { insertReturning } = await import('../db/returning.js');
const { auditScores, jobs, pagespeedReports, shopifyConnections, stores, users } = await import('../db/schema.js');
const service = await import('../services/pagespeed.service.js');
const { factsFromShop } = await import('../services/store-profile.service.js');
const { runAuditJob } = await import('../audit-engine/runner.js');
const { cwvCheck } = await import('../audit-engine/checks/speed/cwv.js');
import type { StoreSnapshot } from '../audit-engine/store-data/types.js';

const realFetch = globalThis.fetch;
after(() => { globalThis.fetch = realFetch; });

/** Every URL Google was asked to measure, in order. */
let asked: string[] = [];
/** What the stand-in does for one measurement; null answers a normal Lighthouse run. */
let answer: ((url: string) => Response | Promise<Response> | null) | null = null;

const lighthouse = (url: string, finalUrl = url) => new Response(JSON.stringify({
  lighthouseResult: {
    finalDisplayedUrl: finalUrl,
    categories: { performance: { score: 0.5 } },
    audits: { 'largest-contentful-paint': { numericValue: 5000 }, 'cumulative-layout-shift': { numericValue: 0.02 } },
  },
}), { status: 200 });

beforeEach(() => {
  asked = [];
  answer = null;
  globalThis.fetch = (async (input: Parameters<typeof fetch>[0]) => {
    const endpoint = new URL(String(input));
    assert.equal(endpoint.host, 'www.googleapis.com');
    const url = endpoint.searchParams.get('url')!;
    asked.push(url);
    return (await answer?.(url)) ?? lighthouse(url);
  }) as typeof fetch;
});

let counter = 0;
async function shop() {
  counter += 1;
  const user = await insertReturning(users, { fullName: 'T', email: `speed${counter}@example.com` });
  const origin = `https://www.brand${counter}.com`;
  const myshopify = `brand${counter}.myshopify.com`;
  const store = await insertReturning(stores, {
    ownerId: user.id, workspaceName: 'W', name: 'S', url: origin, platform: 'Shopify',
    industry: 'x', country: 'PK', timezone: 'UTC', currency: 'PKR',
    // What the store's primary domain is comes from Shopify (as a sync records it), not from the address field:
    // that field can be typed into, so it is measured only when it agrees with what Shopify reported.
    shopifyProfile: factsFromShop({ shopDomain: myshopify, name: 'S', primaryUrl: origin, country: 'Pakistan', currency: 'PKR', timezone: 'UTC' }),
  });
  await db.insert(shopifyConnections).values({ storeId: store.id, shopDomain: myshopify, accessTokenEncrypted: 'x', scope: 'x' });
  return { store, origin, myshopify };
}

const refuses = (promise: Promise<unknown>, message: RegExp) =>
  assert.rejects(promise, (error: Error) => message.test(error.message));

describe('measuring a product or collection page', () => {
  it('takes only the handle from what was pasted and measures it on the store’s own storefront', async () => {
    const { store, origin, myshopify } = await shop();
    for (const pasted of [
      `${origin}/products/linen-shirt?variant=1#top`,
      `https://${myshopify}/collections/summer/products/linen-shirt`,
      '/fr/products/linen-shirt/',
      `${new URL(origin).host.replace('www.', '')}/products/linen-shirt`,
    ]) {
      asked = [];
      await service.runPageSpeedPageMeasurement(store.id, 'product', pasted);
      assert.deepEqual(asked, [`${origin}/products/linen-shirt`, `${origin}/products/linen-shirt`], pasted);
    }

    const status = await service.runPageSpeedPageMeasurement(store.id, 'collection', '/collections/summer');
    assert.deepEqual(status.reports, [], 'a page reading is never the home page’s');
    assert.deepEqual(status.pageReports.map((report) => `${report.page}:${report.strategy}`).sort(),
      ['collection:desktop', 'collection:mobile', 'product:desktop', 'product:mobile']);
    assert.equal(status.lastMeasuredAt, null);
  });

  it('refuses another site, and an address that is not that kind of page, without asking Google', async () => {
    const { store } = await shop();
    await refuses(service.runPageSpeedPageMeasurement(store.id, 'product', 'https://someone-else.com/products/x'), /not on your store/);
    await refuses(service.runPageSpeedPageMeasurement(store.id, 'product', '/collections/summer'), /not a product page/);
    await refuses(service.runPageSpeedPageMeasurement(store.id, 'collection', '/products/x'), /not a collection page/);
    await refuses(service.runPageSpeedPageMeasurement(store.id, 'product', '/products/a%2F..%2Fb'), /not a product page/);
    assert.deepEqual(asked, []);
  });

  it('stores nothing when Google was redirected away from the page', async () => {
    const { store, origin } = await shop();
    answer = (url) => lighthouse(url, `${origin}/`);
    await refuses(service.runPageSpeedPageMeasurement(store.id, 'product', '/products/gone'), /redirected to/);
    assert.equal((await db.select().from(pagespeedReports).where(eq(pagespeedReports.storeId, store.id))).length, 0);
  });
});

describe('the refresh beside an analysis', () => {
  const rows = (storeId: number) => db.select().from(pagespeedReports).where(eq(pagespeedReports.storeId, storeId));

  /** Ages every stored reading and forgets the last automatic attempt, as a day passing would. */
  async function aDayPasses(storeId: number) {
    await db.update(pagespeedReports).set({ fetchedAt: new Date(Date.now() - 25 * 3_600_000) }).where(eq(pagespeedReports.storeId, storeId));
    const { pageSettings } = await import('../db/schema.js');
    await db.delete(pageSettings).where(and(eq(pageSettings.storeId, storeId), eq(pageSettings.slug, 'sys:pagespeed-auto')));
  }

  it('measures a home page that never was, then leaves it alone for a day', async () => {
    const { store, origin } = await shop();
    const first = service.startPageSpeedRefresh(store.id);
    assert.equal(await first.home, 'measured');
    await first.done;
    assert.deepEqual(asked, [origin, origin]);

    asked = [];
    const second = service.startPageSpeedRefresh(store.id);
    assert.equal(await second.home, 'not-needed');
    await second.done;
    assert.deepEqual(asked, []);
  });

  it('refreshes the pages the merchant chose once they are a day old, one page at a time', async () => {
    const { store, origin } = await shop();
    await service.runPageSpeedMeasurement(store.id);
    await service.runPageSpeedPageMeasurement(store.id, 'product', '/products/linen-shirt');
    await aDayPasses(store.id);

    asked = [];
    const refresh = service.startPageSpeedRefresh(store.id);
    await refresh.done;
    assert.deepEqual(asked, [origin, origin, `${origin}/products/linen-shirt`, `${origin}/products/linen-shirt`]);
    assert.equal((await rows(store.id)).length, 8);
  });

  it('records a failure, never rejects, and does not ask again the same day', async () => {
    const { store } = await shop();
    answer = () => new Response(JSON.stringify({ error: { status: 'RESOURCE_EXHAUSTED' } }), { status: 429 });
    const refresh = service.startPageSpeedRefresh(store.id);
    assert.equal(await refresh.home, 'failed');
    await refresh.done;
    assert.match((await service.getPageSpeedStatus(store.id)).lastError ?? '', /rate-limited|quota/);

    asked = [];
    const again = service.startPageSpeedRefresh(store.id);
    await again.done;
    assert.deepEqual(asked, []);
  });

  it('is only waited on for the grace period', async () => {
    const { store } = await shop();
    let release!: () => void;
    const held = new Promise<void>((resolve) => { release = resolve; });
    answer = async (url) => { await held; return lighthouse(url); };

    const refresh = service.startPageSpeedRefresh(store.id);
    const during = await service.settledPageSpeed(store.id, { reports: [], lastError: null }, refresh, 20);
    assert.deepEqual(during, { reports: [], lastError: null, measuring: true });
    const result = cwvCheck.execute({ storefront: null, pageSpeed: during } as unknown as StoreSnapshot);
    assert.match((result as { details: { unavailableReason?: string } }).details.unavailableReason ?? '', /still measuring/);

    release();
    await refresh.done;
    assert.equal((await rows(store.id)).length, 2, 'the reading is stored even though the analysis did not wait');
  });

  it('puts a reading that arrives in time into the analysis that started it', async () => {
    const { store } = await shop();
    const job = await insertReturning(jobs, { storeId: store.id });
    const snapshot: StoreSnapshot = {
      storeId: store.id, capturedAt: new Date(),
      shop: { domain: '', primaryUrl: '', name: 'T', email: null, currency: 'PKR', country: 'PK', timezone: 'UTC', planName: null },
      products: [], collections: [], pages: [], articles: [], policies: [], policyAccess: { available: true }, theme: null, storefront: null,
      redirects: { available: false, reason: 'error', detail: 'stand-in' }, crawl: null,
      coverage: { shop: true, products: true, collections: true, pages: true, articles: true, policies: true, metafields: false, theme: false, storefront: false, crawl: false },
      scope: { productLimit: 100, productsAvailable: null, collectionsAvailable: null, productsTruncated: false, collectionsTruncated: false, pagesTruncated: false, articlesTruncated: false },
      warnings: [],
      pageSpeed: { reports: [], lastError: null },
    };

    await runAuditJob(job.id, {
      resolveProvider: async () => ({ kind: 'test', buildSnapshot: async () => snapshot }),
      checks: [cwvCheck],
      refreshPageSpeed: service.startPageSpeedRefresh,
    });

    const [finished] = await db.select().from(jobs).where(eq(jobs.id, job.id));
    assert.equal(finished?.status, 'succeeded', finished?.error ?? '');
    const [score] = await db.select().from(auditScores)
      .where(and(eq(auditScores.auditId, finished!.auditId!), eq(auditScores.subPillar, 'cwv')));
    assert.equal(score?.analyzedCount, 4, 'LCP and CLS on two devices');
  });
});

describe('speed/cwv with page readings', () => {
  it('scores them beside the home page and says which page each row is', async () => {
    const { store } = await shop();
    await service.runPageSpeedMeasurement(store.id);
    await service.runPageSpeedPageMeasurement(store.id, 'product', '/products/linen-shirt');
    const pageSpeed = await service.pageSpeedInputs(store.id);

    const result = await cwvCheck.execute({ storefront: null, pageSpeed } as unknown as StoreSnapshot);

    assert.equal(result.analyzedCount, 8);
    const evidence = result.details.evidenceRows ?? [];
    assert.deepEqual([...new Set(evidence.map((row) => row.cells.page))], ['Home page', 'Product page']);
    assert.equal(new Set(evidence.map((row) => row.id)).size, 8, 'row ids do not collide between pages');
    assert.match(result.details.summary, /PageSpeed score for your product page/);
    assert.equal(result.details.contextValue, 'Mobile 50 · Desktop 50');
    assert.match(result.findings[0]!.evidence.join(' '), /product page/);
  });
});
