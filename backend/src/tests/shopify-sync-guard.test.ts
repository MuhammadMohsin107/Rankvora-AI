// ─── One Shopify sync per store at a time (audit M10) (npm test) ───
// POST /api/shopify/sync reads the whole catalogue from Shopify. Two of them at once for one store (a double
// click, two tabs, a retry that fired while the first was still working) read the same data twice, spend the
// store's Shopify API budget twice and race each other writing the sync summary and the workspace profile.
// The REAL app over HTTP on the in-memory database; Shopify is a local fake `fetch`. Nothing real is contacted.

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { eq } from 'drizzle-orm';
import { call, insertReturning, makeTenant, startApp, stopApp, type Tenant } from './helpers/qa-inventory-core.js';

const { db } = await import('../db/client.js');
const { env } = await import('../config/env.js');
const { integrations, notifications, shopifyConnections, stores } = await import('../db/schema.js');
const { readDocument, writeDocument } = await import('../services/store-document.service.js');

const LOCK = 'shopify-sync-lock';
const emptyConnection = { nodes: [], pageInfo: { hasNextPage: false, endCursor: null } };
const answer = (data: unknown) => new Response(JSON.stringify({ data }), { status: 200, headers: { 'Content-Type': 'application/json' } });

/** What the fake Shopify does next. `hold` makes ONE read of the shop identity wait, so a sync stays in flight. */
const script = {
  identity: 'ok' as 'ok' | 'forbidden' | 'garbled',
  hold: null as Promise<void> | null,
  reached: null as (() => void) | null,
  identityReads: 0,
};

before(async () => {
  await startApp();
  // The storefront crawl is not what is under test, and it would only fetch pages from the fake.
  (env as { crawlEnabled: boolean }).crawlEnabled = false;
  const blocking = globalThis.fetch;
  globalThis.fetch = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
    if (!url.hostname.endsWith('.myshopify.com')) return blocking(input, init);
    // The public storefront (reachability probes): there is nothing to show.
    if (!url.pathname.startsWith('/admin/api/')) return new Response('', { status: 404 });

    const { query } = JSON.parse(String(init?.body)) as { query: string };
    const name = /query\s+(\w+)/.exec(query)?.[1] ?? '';
    if (name === 'ScoreloShopIdentity') {
      script.identityReads += 1;
      script.reached?.();
      script.reached = null;
      const hold = script.hold;
      script.hold = null;
      if (hold) await hold;
      if (script.identity === 'forbidden') return new Response('{}', { status: 403, headers: { 'Content-Type': 'application/json' } });
      if (script.identity === 'garbled') return new Response('<html>maintenance</html>', { status: 200 });
      return answer({
        shop: {
          id: 'gid://shopify/Shop/1', name: 'Guard Shop', contactEmail: 'owner@guard.example', myshopifyDomain: url.hostname,
          currencyCode: 'USD', ianaTimezone: 'UTC', plan: { displayName: 'Basic' }, billingAddress: { country: 'United States' },
          primaryDomain: { url: `https://${url.hostname}`, host: url.hostname },
        },
      });
    }
    if (name === 'ScoreloPolicies') return answer({ shop: { shopPolicies: [] } });
    return answer({ [name.replace('Scorelo', '').toLowerCase()]: emptyConnection });
  }) as typeof fetch;
});
after(async () => { await stopApp(); });

async function connectedTenant(label: string): Promise<Tenant> {
  const tenant = await makeTenant(label);
  await insertReturning(integrations, { storeId: tenant.storeId, provider: 'shopify', status: 'connected' });
  return tenant;
}

const sync = (tenant: Tenant) => call('/api/shopify/sync', { method: 'POST', token: tenant.token() });

/** Starts a sync and waits until it is reading from Shopify; `finish()` lets it complete. */
async function startHeldSync(tenant: Tenant) {
  let finish!: () => void;
  script.hold = new Promise<void>((resolve) => { finish = resolve; });
  const reached = new Promise<void>((resolve) => { script.reached = resolve; });
  const reply = sync(tenant);
  await reached;
  return { reply, finish };
}

describe('one Shopify sync per store at a time (M10)', () => {
  it('refuses a second sync while the first is still reading, and accepts another once it has finished', async () => {
    const tenant = await connectedTenant('sync-guard');
    script.identity = 'ok';
    script.identityReads = 0;
    const running = await startHeldSync(tenant);
    try {
      const refused = await sync(tenant);
      assert.equal(refused.status, 409, `a second sync during the first was answered ${refused.status} ${refused.text.slice(0, 120)}`);
      assert.equal(refused.json.code, 'SHOPIFY_SYNC_IN_PROGRESS');
      assert.match(refused.json.error, /already running/i);
      assert.equal(script.identityReads, 1, 'the refused sync must not have contacted Shopify');
    } finally {
      running.finish();
    }

    const first = await running.reply;
    assert.equal(first.status, 200, first.text.slice(0, 200));
    assert.equal(first.json.data.products, 0);

    // Both are over: the store is free again.
    const third = await sync(tenant);
    assert.equal(third.status, 200, third.text.slice(0, 200));
    assert.equal(await readDocument(tenant.storeId, LOCK), null, 'the claim must be released when the sync ends');
  });

  it('does not record the refused request as a failed sync', async () => {
    const tenant = await connectedTenant('sync-guard-quiet');
    script.identity = 'ok';
    const running = await startHeldSync(tenant);
    try {
      const refused = await sync(tenant);
      assert.equal(refused.status, 409);
      const [connection] = await db.select().from(shopifyConnections).where(eq(shopifyConnections.storeId, tenant.storeId));
      assert.equal(connection!.lastSyncError, null, 'a refused sync is not a failure of the store connection');
      const bell = await db.select().from(notifications).where(eq(notifications.storeId, tenant.storeId));
      assert.deepEqual(bell.filter((row) => row.title === 'Shopify sync failed'), []);
    } finally {
      running.finish();
    }
    assert.equal((await running.reply).status, 200);
  });

  it('is per store: a sync running for one store does not hold back another store', async () => {
    const busy = await connectedTenant('sync-guard-a');
    const other = await connectedTenant('sync-guard-b');
    script.identity = 'ok';
    const running = await startHeldSync(busy);
    try {
      const reply = await sync(other);
      assert.equal(reply.status, 200, `another store's sync was answered ${reply.status} ${reply.text.slice(0, 120)}`);
    } finally {
      running.finish();
    }
    assert.equal((await running.reply).status, 200);
  });

  for (const [failure, status, code] of [['forbidden', 409, 'SHOPIFY_RECONNECT_REQUIRED'], ['garbled', 502, 'SHOPIFY_SYNC_FAILED']] as const) {
    it(`frees the store when the sync fails (${failure}), so the merchant can retry straight away`, async () => {
      const tenant = await connectedTenant(`sync-guard-${failure}`);
      script.identity = failure;
      const failed = await sync(tenant);
      assert.equal(failed.status, status, failed.text.slice(0, 200));
      assert.equal(failed.json.code, code, 'the way a failure is reported to the merchant is unchanged');
      assert.equal(await readDocument(tenant.storeId, LOCK), null, 'a failed sync must not leave the store claimed');

      script.identity = 'ok';
      const retry = await sync(tenant);
      assert.equal(retry.status, 200, `the retry after a failure was answered ${retry.status} ${retry.text.slice(0, 120)}`);
    });
  }

  it('does not let the claim of a sync that died block the store for ever, but does honour a recent one', async () => {
    const tenant = await connectedTenant('sync-guard-stale');
    script.identity = 'ok';

    // Taken a minute ago: that sync may well still be running.
    await writeDocument(tenant.storeId, LOCK, { at: new Date(Date.now() - 60_000).toISOString() });
    const recent = await sync(tenant);
    assert.equal(recent.status, 409);
    assert.equal(recent.json.code, 'SHOPIFY_SYNC_IN_PROGRESS');

    // Taken ten minutes ago: far longer than any sync, so whoever took it is gone.
    await writeDocument(tenant.storeId, LOCK, { at: new Date(Date.now() - 10 * 60_000).toISOString() });
    const afterCrash = await sync(tenant);
    assert.equal(afterCrash.status, 200, `a claim ten minutes old still blocked the store: ${afterCrash.status} ${afterCrash.text.slice(0, 120)}`);
    assert.equal(await readDocument(tenant.storeId, LOCK), null);
  });

  it('answers a store that is not connected as before, without taking a claim', async () => {
    const tenant = await makeTenant('sync-guard-none');
    // A second store of the same account that has no Shopify connection.
    const unconnected = await insertReturning(stores, {
      ownerId: tenant.userId, workspaceName: 'Second', name: 'Second', url: 'https://second.example', platform: 'Shopify',
      industry: 'Retail', country: 'US', timezone: 'UTC', currency: 'USD',
    });
    const reply = await call(`/api/shopify/sync?storeId=${unconnected.id}`, { method: 'POST', token: tenant.token() });
    assert.equal(reply.status, 400);
    assert.equal(reply.json.code, 'STORE_NOT_CONNECTED');
    assert.equal(await readDocument(unconnected.id, LOCK), null);
  });
});
