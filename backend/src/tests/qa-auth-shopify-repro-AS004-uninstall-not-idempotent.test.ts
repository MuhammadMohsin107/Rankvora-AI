// ─── REPRO AS-004: app/uninstalled is neither idempotent nor order-safe, and keeps credentials ─────
// Shopify delivers webhooks at least once and not necessarily in order (it retries a failed delivery for hours).
// services/shopify-webhook.service.ts handleAppUninstalled():
//   1. writes a new "Shopify app uninstalled" notification on EVERY delivery (no X-Shopify-Webhook-Id memory, no
//      "already uninstalled → return" guard), so a duplicate delivery pings the merchant twice;
//   2. ignores X-Shopify-Triggered-At, so a delayed uninstall that arrives AFTER the merchant reinstalled marks the
//      freshly re-authorised shop uninstalled again (its ID tokens answer SHOPIFY_NOT_INSTALLED until the next open);
//   3. leaves the refresh token (and expiry dates) of a connection Shopify has already revoked in the database
//      until shop/redact arrives ~48 h later — a live-looking credential row that serves no purpose.
//
// EXPECTED behaviour, asserted below. These tests FAIL today; they are the acceptance tests for the fix.

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { eq } from 'drizzle-orm';
import { call, makeTenant, sendWebhook, startApp, stopApp } from './helpers/qa-auth-shopify.js';

const { db } = await import('../db/client.js');
const { notifications, shopifyConnections } = await import('../db/schema.js');

before(startApp);
after(stopApp);

const row = async (id: number) => (await db.select().from(shopifyConnections).where(eq(shopifyConnections.id, id)))[0]!;

describe('AS-004: app/uninstalled', () => {
  it('delivered twice (same X-Shopify-Webhook-Id) tells the merchant once', async () => {
    const tenant = await makeTenant('as4a');
    const headers = { 'X-Shopify-Webhook-Id': 'evt-1', 'X-Shopify-Topic': 'app/uninstalled' };
    assert.equal((await sendWebhook('app-uninstalled', tenant.shop, { id: 1 }, { headers })).status, 200);
    assert.equal((await sendWebhook('app-uninstalled', tenant.shop, { id: 1 }, { headers })).status, 200);
    const bell = (await db.select().from(notifications).where(eq(notifications.storeId, tenant.storeId))).filter((n) => n.title === 'Shopify app uninstalled');
    assert.equal(bell.length, 1, `a duplicate delivery produced ${bell.length} notifications`);
  });

  it('a stale uninstall (triggered before the shop was re-authorised) does not uninstall the reinstalled shop', async () => {
    const tenant = await makeTenant('as4b');
    // The merchant reinstalled just now: installedAt is "now" and the connection is live.
    await db.update(shopifyConnections).set({ installedAt: new Date(), uninstalledAt: null }).where(eq(shopifyConnections.id, tenant.connectionId));
    const hourAgo = new Date(Date.now() - 3600_000).toISOString();
    const reply = await sendWebhook('app-uninstalled', tenant.shop, { id: 1 }, { headers: { 'X-Shopify-Triggered-At': hourAgo, 'X-Shopify-Webhook-Id': 'evt-late' } });
    assert.equal(reply.status, 200, 'still acknowledged, so Shopify stops retrying');
    assert.equal((await row(tenant.connectionId)).uninstalledAt, null, 'the shop was reinstalled after this uninstall was triggered');
    assert.equal((await call('/api/shopify/status', { token: tenant.token() })).status, 200, 'and its ID token still opens the app');
  });

  it('an uninstalled shop no longer holds a refresh token', async () => {
    const tenant = await makeTenant('as4c');
    assert.ok((await row(tenant.connectionId)).refreshTokenEncrypted, 'precondition: it had one');
    await sendWebhook('app-uninstalled', tenant.shop, { id: 1 });
    assert.equal((await row(tenant.connectionId)).refreshTokenEncrypted, null);
  });
});
