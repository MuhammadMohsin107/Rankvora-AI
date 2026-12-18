// ─── app/uninstalled: a delivery that fails part-way is finished by Shopify's retry (npm test) ─────────
// Shopify delivers a webhook again when the first attempt got an error. app/uninstalled does three things —
// marks the connection uninstalled, tells the merchant, and marks the Shopify integration not connected — and a
// retry that finds the connection already marked uninstalled takes the "duplicate" path and does nothing else.
// So if the mark came FIRST and something after it failed, the retry skipped the rest for good: the merchant saw a
// shop that was "connected" for an app that was gone.
//
// What this proves, over HTTP against the real app and the in-memory database, by making one step fail
// (a trigger that aborts the write) on the first delivery and letting the retry through:
//   • a failure in the integration step, and one in the final mark, are each finished by the retry;
//   • whichever fails, the merchant ends up told exactly once, and the connection is marked uninstalled once;
//   • until the mark is written the delivery is not "done" (uninstalledAt is empty), which is what lets a retry run;
//   • the rules that were already there still hold: a repeat is harmless, a delivery from before the latest install
//     changes nothing at all, a second uninstall after a reinstall tells the merchant again, and a notice that cannot be
//     written does not fail the uninstall (the notification service never throws, so that step is not retried).
// Shopify itself is never contacted.

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { and, eq, sql } from 'drizzle-orm';
import { makeTenant, sendWebhook, startApp, stopApp, type Tenant } from './helpers/qa-auth-shopify.js';

const { db } = await import('../db/client.js');
const { integrations, notifications, shopifyConnections } = await import('../db/schema.js');

const TITLE = 'Shopify app uninstalled';

const connectionOf = async (id: number) => (await db.select().from(shopifyConnections).where(eq(shopifyConnections.id, id)))[0]!;
const integrationOf = async (storeId: number) =>
  (await db.select().from(integrations).where(and(eq(integrations.storeId, storeId), eq(integrations.provider, 'shopify'))))[0]!;
const noticesOf = async (storeId: number) =>
  db.select().from(notifications).where(and(eq(notifications.storeId, storeId), eq(notifications.title, TITLE)));

const uninstall = (shop: string, headers: Record<string, string> = {}) => sendWebhook('app-uninstalled', shop, { id: 1 }, { headers });

/** Makes every write matching `on` fail until `allow` is called. `on` is the rest of a CREATE TRIGGER header. */
const refuse = (name: string, on: string, event: 'UPDATE' | 'INSERT' = 'UPDATE') =>
  db.run(sql.raw(`CREATE TRIGGER ${name} BEFORE ${event} ${on} BEGIN SELECT RAISE(ABORT, 'qa: write refused'); END`));
const allow = (name: string) => db.run(sql.raw(`DROP TRIGGER ${name}`));

/** Runs a delivery that is expected to fail, without the 500 it logs filling the test output. */
async function failing<T>(run: () => Promise<T>): Promise<T> {
  const { error, warn } = console;
  console.error = () => {};
  console.warn = () => {};
  try { return await run(); } finally { console.error = error; console.warn = warn; }
}

/** The state of one tenant's uninstall, as the merchant and the rest of the app would see it. */
async function stateOf(tenant: Tenant) {
  const connection = await connectionOf(tenant.connectionId);
  return {
    uninstalledAt: connection.uninstalledAt,
    refreshToken: connection.refreshTokenEncrypted,
    integration: (await integrationOf(tenant.storeId)).status,
    notices: (await noticesOf(tenant.storeId)).length,
  };
}

before(startApp);
after(stopApp);

describe('app/uninstalled that fails part-way is finished by the retry', () => {
  it('a failure marking the integration: the retry marks everything, and the merchant is told once', async () => {
    const tenant = await makeTenant('ur-integration');
    await refuse('ur_integration', `ON integrations WHEN NEW.store_id = ${tenant.storeId}`);
    let first;
    try {
      first = await failing(() => uninstall(tenant.shop));
    } finally {
      await allow('ur_integration');
    }
    assert.equal(first.status, 500, 'the failure is reported, so Shopify delivers it again');
    const midway = await stateOf(tenant);
    assert.equal(midway.uninstalledAt, null, 'the delivery is not finished, so nothing says it was');
    assert.ok(midway.refreshToken, 'and the credential is still there for the retry to clear');

    const retry = await uninstall(tenant.shop);
    assert.equal(retry.status, 200, retry.text);
    const done = await stateOf(tenant);
    assert.ok(done.uninstalledAt, 'the connection is marked uninstalled');
    assert.equal(done.refreshToken, null, 'its refresh token is cleared');
    assert.equal(done.integration, 'not_connected', 'the integration says so too');
    assert.equal(done.notices, 1, 'the merchant is told exactly once');
  });

  it('a failure in the final mark: the retry completes it, and the merchant is still told only once', async () => {
    const tenant = await makeTenant('ur-mark');
    await refuse('ur_mark', `OF uninstalled_at ON shopify_connections WHEN NEW.id = ${tenant.connectionId}`);
    let first;
    try {
      first = await failing(() => uninstall(tenant.shop));
    } finally {
      await allow('ur_mark');
    }
    assert.equal(first.status, 500);
    const midway = await stateOf(tenant);
    assert.equal(midway.uninstalledAt, null, 'not finished');
    assert.equal(midway.integration, 'not_connected', 'what can be done twice was done before the mark');
    assert.equal(midway.notices, 1, 'and the merchant has already been told');

    const retry = await uninstall(tenant.shop);
    assert.equal(retry.status, 200, retry.text);
    const done = await stateOf(tenant);
    assert.ok(done.uninstalledAt);
    assert.equal(done.refreshToken, null);
    assert.equal(done.integration, 'not_connected');
    assert.equal(done.notices, 1, 'the retry did not tell them again');
  });

  it('two failures in a row, then success: still told once and marked once', async () => {
    const tenant = await makeTenant('ur-twice');
    await refuse('ur_twice', `OF uninstalled_at ON shopify_connections WHEN NEW.id = ${tenant.connectionId}`);
    try {
      assert.equal((await failing(() => uninstall(tenant.shop))).status, 500);
      assert.equal((await failing(() => uninstall(tenant.shop))).status, 500);
    } finally {
      await allow('ur_twice');
    }
    assert.equal((await uninstall(tenant.shop)).status, 200);
    const done = await stateOf(tenant);
    assert.ok(done.uninstalledAt);
    assert.equal(done.notices, 1);
  });
});

describe('app/uninstalled: what was already true still is', () => {
  it('a repeat after a finished delivery is harmless: same time of uninstall, no second notice', async () => {
    const tenant = await makeTenant('ur-repeat');
    assert.equal((await uninstall(tenant.shop)).status, 200);
    const first = await stateOf(tenant);
    assert.equal(first.integration, 'not_connected');
    assert.equal(first.notices, 1);
    assert.equal((await uninstall(tenant.shop)).status, 200);
    const second = await stateOf(tenant);
    assert.equal(second.uninstalledAt?.getTime(), first.uninstalledAt?.getTime(), 'the time of the first uninstall is kept');
    assert.equal(second.notices, 1);
  });

  it('only the Shopify integration is marked, and only the one of this shop’s store', async () => {
    const tenant = await makeTenant('ur-scope');
    const other = await makeTenant('ur-scope-other');
    await db.insert(integrations).values({ storeId: tenant.storeId, provider: 'klaviyo', status: 'connected', accountDetail: 'x' });
    assert.equal((await uninstall(tenant.shop)).status, 200);
    const [klaviyo] = await db.select().from(integrations).where(and(eq(integrations.storeId, tenant.storeId), eq(integrations.provider, 'klaviyo')));
    assert.equal(klaviyo!.status, 'connected');
    assert.equal((await stateOf(other)).integration, 'connected');
    assert.equal((await stateOf(other)).notices, 0);
  });

  it('a delivery triggered before the latest install changes nothing at all', async () => {
    const tenant = await makeTenant('ur-late');
    const hourAgo = new Date(Date.now() - 3_600_000).toISOString();
    await db.update(shopifyConnections).set({ installedAt: new Date() }).where(eq(shopifyConnections.id, tenant.connectionId));
    const reply = await uninstall(tenant.shop, { 'X-Shopify-Triggered-At': hourAgo });
    assert.equal(reply.status, 200);
    const state = await stateOf(tenant);
    assert.equal(state.uninstalledAt, null, 'the reinstalled shop is not marked uninstalled');
    assert.equal(state.integration, 'connected', 'its integration is not marked disconnected');
    assert.equal(state.notices, 0, 'and the merchant is not told it was removed');
  });

  it('an uninstall after a reinstall tells the merchant again', async () => {
    const tenant = await makeTenant('ur-again');
    assert.equal((await uninstall(tenant.shop)).status, 200);
    assert.equal((await stateOf(tenant)).notices, 1);

    // The first uninstall happened an hour ago and the merchant has since reinstalled — the way
    // shopify-account.service.ts and shopify-oauth.service.ts put a reinstalled connection back.
    await db.update(notifications).set({ createdAt: new Date(Date.now() - 3_600_000) }).where(eq(notifications.storeId, tenant.storeId));
    await db.update(shopifyConnections).set({ uninstalledAt: null, installedAt: new Date(Date.now() - 1_000) }).where(eq(shopifyConnections.id, tenant.connectionId));
    await db.update(integrations).set({ status: 'connected' }).where(and(eq(integrations.storeId, tenant.storeId), eq(integrations.provider, 'shopify')));

    assert.equal((await uninstall(tenant.shop)).status, 200);
    const state = await stateOf(tenant);
    assert.ok(state.uninstalledAt);
    assert.equal(state.integration, 'not_connected');
    assert.equal(state.notices, 2, 'one notice for each uninstall');
  });

  it('a notice that cannot be written does not fail the uninstall (the notification service never throws, on purpose)', async () => {
    const tenant = await makeTenant('ur-nonotice');
    await refuse('ur_nonotice', `ON notifications WHEN NEW.store_id = ${tenant.storeId}`, 'INSERT');
    let reply;
    try {
      reply = await failing(() => uninstall(tenant.shop));
    } finally {
      await allow('ur_nonotice');
    }
    assert.equal(reply.status, 200, reply.text);
    const state = await stateOf(tenant);
    assert.ok(state.uninstalledAt, 'the shop is marked uninstalled all the same');
    assert.equal(state.integration, 'not_connected');
    assert.equal(state.notices, 0);
  });

  it('answers 200 for a shop it does not know', async () => {
    assert.equal((await uninstall('nobody-ur.myshopify.com')).status, 200);
  });
});
