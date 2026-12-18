// ─── Keeping a Shopify connection alive without throwing it away (npm test) ───
// Shopify's expiring offline tokens last an hour and are renewed with a refresh token. Two things used
// to go wrong, and both ended with a healthy connection marked "authorization expired" and the merchant
// told to reconnect:
//   1. ANY failure to renew (no answer, a 503, a 429) was treated as Shopify refusing the refresh token,
//      so a blip wiped both tokens.
//   2. A client kept the token it was built with. A run that outlived that token's hour (a long audit)
//      got a 401, and a 401 was final.
// Only Shopify's HTTP endpoints are stubbed here. The encryption, the database and the decisions are the
// real code.

import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';

process.env.SHOPIFY_API_KEY ??= 'test-client-id';
process.env.SHOPIFY_API_SECRET ??= 'test-client-secret';
process.env.BACKEND_URL ??= 'http://localhost:5000';
process.env.TOKEN_ENCRYPTION_KEY ??= '0'.repeat(64);

await import('./helpers/database.js');

const { eq } = await import('drizzle-orm');
const { db } = await import('../db/client.js');
const { insertReturning } = await import('../db/returning.js');
const { integrations, notifications, shopifyConnections, stores, users } = await import('../db/schema.js');
const { encryptToken, decryptToken } = await import('../lib/crypto.js');
const oauth = await import('../services/shopify-oauth.service.js');
const { resolveShopifyClient } = await import('../audit-engine/store-data/index.js');
const { ShopifyClient } = await import('../audit-engine/store-data/shopify-client.js');
const { StoreDataError } = await import('../audit-engine/store-data/types.js');

interface World {
  /** The refresh token presented on each call to Shopify's token endpoint. */
  refreshCalls: string[];
  refresh: (presented: string) => Promise<Response> | Response;
  /** The access token presented on each Admin API call. */
  graphqlCalls: string[];
  graphql: (token: string) => Response;
}

let world: World;
const realFetch = globalThis.fetch;
const realPauses = { ...oauth.tokenRenewalPauses };

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const tokenResponse = (access: string, refresh: string) =>
  json({ access_token: access, scope: 'read_products', expires_in: 3600, refresh_token: refresh, refresh_token_expires_in: 7_776_000 });
/** What Shopify answers for a refresh token that is dead, replaced or expired. */
const refusal = () => json({ error: 'invalid_grant', error_description: 'This request requires an active refresh_token' }, 401);
const shopName = () => json({ data: { shop: { name: 'Test Shop' } } });

beforeEach(() => {
  world = {
    refreshCalls: [],
    refresh: () => { throw new Error('this test must not call the token endpoint'); },
    graphqlCalls: [],
    graphql: () => shopName(),
  };
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.endsWith('/admin/oauth/access_token')) {
      const presented = new URLSearchParams(String(init?.body)).get('refresh_token') ?? '';
      world.refreshCalls.push(presented);
      return world.refresh(presented);
    }
    if (url.endsWith('/graphql.json')) {
      const token = (init?.headers as Record<string, string>)['X-Shopify-Access-Token'] ?? '';
      world.graphqlCalls.push(token);
      return world.graphql(token);
    }
    throw new Error(`No test may call ${url}`);
  }) as typeof fetch;
  // The waits are real in production; a test does not sit through them.
  oauth.tokenRenewalPauses.recheckAfterRefusalMs = 0;
  oauth.tokenRenewalPauses.retryAfterNoAnswerMs = 0;
});

afterEach(() => {
  globalThis.fetch = realFetch;
  Object.assign(oauth.tokenRenewalPauses, realPauses);
});

const minutes = (n: number) => new Date(Date.now() + n * 60 * 1000);
let counter = 0;

/** What a promise rejected with; fails the test when it did not reject. */
const rejection = (promise: Promise<unknown>): Promise<Error & { code?: string; retryable?: boolean; statusCode?: number }> =>
  promise.then(() => { throw new Error('expected the promise to reject'); }, (error: unknown) => error as Error);

async function makeConnection(overrides: Partial<typeof shopifyConnections.$inferInsert> = {}) {
  counter += 1;
  const user = await insertReturning(users, { fullName: 'Renewal Test', email: `renewal${counter}@example.test`, jobTitle: 'QA' });
  const store = await insertReturning(stores, {
    ownerId: user.id, workspaceName: 'w', name: 'n', url: 'https://x.myshopify.com', platform: 'Shopify',
    industry: 'i', country: 'c', timezone: 't', currency: 'u',
  });
  await db.insert(integrations).values({ storeId: store.id, provider: 'shopify', status: 'connected' });
  const connection = await insertReturning(shopifyConnections, {
    storeId: store.id,
    shopDomain: `renewal-${counter}.myshopify.com`,
    accessTokenEncrypted: encryptToken('live-access-token'),
    scope: 'read_products',
    ...overrides,
  });
  return { connection, storeId: store.id };
}

/** A connection whose access token is spent and whose refresh token is good. */
const expired = () => makeConnection({
  accessTokenExpiresAt: minutes(-1),
  refreshTokenEncrypted: encryptToken('refresh-1'),
  refreshTokenExpiresAt: minutes(60 * 24 * 80),
});

/** A connection that looks fine by its dates, whose access token Shopify will nevertheless refuse. */
const looksFine = () => makeConnection({
  accessTokenExpiresAt: minutes(45),
  refreshTokenEncrypted: encryptToken('refresh-1'),
  refreshTokenExpiresAt: minutes(60 * 24 * 80),
});

const stored = async (id: number) => (await db.select().from(shopifyConnections).where(eq(shopifyConnections.id, id)).limit(1))[0]!;
const integrationOf = async (storeId: number) => (await db.select().from(integrations).where(eq(integrations.storeId, storeId)).limit(1))[0]!;
const expiryAlerts = async (storeId: number) =>
  (await db.select().from(notifications).where(eq(notifications.storeId, storeId))).filter((row) => row.title === 'Shopify authorization expired');

/** What another request does when it renews the connection while this one is waiting on Shopify. */
const savePair = async (id: number, access: string, refresh: string) => {
  await db
    .update(shopifyConnections)
    .set({
      accessTokenEncrypted: encryptToken(access),
      refreshTokenEncrypted: encryptToken(refresh),
      accessTokenExpiresAt: minutes(60),
      refreshTokenExpiresAt: minutes(60 * 24 * 90),
    })
    .where(eq(shopifyConnections.id, id));
};

async function assertNothingWasThrownAway(connection: Awaited<ReturnType<typeof makeConnection>>['connection'], storeId: number) {
  const after = await stored(connection.id);
  assert.equal(after.refreshTokenEncrypted, connection.refreshTokenEncrypted, 'the refresh token is still stored');
  assert.equal(after.accessTokenExpiresAt?.getTime(), connection.accessTokenExpiresAt?.getTime(), 'the expiry was not reset');
  assert.equal((await integrationOf(storeId)).status, 'connected', 'the merchant is not told to reconnect');
  assert.equal((await expiryAlerts(storeId)).length, 0, 'no "authorization expired" alert was raised');
}

describe('renewing the access token', () => {
  it('keeps the stored tokens when Shopify cannot be reached, and asks again once with the SAME refresh token', async () => {
    const { connection, storeId } = await expired();
    world.refresh = () => { throw new TypeError('fetch failed'); };

    const error = await oauth.getValidAccessToken(connection).catch((e) => e);

    assert.equal(error.code, 'SHOPIFY_UNAVAILABLE');
    assert.equal(error.statusCode, 502);
    assert.deepEqual(world.refreshCalls, ['refresh-1', 'refresh-1']);
    await assertNothingWasThrownAway(connection, storeId);
  });

  it('keeps the stored tokens when Shopify answers 503 or 429', async () => {
    for (const status of [503, 429]) {
      const { connection, storeId } = await expired();
      world.refreshCalls = [];
      world.refresh = () => new Response('<html>try later</html>', { status });

      const error = await oauth.getValidAccessToken(connection).catch((e) => e);

      assert.equal(error.code, 'SHOPIFY_UNAVAILABLE', `HTTP ${status}`);
      await assertNothingWasThrownAway(connection, storeId);
    }
  });

  it('does not take a security page or an app-credentials error for the merchant\'s refresh token being dead', async () => {
    const answers: Array<[string, () => Response]> = [
      ['an HTML 403 from a proxy', () => new Response('<html>blocked</html>', { status: 403 })],
      ['invalid_client (this app\'s own secret is wrong)', () => json({ error: 'invalid_client' }, 401)],
      ['a 402 for a frozen shop', () => new Response('', { status: 402 })],
      ['a 404 for a shop that does not exist', () => new Response('', { status: 404 })],
    ];
    for (const [label, answer] of answers) {
      const { connection, storeId } = await expired();
      world.refresh = answer;
      const error = await oauth.getValidAccessToken(connection).catch((e) => e);
      assert.equal(error.code, 'SHOPIFY_UNAVAILABLE', label);
      await assertNothingWasThrownAway(connection, storeId);
    }
  });

  it('succeeds when the second try gets through, using the same refresh token both times', async () => {
    const { connection } = await expired();
    world.refresh = (presented) => (world.refreshCalls.length === 1 ? new Response('', { status: 503 }) : tokenResponse('access-2', `after-${presented}`));

    const token = await oauth.getValidAccessToken(connection);

    assert.equal(token, 'access-2');
    assert.deepEqual(world.refreshCalls, ['refresh-1', 'refresh-1']);
    const after = await stored(connection.id);
    assert.equal(decryptToken(after.accessTokenEncrypted), 'access-2');
    assert.equal(decryptToken(after.refreshTokenEncrypted!), 'after-refresh-1');
  });

  it('does not retry a refusal', async () => {
    const { connection } = await expired();
    world.refresh = refusal;
    await oauth.getValidAccessToken(connection).catch(() => undefined);
    assert.equal(world.refreshCalls.length, 1);
  });

  it('uses the pair another request has just saved when Shopify refuses the older refresh token', async () => {
    const { connection, storeId } = await expired();
    // Another request renews the connection while this one waits on Shopify; Shopify then refuses the
    // refresh token this one was holding because the newer one has been used.
    world.refresh = async () => {
      await savePair(connection.id, 'access-from-the-other-request', 'refresh-2');
      return refusal();
    };

    const token = await oauth.getValidAccessToken(connection);

    assert.equal(token, 'access-from-the-other-request');
    const after = await stored(connection.id);
    assert.equal(decryptToken(after.refreshTokenEncrypted!), 'refresh-2', 'the newer pair is not disturbed');
    assert.equal((await integrationOf(storeId)).status, 'connected');
    assert.equal((await expiryAlerts(storeId)).length, 0);
  });

  it('waits for a request that is still saving its pair before deciding the refresh token is dead', async () => {
    oauth.tokenRenewalPauses.recheckAfterRefusalMs = 60;
    const { connection, storeId } = await expired();
    let saved: Promise<unknown> = Promise.resolve();
    world.refresh = () => {
      // The other request's answer from Shopify has arrived, but its write has not landed yet.
      setTimeout(() => { saved = savePair(connection.id, 'late-access', 'late-refresh'); }, 10);
      return refusal();
    };

    const token = await oauth.getValidAccessToken(connection);
    await saved;

    assert.equal(token, 'late-access');
    assert.equal((await integrationOf(storeId)).status, 'connected');
    assert.equal((await expiryAlerts(storeId)).length, 0);
  });

  it('marks the connection as needing the merchant when Shopify refuses and nothing newer is stored', async () => {
    const { connection, storeId } = await expired();
    world.refresh = refusal;

    const error = await oauth.getValidAccessToken(connection).catch((e) => e);

    assert.equal(error.code, 'SHOPIFY_REAUTH_REQUIRED');
    assert.equal(error.statusCode, 401);
    const after = await stored(connection.id);
    assert.equal(after.refreshTokenEncrypted, null);
    assert.equal(after.accessTokenExpiresAt?.getTime(), 0);
    assert.equal((await integrationOf(storeId)).status, 'needs_attention');
    assert.equal((await expiryAlerts(storeId)).length, 1);

    // A second request that started from the same old copy of the row finds it already marked: the same
    // answer, and the merchant is not told a second time.
    const again = await oauth.getValidAccessToken(connection).catch((e) => e);
    assert.equal(again.code, 'SHOPIFY_REAUTH_REQUIRED');
    assert.equal((await expiryAlerts(storeId)).length, 1);
  });

  it('does not write over a pair that was saved while its own refresh was in flight', async () => {
    const { connection } = await expired();
    // The app is opened while a background request is renewing: the open saves a fresh pair (Shopify
    // retires every older refresh token when it does). The renewal then answers successfully.
    world.refresh = async () => {
      await savePair(connection.id, 'access-from-the-open', 'refresh-from-the-open');
      return tokenResponse('access-from-the-refresh', 'refresh-from-the-refresh');
    };

    const token = await oauth.getValidAccessToken(connection);

    assert.equal(token, 'access-from-the-refresh', 'good for the request that asked for it');
    const after = await stored(connection.id);
    assert.equal(decryptToken(after.refreshTokenEncrypted!), 'refresh-from-the-open', 'the newer pair stays');
    assert.equal(decryptToken(after.accessTokenEncrypted), 'access-from-the-open');
  });

  it('does not wipe a connection whose stored refresh token cannot be read', async () => {
    const { connection, storeId } = await makeConnection({
      accessTokenExpiresAt: minutes(-1),
      refreshTokenEncrypted: 'not:a:token',
      refreshTokenExpiresAt: minutes(60 * 24 * 80),
    });

    const error = await oauth.getValidAccessToken(connection).catch((e) => e);

    assert.equal(error.code, 'SHOPIFY_TOKEN_CORRUPT');
    assert.equal(error.statusCode, 500);
    assert.equal(world.refreshCalls.length, 0, 'Shopify was not asked anything');
    await assertNothingWasThrownAway(connection, storeId);
  });
});

describe('renewRejectedAccessToken (a 401 in the middle of a request)', () => {
  it('hands back the token another request already saved, without spending the refresh token', async () => {
    const { connection } = await looksFine();
    await savePair(connection.id, 'newer-access', 'refresh-2');

    const token = await oauth.renewRejectedAccessToken(connection.id, 'live-access-token');

    assert.equal(token, 'newer-access');
    assert.equal(world.refreshCalls.length, 0);
  });

  it('renews even though the stored dates say the token is still good', async () => {
    const { connection } = await looksFine();
    world.refresh = () => tokenResponse('renewed-access', 'refresh-2');

    const token = await oauth.renewRejectedAccessToken(connection.id, 'live-access-token');

    assert.equal(token, 'renewed-access');
    assert.deepEqual(world.refreshCalls, ['refresh-1']);
    const after = await stored(connection.id);
    assert.equal(decryptToken(after.accessTokenEncrypted), 'renewed-access');
    assert.equal(decryptToken(after.refreshTokenEncrypted!), 'refresh-2');
  });

  it('says TOKEN_REVOKED, and marks the connection once, when Shopify will not renew it', async () => {
    const { connection, storeId } = await looksFine();
    world.refresh = refusal;

    const error = await oauth.renewRejectedAccessToken(connection.id, 'live-access-token').catch((e) => e);

    assert.ok(error instanceof StoreDataError);
    assert.equal(error.code, 'TOKEN_REVOKED');
    assert.equal((await integrationOf(storeId)).status, 'needs_attention');
    assert.equal((await expiryAlerts(storeId)).length, 1);
  });

  it('says API_UNAVAILABLE, retryable, and marks nothing, when Shopify cannot be asked', async () => {
    const { connection, storeId } = await looksFine();
    world.refresh = () => new Response('', { status: 503 });

    const error = await oauth.renewRejectedAccessToken(connection.id, 'live-access-token').catch((e) => e);

    assert.ok(error instanceof StoreDataError);
    assert.equal(error.code, 'API_UNAVAILABLE');
    assert.equal(error.retryable, true);
    await assertNothingWasThrownAway(connection, storeId);
  });

  it('says NOT_CONNECTED for a connection that is gone or uninstalled', async () => {
    const { connection } = await looksFine();
    await db.update(shopifyConnections).set({ uninstalledAt: new Date() }).where(eq(shopifyConnections.id, connection.id));

    const error = await oauth.renewRejectedAccessToken(connection.id, 'live-access-token').catch((e) => e);
    assert.ok(error instanceof StoreDataError);
    assert.equal(error.code, 'NOT_CONNECTED');

    const missing = await oauth.renewRejectedAccessToken(999_999, 'x').catch((e) => e);
    assert.ok(missing instanceof StoreDataError);
    assert.equal(missing.code, 'NOT_CONNECTED');
  });
});

describe('ShopifyClient and a 401', () => {
  const answering = (statuses: number[]) => {
    const sent: string[] = [];
    const fetchImpl = async (_url: string, init?: { headers?: Record<string, string> }) => {
      sent.push(init?.headers?.['X-Shopify-Access-Token'] ?? '');
      const status = statuses[Math.min(sent.length - 1, statuses.length - 1)]!;
      return status === 200 ? shopName() : new Response('', { status });
    };
    return { sent, fetchImpl };
  };

  it('sends the request again with a renewed token, and keeps using it', async () => {
    const { sent, fetchImpl } = answering([401, 200, 200]);
    const rejected: string[] = [];
    const client = new ShopifyClient({
      shopDomain: 'x.myshopify.com', accessToken: 'old', fetchImpl,
      renewToken: async (token) => { rejected.push(token); return 'new'; },
    });

    assert.deepEqual(await client.graphql('{ shop { name } }'), { shop: { name: 'Test Shop' } });
    await client.graphql('{ shop { name } }');

    assert.deepEqual(rejected, ['old']);
    assert.deepEqual(sent, ['old', 'new', 'new']);
  });

  it('also renews a client that is not allowed to retry anything else (a create must not be repeated)', async () => {
    const { sent, fetchImpl } = answering([401, 200]);
    const client = new ShopifyClient({
      shopDomain: 'x.myshopify.com', accessToken: 'old', fetchImpl, maxRetries: 0,
      renewToken: async () => 'new',
    });
    await client.graphql('mutation { x }');
    assert.deepEqual(sent, ['old', 'new']);
  });

  it('gives up with TOKEN_REVOKED, and flags the connection once, when the renewed token is refused too', async () => {
    const { sent, fetchImpl } = answering([401]);
    let renewals = 0;
    let flagged = 0;
    const client = new ShopifyClient({
      shopDomain: 'x.myshopify.com', accessToken: 'old', fetchImpl,
      renewToken: async () => { renewals += 1; return 'new'; },
      onRevoked: async () => { flagged += 1; },
    });

    const error = await rejection(client.graphql('{ shop { name } }'));

    assert.ok(error instanceof StoreDataError);
    assert.equal(error.code, 'TOKEN_REVOKED');
    assert.equal(renewals, 1, 'one renewal per call, not a loop');
    assert.equal(flagged, 1);
    assert.deepEqual(sent, ['old', 'new']);
  });

  it('passes on what the renewal says without flagging the connection a second time', async () => {
    for (const code of ['TOKEN_REVOKED', 'API_UNAVAILABLE'] as const) {
      const { fetchImpl } = answering([401]);
      let flagged = 0;
      const client = new ShopifyClient({
        shopDomain: 'x.myshopify.com', accessToken: 'old', fetchImpl,
        renewToken: async () => { throw new StoreDataError(code, 'because', code === 'API_UNAVAILABLE'); },
        onRevoked: async () => { flagged += 1; },
      });
      const error = await rejection(client.graphql('{ shop { name } }'));
      assert.equal(error.code, code);
      assert.equal(flagged, 0, code);
    }
  });

  it('keeps a 401 final for a client that has no way to renew, and still flags the connection if asked to', async () => {
    const { sent, fetchImpl } = answering([401]);
    let flagged = 0;
    const client = new ShopifyClient({ shopDomain: 'x.myshopify.com', accessToken: 'old', fetchImpl, onRevoked: async () => { flagged += 1; } });

    const error = await rejection(client.graphql('{ shop { name } }'));

    assert.equal(error.code, 'TOKEN_REVOKED');
    assert.deepEqual(sent, ['old']);
    assert.equal(flagged, 1);
  });

  it('is not thrown off when flagging the connection itself fails', async () => {
    const { fetchImpl } = answering([401]);
    const client = new ShopifyClient({
      shopDomain: 'x.myshopify.com', accessToken: 'old', fetchImpl,
      onRevoked: async () => { throw new Error('database unavailable'); },
    });
    const error = await rejection(client.graphql('{ shop { name } }'));
    assert.equal(error.code, 'TOKEN_REVOKED');
  });
});

describe('a run that outlives its token, through the real client', () => {
  it('goes on with a renewed token and records it', async () => {
    const { connection, storeId } = await looksFine();
    world.graphql = (token) => (token === 'live-access-token' ? new Response('', { status: 401 }) : shopName());
    world.refresh = () => tokenResponse('fresh-access', 'refresh-2');

    const client = await resolveShopifyClient(storeId);
    assert.deepEqual(await client.graphql('{ shop { name } }'), { shop: { name: 'Test Shop' } });
    await client.graphql('{ shop { name } }');

    assert.deepEqual(world.graphqlCalls, ['live-access-token', 'fresh-access', 'fresh-access']);
    assert.equal(world.refreshCalls.length, 1, 'the refresh token was spent once');
    const after = await stored(connection.id);
    assert.equal(decryptToken(after.accessTokenEncrypted), 'fresh-access');
    assert.equal(decryptToken(after.refreshTokenEncrypted!), 'refresh-2');
    assert.equal((await integrationOf(storeId)).status, 'connected');
    assert.equal((await expiryAlerts(storeId)).length, 0);
  });

  it('flags the connection when Shopify refuses both the token and its renewal', async () => {
    const { storeId } = await looksFine();
    world.graphql = () => new Response('', { status: 401 });
    world.refresh = refusal;

    const client = await resolveShopifyClient(storeId);
    const error = await rejection(client.graphql('{ shop { name } }'));

    assert.equal(error.code, 'TOKEN_REVOKED');
    assert.equal((await integrationOf(storeId)).status, 'needs_attention');
    assert.equal((await expiryAlerts(storeId)).length, 1);
  });

  it('flags the connection when a freshly renewed token is refused as well', async () => {
    const { storeId } = await looksFine();
    world.graphql = () => new Response('', { status: 401 });
    world.refresh = () => tokenResponse('fresh-access', 'refresh-2');

    const client = await resolveShopifyClient(storeId);
    const error = await rejection(client.graphql('{ shop { name } }'));

    assert.equal(error.code, 'TOKEN_REVOKED');
    assert.equal((await integrationOf(storeId)).status, 'needs_attention');
    assert.equal((await expiryAlerts(storeId)).length, 1);
  });

  it('leaves the connection alone when Shopify is down while the token is being renewed', async () => {
    const { connection, storeId } = await looksFine();
    world.graphql = () => new Response('', { status: 401 });
    world.refresh = () => new Response('', { status: 503 });

    const client = await resolveShopifyClient(storeId);
    const error = await rejection(client.graphql('{ shop { name } }'));

    assert.equal(error.code, 'API_UNAVAILABLE');
    assert.equal(error.retryable, true);
    await assertNothingWasThrownAway(connection, storeId);
  });
});
