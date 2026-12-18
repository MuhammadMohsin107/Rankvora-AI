// ─── PageSpeed: the address measured comes from Shopify, not from a field the merchant types (audit M18) (npm test) ───
// The store record's address (`stores.url`) is editable in Settings and in guided setup. The speed test used it as the
// page to measure, and shows the result as "your store's performance" — so a merchant could aim that number at any
// site on the internet. The address measured is now the one Shopify reported (the primary domain it last gave us, or
// the connected shop's own address); the saved address is used only when it is one of those hosts.
// Google is a stand-in for every test here (globalThis.fetch is replaced, nothing leaves the machine); the database is
// the in-memory one built from the real D1 migration.

import assert from 'node:assert/strict';
import { after, beforeEach, describe, it } from 'node:test';

await import('./helpers/database.js');
const { db } = await import('../db/client.js');
const { insertReturning } = await import('../db/returning.js');
const { pagespeedReports, shopifyConnections, stores, users } = await import('../db/schema.js');
const service = await import('../services/pagespeed.service.js');
const { factsFromShop } = await import('../services/store-profile.service.js');

const realFetch = globalThis.fetch;
after(() => { globalThis.fetch = realFetch; });

/** Every URL Google was asked to measure, in order. */
let asked: string[] = [];

const lighthouse = (url: string) => new Response(JSON.stringify({
  lighthouseResult: {
    finalDisplayedUrl: url,
    categories: { performance: { score: 0.5 } },
    audits: { 'largest-contentful-paint': { numericValue: 5000 }, 'cumulative-layout-shift': { numericValue: 0.02 } },
  },
}), { status: 200 });

beforeEach(() => {
  asked = [];
  globalThis.fetch = (async (input: Parameters<typeof fetch>[0]) => {
    const endpoint = new URL(String(input));
    assert.equal(endpoint.host, 'www.googleapis.com');
    const url = endpoint.searchParams.get('url')!;
    asked.push(url);
    return lighthouse(url);
  }) as typeof fetch;
});

interface ShopOptions {
  /** What the store record's address field holds (given the shop's own address, when it is to be that). */
  saved: string | ((myshopify: string) => string);
  /** The primary domain Shopify last reported (stores.shopify_profile); none when never read. */
  reported?: string;
  /** The shop that report was read from. Defaults to the connected shop. */
  reportedFrom?: string;
  /** False: the shop is not connected (never was, or uninstalled). */
  connected?: boolean;
}

let counter = 0;
async function shop(options: ShopOptions) {
  counter += 1;
  const myshopify = `brand${counter}.myshopify.com`;
  const user = await insertReturning(users, { fullName: 'T', email: `address${counter}@example.com` });
  const store = await insertReturning(stores, {
    ownerId: user.id, workspaceName: 'W', name: 'S', url: typeof options.saved === 'function' ? options.saved(myshopify) : options.saved, platform: 'Shopify',
    industry: 'x', country: 'PK', timezone: 'UTC', currency: 'PKR',
    shopifyProfile: options.reported
      ? factsFromShop({ shopDomain: options.reportedFrom ?? myshopify, name: 'S', primaryUrl: options.reported, country: 'Pakistan', currency: 'PKR', timezone: 'UTC' })
      : null,
  });
  if (options.connected !== false) {
    await db.insert(shopifyConnections).values({ storeId: store.id, shopDomain: myshopify, accessTokenEncrypted: 'x', scope: 'x' });
  }
  return { store, myshopify };
}

describe('the address that is measured comes from Shopify (M18)', () => {
  it('measures the connected shop, not an address typed into the store record', async () => {
    const { store, myshopify } = await shop({ saved: 'https://typed-elsewhere.example' });

    assert.equal((await service.getPageSpeedStatus(store.id)).storefrontUrl, `https://${myshopify}`);
    const status = await service.runPageSpeedMeasurement(store.id);

    assert.deepEqual(asked, [`https://${myshopify}`, `https://${myshopify}`], 'Google was asked about a host Shopify never reported');
    assert.equal(status.storefrontUrl, `https://${myshopify}`);
    assert.deepEqual(status.reports.map((report) => report.requestedUrl), [`https://${myshopify}`, `https://${myshopify}`]);
  });

  it('prefers the primary domain Shopify reported to an address typed elsewhere', async () => {
    const { store } = await shop({ saved: 'https://typed-elsewhere.example', reported: 'https://www.the-brand.example' });

    assert.equal((await service.getPageSpeedStatus(store.id)).storefrontUrl, 'https://www.the-brand.example');
    await service.runPageSpeedMeasurement(store.id);
    assert.deepEqual(asked, ['https://www.the-brand.example', 'https://www.the-brand.example']);
  });

  describe('keeps the saved address when its host is one Shopify reported', () => {
    const cases: Array<[string, ShopOptions, (myshopify: string) => string]> = [
      ['the primary domain, saved with a path', { saved: 'https://the-brand.example/pages/about?x=1', reported: 'https://the-brand.example' }, () => 'https://the-brand.example'],
      ['the primary domain, saved with a "www." Shopify did not report', { saved: 'https://www.the-brand.example', reported: 'https://the-brand.example' }, () => 'https://www.the-brand.example'],
      ['the primary domain, saved without the "www." Shopify reported', { saved: 'https://the-brand.example', reported: 'https://www.the-brand.example' }, () => 'https://the-brand.example'],
      ['the shop\'s own address, with a custom domain reported as well', { saved: (myshopify) => `https://${myshopify}`, reported: 'https://the-brand.example' }, (myshopify) => `https://${myshopify}`],
      ['the shop\'s own address, before any profile was read', { saved: (myshopify) => `https://${myshopify}` }, (myshopify) => `https://${myshopify}`],
    ];
    for (const [name, options, expected] of cases) {
      it(name, async () => {
        const { store, myshopify } = await shop(options);
        assert.equal((await service.getPageSpeedStatus(store.id)).storefrontUrl, expected(myshopify));
      });
    }
  });

  it('does not trust what Shopify reported for a different shop than the connected one', async () => {
    const { store, myshopify } = await shop({
      saved: 'https://the-old-brand.example', reported: 'https://the-old-brand.example', reportedFrom: 'the-old-shop.myshopify.com',
    });
    assert.equal((await service.getPageSpeedStatus(store.id)).storefrontUrl, `https://${myshopify}`);
  });

  it('measures nothing for a store Shopify has reported nothing about, whatever the store record says', async () => {
    const { store } = await shop({ saved: 'https://typed-elsewhere.example', connected: false });

    const status = await service.getPageSpeedStatus(store.id);
    assert.equal(status.storefrontUrl, null);
    await assert.rejects(service.runPageSpeedMeasurement(store.id), { code: 'PAGESPEED_NO_STOREFRONT' });
    await assert.rejects(service.runPageSpeedPageMeasurement(store.id, 'product', 'https://typed-elsewhere.example/products/x'), { code: 'PAGESPEED_NO_STOREFRONT' });
    assert.deepEqual(asked, []);
    assert.deepEqual((await service.pageSpeedInputs(store.id)).reports, []);
  });

  it('still measures the primary domain of a shop that is no longer connected, since Shopify reported it', async () => {
    const { store } = await shop({ saved: 'https://typed-elsewhere.example', reported: 'https://the-brand.example', connected: false });
    assert.equal((await service.getPageSpeedStatus(store.id)).storefrontUrl, 'https://the-brand.example');
  });

  it('measures a product page on the shop\'s address, and refuses a typed one', async () => {
    const { store, myshopify } = await shop({ saved: 'https://typed-elsewhere.example' });

    await service.runPageSpeedPageMeasurement(store.id, 'product', '/products/linen-shirt');
    assert.deepEqual(asked, [`https://${myshopify}/products/linen-shirt`, `https://${myshopify}/products/linen-shirt`]);

    asked = [];
    await assert.rejects(
      service.runPageSpeedPageMeasurement(store.id, 'product', 'https://typed-elsewhere.example/products/linen-shirt'),
      (error: Error) => /not on your store/.test(error.message),
    );
    assert.deepEqual(asked, []);
  });

  it('does not show a reading of an address that is not the store\'s, as the store\'s', async () => {
    const { store, myshopify } = await shop({ saved: 'https://typed-elsewhere.example' });
    // Taken while the typed address was being measured.
    await db.insert(pagespeedReports).values({
      storeId: store.id, requestedUrl: 'https://typed-elsewhere.example', finalUrl: 'https://typed-elsewhere.example/', strategy: 'mobile',
      performanceScore: 99, lab: { lcpMs: 800, cls: 0, tbtMs: 0, fcpMs: 500, speedIndexMs: 900, ttiMs: 900, serverResponseMs: 50 },
      field: null, opportunities: [], lighthouseVersion: null, analyzedAt: null, fetchedAt: new Date(),
    });

    const status = await service.getPageSpeedStatus(store.id);
    assert.equal(status.storefrontUrl, `https://${myshopify}`);
    assert.deepEqual(status.reports, []);
    assert.equal(status.lastMeasuredAt, null);
  });
});
