// ─── Google Merchant Center and Business Profile connectors (npm test) ──────────────────────────────
// Both ride the one Google grant the store already has. What is proven here, against a local stand-in for Google
// (nothing leaves the machine):
//   - the extra scope is asked for only when that connector's Connect is pressed, and the shared scope list is untouched;
//   - a grant without the scope is refused with "connect it", not passed to Google to fail;
//   - the merchant CHOOSES the account / location, and only one the login can really read is accepted;
//   - the data is what Google answered, unit by unit: counts, sums, absent days as zero, an absent figure as null;
//   - a failure is named for what it is (project not registered, API not enabled, throttled) and is recorded against
//     that connector alone, never against the grant or another connector;
//   - disconnecting forgets the choice, and reconnecting for something else does not wipe it.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, before, beforeEach, describe, it } from 'node:test';
import { call, db, env, makeTenant, schema, startApp, stopApp } from './helpers/qa-tenant-isolation.js';

const { and, eq } = await import('drizzle-orm');
const { signGoogleState } = await import('../lib/jwt.js');
const { handleGoogleCallback, finishGoogleConnection } = await import('../services/google-oauth.service.js');
const { readDocument } = await import('../services/store-document.service.js');

type Tenant = Awaited<ReturnType<typeof makeTenant>>;
let a: Tenant;

const BASE = 'https://www.googleapis.com/auth/webmasters.readonly https://www.googleapis.com/auth/analytics.readonly https://www.googleapis.com/auth/userinfo.email';
const MERCHANT = 'https://www.googleapis.com/auth/content';
const BUSINESS = 'https://www.googleapis.com/auth/business.manage';

const realFetch = globalThis.fetch;
let grantedScope = BASE;
/** Per-test answers, keyed by a fragment of the URL. The first fragment found in the URL wins. */
let answers: Array<[string, (url: URL) => Response]> = [];
const requested: string[] = [];
const requestMethods = new Set<string>();

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const googleError = (status: number, googleStatus: string, message: string, reason?: string) =>
  json({ error: { code: status, status: googleStatus, message, ...(reason ? { details: [{ reason }] } : {}) } }, status);
const answer = (fragment: string, handler: (url: URL) => Response) => { answers.unshift([fragment, handler]); };

before(async () => {
  await startApp();
  a = await makeTenant('gmb-a');
  (env as Record<string, unknown>).googleClientId = 'qa-fake-google-client';
  (env as Record<string, unknown>).googleClientSecret = 'qa-fake-google-secret';
  const blocking = globalThis.fetch;
  globalThis.fetch = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = String(typeof input === 'string' || input instanceof URL ? input : input.url);
    if (url.startsWith('https://oauth2.googleapis.com/')) {
      return json({ access_token: 'qa-access', refresh_token: 'qa-refresh', expires_in: 3600, scope: grantedScope });
    }
    if (url.startsWith('https://www.googleapis.com/oauth2/')) return json({ email: 'merchant@gmail.example' });
    if (/^https:\/\/(merchantapi|mybusiness\w*|businessprofileperformance)\.googleapis\.com/.test(url)) {
      requested.push(url);
      requestMethods.add((init?.method ?? 'GET').toUpperCase());
      const parsed = new URL(url);
      for (const [fragment, handler] of answers) if (url.includes(fragment)) return handler(parsed);
      return googleError(404, 'NOT_FOUND', 'unexpected request in this test');
    }
    return blocking(input, init);
  }) as typeof fetch;
});
after(async () => {
  globalThis.fetch = realFetch;
  await stopApp();
});
beforeEach(async () => {
  grantedScope = BASE;
  answers = [];
  requested.length = 0;
  await db.delete(schema.googleConnections).where(eq(schema.googleConnections.storeId, a.storeId));
  for (const provider of ['search-console', 'analytics', 'merchant-center', 'business-profile']) {
    await db.delete(schema.integrations).where(and(eq(schema.integrations.storeId, a.storeId), eq(schema.integrations.provider, provider)));
  }
  for (const slug of ['sys:google-grant', 'sys:merchant-center-account', 'sys:business-profile-location']) {
    await db.delete(schema.pageSettings).where(and(eq(schema.pageSettings.storeId, a.storeId), eq(schema.pageSettings.slug, slug)));
  }
});

/** Connects Google for the store with the scopes the stand-in grants. */
async function connect(scope: string) {
  grantedScope = scope;
  const { grant } = await handleGoogleCallback({ code: 'qa-code', state: signGoogleState(a.userId, a.storeId) });
  await finishGoogleConnection(a.userId, a.storeId, grant);
}
const get = (path: string) => call(path, { token: a.token() });
const send = (path: string, method: string, body?: unknown) => call(path, { method, token: a.token(), ...(body === undefined ? {} : { body }) });
const rowOf = async (provider: string) => (await db.select().from(schema.integrations).where(and(eq(schema.integrations.storeId, a.storeId), eq(schema.integrations.provider, provider))))[0] ?? null;

describe('asking for the scope', () => {
  it('adds the Merchant Center scope only when Merchant Center is being connected', async () => {
    const plain = new URL((await get('/api/google/auth-url')).json.data.url);
    assert.ok(!plain.searchParams.get('scope')!.includes(MERCHANT) && !plain.searchParams.get('scope')!.includes(BUSINESS), 'the base connect link asks for neither');

    const merchant = new URL((await get('/api/google/auth-url?feature=merchant-center')).json.data.url);
    const scopes = merchant.searchParams.get('scope')!.split(' ');
    assert.ok(scopes.includes(MERCHANT));
    assert.ok(scopes.includes('https://www.googleapis.com/auth/webmasters.readonly'), 'the base scopes stay');
    assert.ok(!scopes.includes(BUSINESS));
    assert.equal(merchant.searchParams.get('include_granted_scopes'), 'true');
    assert.equal(merchant.searchParams.get('access_type'), 'offline');
  });

  it('adds the Business Profile scope only when Business Profile is being connected, and refuses an unknown feature', async () => {
    const business = new URL((await get('/api/google/auth-url?feature=business-profile')).json.data.url);
    const scopes = business.searchParams.get('scope')!.split(' ');
    assert.ok(scopes.includes(BUSINESS));
    assert.ok(!scopes.includes(MERCHANT));
    assert.equal((await get('/api/google/auth-url?feature=drive')).status, 400);
  });

  it('keeps both scopes out of the shared list every merchant is asked for', () => {
    const source = readFileSync(new URL('../services/google-oauth.service.ts', import.meta.url), 'utf8');
    const shared = source.slice(source.indexOf('const SCOPES = ['), source.indexOf(".join(' ');", source.indexOf('const SCOPES = [')));
    assert.ok(!shared.includes('auth/content') && !shared.includes('business.manage'));
  });

  it('only reads: neither connector issues a request that changes anything', () => {
    for (const file of ['merchant-center.service.ts', 'business-profile.service.ts', 'google-api.ts']) {
      const source = readFileSync(new URL(`../services/${file}`, import.meta.url), 'utf8');
      assert.ok(!/method:\s*'(POST|PUT|PATCH|DELETE)'/.test(source), `${file} sends a request that is not a read`);
    }
  });
});

describe('a grant without the scope', () => {
  it('is told to connect the connector, and Google is never asked', async () => {
    await connect(BASE);
    const merchant = await get('/api/google/merchant/accounts');
    assert.equal(merchant.status, 409);
    assert.equal(merchant.json.code, 'MERCHANT_SCOPE_MISSING');
    const business = await get('/api/google/business/locations');
    assert.equal(business.status, 409);
    assert.equal(business.json.code, 'BUSINESS_SCOPE_MISSING');
    assert.deepEqual(requested, []);
  });

  it('shows neither connector as connected, and writes no row for them', async () => {
    await connect(BASE);
    assert.equal(await rowOf('merchant-center'), null);
    assert.equal(await rowOf('business-profile'), null);
    const status = (await get('/api/google/merchant/status')).json.data;
    assert.equal(status.connected, true);
    assert.equal(status.scopeGranted, false);
    assert.equal(status.accountId, null);
  });

  it('is not connected at all before Google is', async () => {
    const reply = await get('/api/google/merchant/accounts');
    assert.equal(reply.status, 409);
    assert.equal(reply.json.code, 'GOOGLE_NOT_CONNECTED');
  });
});

describe('Merchant Center', () => {
  const accounts = () => answer('/accounts/v1/accounts', () => json({ accounts: [
    { name: 'accounts/111', accountId: '111', accountName: 'Main shop' },
    { name: 'accounts/222', accountId: '222', accountName: 'Sandbox', testAccount: true },
  ] }));

  it('connects with the scope and lists only what the login can read', async () => {
    await connect(`${BASE} ${MERCHANT}`);
    assert.equal((await rowOf('merchant-center'))?.status, 'connected');
    accounts();
    const reply = await get('/api/google/merchant/accounts');
    assert.equal(reply.status, 200, reply.text);
    assert.deepEqual(reply.json.data.map((account: { accountId: string }) => account.accountId), ['111', '222']);
    assert.equal(reply.json.data[1].testAccount, true);
  });

  it('follows every page of accounts', async () => {
    await connect(`${BASE} ${MERCHANT}`);
    answer('/accounts/v1/accounts', (url) => url.searchParams.get('pageToken')
      ? json({ accounts: [{ accountId: '333', accountName: 'Second page' }] })
      : json({ accounts: [{ accountId: '111', accountName: 'First page' }], nextPageToken: 'p2' }));
    const reply = await get('/api/google/merchant/accounts');
    assert.deepEqual(reply.json.data.map((account: { accountId: string }) => account.accountId), ['111', '333']);
  });

  it('accepts a chosen account the login can read, and refuses one it cannot', async () => {
    await connect(`${BASE} ${MERCHANT}`);
    accounts();
    const refused = await send('/api/google/merchant/account', 'POST', { accountId: '999' });
    assert.equal(refused.status, 400);
    assert.equal(refused.json.code, 'MERCHANT_ACCOUNT_INVALID');
    assert.equal(await readDocument(a.storeId, 'merchant-center-account'), null, 'a refused choice is not kept');

    const chosen = await send('/api/google/merchant/account', 'POST', { accountId: '111' });
    assert.equal(chosen.status, 200, chosen.text);
    assert.equal(chosen.json.data.accountId, '111');
    assert.equal(chosen.json.data.accountName, 'Main shop');
    assert.equal((await rowOf('merchant-center'))?.accountDetail, 'Main shop');
  });

  it('rejects an id that is not digits before it reaches Google', async () => {
    await connect(`${BASE} ${MERCHANT}`);
    const reply = await send('/api/google/merchant/account', 'POST', { accountId: '../../x' });
    assert.equal(reply.status, 400);
    assert.deepEqual(requested, []);
  });

  async function chooseAccount() {
    await connect(`${BASE} ${MERCHANT}`);
    accounts();
    await send('/api/google/merchant/account', 'POST', { accountId: '111' });
    requested.length = 0;
  }

  it('asks which account to use before reading a feed', async () => {
    await connect(`${BASE} ${MERCHANT}`);
    const reply = await get('/api/google/merchant/feed');
    assert.equal(reply.status, 409);
    assert.equal(reply.json.code, 'MERCHANT_ACCOUNT_NOT_SELECTED');
  });

  it('reports Google’s own counts, issues and the attributes the products carry', async () => {
    await chooseAccount();
    answer('/aggregateProductStatuses', () => json({ aggregateProductStatuses: [
      { reportingContext: 'SHOPPING_ADS', country: 'US', stats: { activeCount: '8', pendingCount: '1', disapprovedCount: '2', expiringCount: '0' }, itemLevelIssues: [
        { code: 'missing_gtin', severity: 'DEMOTED', attribute: 'gtin', description: 'Missing GTIN', productCount: '3' },
        { code: 'image_link_broken', severity: 'DISAPPROVED', description: 'Image unreachable', productCount: '2', documentationUri: 'https://support.google.com/x' },
      ] },
      { reportingContext: 'FREE_LISTINGS', country: 'US', stats: { activeCount: '9' }, itemLevelIssues: [
        { code: 'missing_gtin', severity: 'DEMOTED', productCount: '5' },
      ] },
    ] }));
    answer('/products/v1/accounts/111/products', () => json({ products: [
      { productAttributes: { gtins: ['0123456789012'], brand: 'Acme', mpn: 'A-1', price: { amountMicros: '19990000', currencyCode: 'USD' }, availability: 'IN_STOCK' } },
      { productAttributes: { brand: 'Acme', price: { amountMicros: '5000000' }, availability: 'OUT_OF_STOCK', identifierExists: false } },
      { productAttributes: { gtins: [], availability: 'PREORDER', price: { amountMicros: '0' } } },
      {},
    ] }));

    const reply = await get('/api/google/merchant/feed');
    assert.equal(reply.status, 200, reply.text);
    const feed = reply.json.data;
    assert.equal(feed.accountId, '111');
    // Destinations are Google's rows, one per context and country, largest first.
    assert.equal(feed.destinations.length, 2);
    assert.equal(feed.destinations[0].reportingContext, 'SHOPPING_ADS', 'the busiest destination first');
    const ads = feed.destinations.find((row: { reportingContext: string }) => row.reportingContext === 'SHOPPING_ADS');
    assert.deepEqual([ads.active, ads.pending, ads.disapproved, ads.expiring], [8, 1, 2, 0]);
    // The same issue in two destinations is one issue, at the larger count — they overlap, so they are not added.
    const gtin = feed.issues.find((issue: { code: string }) => issue.code === 'missing_gtin');
    assert.equal(gtin.productCount, 5);
    assert.equal(feed.issues[0].code, 'image_link_broken', 'disapproved issues come first');
    assert.deepEqual(feed.catalogue, {
      productsRead: 4, complete: true, withGtin: 1, withBrand: 2, withMpn: 1, declaredNoIdentifier: 1,
      withPrice: 2, inStock: 1, outOfStock: 1, otherAvailability: 2,
    });
    assert.equal(feed.statusesNote, null);

    const row = await rowOf('merchant-center');
    assert.ok(row?.lastSyncedAt, 'a read is recorded against this connector');
    assert.equal(row?.status, 'connected');
  });

  it('says the product sample is a sample when Google has more than was read', async () => {
    await chooseAccount();
    answer('/aggregateProductStatuses', () => json({}));
    // An endless feed: every page points at another.
    answer('/products/v1/accounts/111/products', () => json({ products: [{}, {}], nextPageToken: 'more' }));
    const feed = (await get('/api/google/merchant/feed')).json.data;
    assert.equal(feed.catalogue.complete, false);
    assert.equal(feed.catalogue.productsRead, 6, 'three pages of two');
  });

  it('reports a feed with nothing wrong as no issues, not as a failure', async () => {
    await chooseAccount();
    answer('/aggregateProductStatuses', () => json({ aggregateProductStatuses: [{ reportingContext: 'SHOPPING_ADS', country: 'GB', stats: { activeCount: '4' } }] }));
    answer('/products/v1/accounts/111/products', () => json({}));
    const feed = (await get('/api/google/merchant/feed')).json.data;
    assert.deepEqual(feed.issues, []);
    assert.equal(feed.catalogue.productsRead, 0);
    assert.equal(feed.destinations[0].active, 4);
  });

  it('keeps the catalogue and says so when Google gives no statuses for this kind of account', async () => {
    await chooseAccount();
    answer('/aggregateProductStatuses', () => googleError(400, 'INVALID_ARGUMENT', 'not a standalone account'));
    answer('/products/v1/accounts/111/products', () => json({ products: [{ productAttributes: { brand: 'Acme' } }] }));
    const feed = (await get('/api/google/merchant/feed')).json.data;
    assert.equal(feed.destinations, null);
    assert.deepEqual(feed.issues, []);
    assert.match(feed.statusesNote, /sub-account/);
    assert.equal(feed.catalogue.productsRead, 1);
  });

  it('names an unregistered project as that, without marking the Google grant dead', async () => {
    await chooseAccount();
    answer('/aggregateProductStatuses', () => googleError(401, 'UNAUTHENTICATED', 'GCP project 482913 is not registered with the merchant account', 'GCP_NOT_REGISTERED'));
    answer('/products/v1/accounts/111/products', () => googleError(401, 'UNAUTHENTICATED', 'GCP project 482913 is not registered with the merchant account', 'GCP_NOT_REGISTERED'));
    const reply = await get('/api/google/merchant/feed');
    assert.equal(reply.status, 409);
    assert.equal(reply.json.code, 'MERCHANT_GCP_NOT_REGISTERED');
    assert.ok(!reply.text.includes('482913'), 'Google’s own text is not passed on');
    const row = await rowOf('merchant-center');
    assert.equal(row?.status, 'needs_attention');
    assert.match(row?.notice ?? '', /registered/);
    const [connection] = await db.select().from(schema.googleConnections).where(eq(schema.googleConnections.storeId, a.storeId));
    assert.equal(connection!.lastError, null, 'the grant itself is fine');
    assert.equal((await rowOf('search-console'))?.status, 'connected', 'Search Console is not blamed');
  });

  it('names a disabled API as that', async () => {
    await chooseAccount();
    answer('/accounts/v1/accounts', () => googleError(403, 'PERMISSION_DENIED', 'Merchant API has not been used in project 9 before or it is disabled', 'SERVICE_DISABLED'));
    const reply = await get('/api/google/merchant/accounts');
    assert.equal(reply.status, 503);
    assert.equal(reply.json.code, 'MERCHANT_API_DISABLED');
  });

  it('treats a throttled request as a pause, not a broken connection', async () => {
    await chooseAccount();
    answer('/aggregateProductStatuses', () => googleError(429, 'RESOURCE_EXHAUSTED', 'slow down'));
    answer('/products/v1/accounts/111/products', () => json({}));
    const reply = await get('/api/google/merchant/feed');
    assert.equal(reply.status, 503);
    assert.equal(reply.json.code, 'MERCHANT_RATE_LIMITED');
    assert.equal((await rowOf('merchant-center'))?.status, 'connected');
  });

  it('treats an answer that is not JSON as no answer, not as an empty feed', async () => {
    await chooseAccount();
    answer('/aggregateProductStatuses', () => new Response('<html>proxy error</html>', { status: 200 }));
    answer('/products/v1/accounts/111/products', () => json({}));
    const reply = await get('/api/google/merchant/feed');
    assert.equal(reply.status, 502);
    assert.equal(reply.json.code, 'MERCHANT_UNAVAILABLE');
  });

  it('lets the merchant pick another account without ending the connection', async () => {
    await chooseAccount();
    const reply = await send('/api/google/merchant/account', 'DELETE');
    assert.equal(reply.status, 200);
    assert.equal(reply.json.data.accountId, null);
    assert.equal(reply.json.data.scopeGranted, true);
    assert.equal((await rowOf('merchant-center'))?.status, 'connected');
  });

  it('is not writable through the integrations route', async () => {
    const reply = await call('/api/integrations/merchant-center', { method: 'PATCH', token: a.token(), body: { status: 'connected', accountDetail: 'forged' } });
    assert.ok(reply.status >= 400, `PATCH answered ${reply.status}`);
    assert.equal(await rowOf('merchant-center'), null);
  });
});

describe('Business Profile', () => {
  const connectBusiness = async () => {
    await connect(`${BASE} ${BUSINESS}`);
    answer('/v1/accounts/55/locations', (url) => {
      assert.ok(url.searchParams.get('readMask'), 'Google rejects a locations list with no readMask');
      return json({ locations: [
        { name: 'locations/777', title: 'Downtown', storefrontAddress: { addressLines: ['1 Main St'], locality: 'Springfield', postalCode: '12345' }, websiteUri: 'https://shop.example' },
        { name: 'locations/888', title: 'Airport' },
      ] });
    });
    answer('mybusinessaccountmanagement.googleapis.com/v1/accounts', () => json({ accounts: [{ name: 'accounts/55', accountName: 'Shop group' }] }));
  };

  it('lists each location with its account, so the same id under two accounts stays apart', async () => {
    await connectBusiness();
    const reply = await get('/api/google/business/locations');
    assert.equal(reply.status, 200, reply.text);
    assert.deepEqual(reply.json.data[0], { accountId: '55', locationId: '777', title: 'Downtown', address: '1 Main St, Springfield, 12345', website: 'https://shop.example' });
    assert.equal(reply.json.data[1].address, null);
  });

  it('accepts a location the login manages and refuses one it does not', async () => {
    await connectBusiness();
    const refused = await send('/api/google/business/location', 'POST', { accountId: '55', locationId: '999' });
    assert.equal(refused.status, 400);
    assert.equal(refused.json.code, 'BUSINESS_LOCATION_INVALID');
    const wrongAccount = await send('/api/google/business/location', 'POST', { accountId: '56', locationId: '777' });
    assert.equal(wrongAccount.status, 400, 'a real location under the wrong account is not selectable');

    const chosen = await send('/api/google/business/location', 'POST', { accountId: '55', locationId: '777' });
    assert.equal(chosen.status, 200, chosen.text);
    assert.equal(chosen.json.data.locationName, 'Downtown');
    assert.equal((await rowOf('business-profile'))?.accountDetail, 'Downtown');
  });

  async function chooseLocation() {
    await connectBusiness();
    await send('/api/google/business/location', 'POST', { accountId: '55', locationId: '777' });
    requested.length = 0;
  }

  const listing = () => answer('mybusinessbusinessinformation.googleapis.com/v1/locations/777', () => json({
    name: 'locations/777', title: 'Downtown', websiteUri: 'https://shop.example',
    phoneNumbers: { primaryPhone: '+1 555 0100' }, categories: { primaryCategory: { displayName: 'Shoe store' } },
    regularHours: { periods: [{ openDay: 'MONDAY' }] }, openInfo: { status: 'OPEN' },
    metadata: { hasVoiceOfMerchant: true, mapsUri: 'https://maps.google.com/?cid=1' },
  }));
  const performance = () => answer('fetchMultiDailyMetricsTimeSeries', () => json({ multiDailyMetricTimeSeries: [{ dailyMetricTimeSeries: [
    // Google omits a day whose value is 0, so the day with no `value` is a real zero.
    { dailyMetric: 'BUSINESS_IMPRESSIONS_MOBILE_SEARCH', timeSeries: { datedValues: [{ date: { year: 2026, month: 12, day: 1 }, value: '40' }, { date: { year: 2026, month: 12, day: 2 } }, { date: { year: 2026, month: 12, day: 3 }, value: '2' }] } },
    { dailyMetric: 'BUSINESS_IMPRESSIONS_DESKTOP_MAPS', timeSeries: { datedValues: [{ value: '8' }] } },
    { dailyMetric: 'WEBSITE_CLICKS', timeSeries: { datedValues: [{ value: '5' }, { value: '6' }] } },
    { dailyMetric: 'CALL_CLICKS', timeSeries: { datedValues: [{ value: '1' }] } },
  ] }] }));

  it('reports the listing, the summed activity and the rating Google gave', async () => {
    await chooseLocation();
    listing();
    performance();
    answer('/v4/accounts/55/locations/777/reviews', () => json({ averageRating: 4.6, totalReviewCount: 132, reviews: [{ comment: 'private words', reviewer: { displayName: 'A Person' } }] }));

    const reply = await get('/api/google/business/profile?days=28');
    assert.equal(reply.status, 200, reply.text);
    const data = reply.json.data;
    assert.deepEqual(data.listing, {
      title: 'Downtown', address: null, website: 'https://shop.example', phone: '+1 555 0100',
      primaryCategory: 'Shoe store', hasHours: true, openStatus: 'OPEN', verified: true, mapsUri: 'https://maps.google.com/?cid=1',
    });
    assert.equal(data.performance.impressions.total, 50);
    assert.equal(data.performance.impressions.searchMobile, 42);
    assert.equal(data.performance.impressions.mapsDesktop, 8);
    assert.equal(data.performance.impressions.mapsMobile, 0, 'a metric Google did not send is zero');
    assert.deepEqual(data.performance.actions, { websiteClicks: 11, callClicks: 1, directionRequests: 0, messages: 0, bookings: 0 });
    assert.match(data.performance.startDate, /^\d{4}-\d\d-\d\d$/);
    assert.deepEqual(data.reviews, { averageRating: 4.6, totalReviewCount: 132 });
    assert.ok(!reply.text.includes('private words') && !reply.text.includes('A Person'), 'no review text or reviewer name is passed on');
    assert.ok((await rowOf('business-profile'))?.lastSyncedAt);
  });

  it('sends the date window and every metric Google needs', async () => {
    await chooseLocation();
    listing();
    performance();
    answer('/reviews', () => json({}));
    await get('/api/google/business/profile?days=28');
    const url = new URL(requested.find((request) => request.includes('fetchMultiDailyMetricsTimeSeries'))!);
    assert.ok(url.searchParams.getAll('dailyMetrics').includes('WEBSITE_CLICKS'));
    assert.ok(url.searchParams.getAll('dailyMetrics').length >= 9);
    assert.ok(url.searchParams.get('dailyRange.start_date.year'));
    assert.ok(url.searchParams.get('dailyRange.end_date.day'));
  });

  it('keeps everything else and says why when the reviews API will not answer', async () => {
    await chooseLocation();
    listing();
    performance();
    answer('/reviews', () => googleError(403, 'PERMISSION_DENIED', 'My Business API has not been used in project 9', 'SERVICE_DISABLED'));
    const reply = await get('/api/google/business/profile');
    assert.equal(reply.status, 200, reply.text);
    assert.equal(reply.json.data.reviews, null, 'an unread rating is null, never 0');
    assert.match(reply.json.data.reviewsNote, /not enabled/);
    assert.equal(reply.json.data.listing.title, 'Downtown');
    assert.equal((await rowOf('business-profile'))?.status, 'connected', 'the read that worked is what the row records');
  });

  it('names a disabled API and a throttled project for what they are', async () => {
    await chooseLocation();
    answer('mybusinessaccountmanagement.googleapis.com/v1/accounts', () => googleError(403, 'PERMISSION_DENIED', 'has not been used in project 9', 'SERVICE_DISABLED'));
    const disabled = await get('/api/google/business/locations');
    assert.equal(disabled.status, 503);
    assert.equal(disabled.json.code, 'BUSINESS_API_DISABLED');

    answers = [];
    answer('mybusinessaccountmanagement.googleapis.com/v1/accounts', () => googleError(429, 'RESOURCE_EXHAUSTED', 'Quota exceeded'));
    const throttled = await get('/api/google/business/locations');
    assert.equal(throttled.status, 503);
    assert.equal(throttled.json.code, 'BUSINESS_RATE_LIMITED');
    assert.match(throttled.json.error ?? throttled.json.message ?? throttled.text, /approved/);
  });

  it('asks which location to use before reading a profile', async () => {
    await connectBusiness();
    const reply = await get('/api/google/business/profile');
    assert.equal(reply.status, 409);
    assert.equal(reply.json.code, 'BUSINESS_LOCATION_NOT_SELECTED');
  });
});

describe('disconnecting and reconnecting', () => {
  it('forgets both choices and marks both connectors not connected', async () => {
    await connect(`${BASE} ${MERCHANT} ${BUSINESS}`);
    answer('/accounts/v1/accounts', () => json({ accounts: [{ accountId: '111', accountName: 'Main shop' }] }));
    answer('mybusinessaccountmanagement.googleapis.com/v1/accounts', () => json({ accounts: [{ name: 'accounts/55' }] }));
    answer('/v1/accounts/55/locations', () => json({ locations: [{ name: 'locations/777', title: 'Downtown' }] }));
    await send('/api/google/merchant/account', 'POST', { accountId: '111' });
    await send('/api/google/business/location', 'POST', { accountId: '55', locationId: '777' });
    assert.ok(await readDocument(a.storeId, 'merchant-center-account'));
    assert.ok(await readDocument(a.storeId, 'business-profile-location'));

    assert.equal((await send('/api/google/disconnect', 'POST')).status, 200);
    assert.equal(await readDocument(a.storeId, 'merchant-center-account'), null);
    assert.equal(await readDocument(a.storeId, 'business-profile-location'), null);
    assert.equal((await rowOf('merchant-center'))?.status, 'not_connected');
    assert.equal((await rowOf('business-profile'))?.status, 'not_connected');
  });

  it('keeps the chosen account when Google is reconnected for something else', async () => {
    await connect(`${BASE} ${MERCHANT}`);
    answer('/accounts/v1/accounts', () => json({ accounts: [{ accountId: '111', accountName: 'Main shop' }] }));
    await send('/api/google/merchant/account', 'POST', { accountId: '111' });
    // Reconnect through the base flow; Google folds the earlier grant in, so the scope is still there.
    await connect(`${BASE} ${MERCHANT}`);
    assert.equal((await rowOf('merchant-center'))?.accountDetail, 'Main shop');
    assert.equal((await get('/api/google/merchant/status')).json.data.accountId, '111');
  });

  it('marks a connector that lost its scope as not connected', async () => {
    await connect(`${BASE} ${MERCHANT}`);
    assert.equal((await rowOf('merchant-center'))?.status, 'connected');
    await connect(BASE);
    assert.equal((await rowOf('merchant-center'))?.status, 'not_connected');
  });
});
