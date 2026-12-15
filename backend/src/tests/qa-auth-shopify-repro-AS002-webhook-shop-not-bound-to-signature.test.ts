// ─── REPRO AS-002: a webhook's shop comes from an UNSIGNED header ────
// Shopify signs the request BODY only. The controller (controllers/shopify.controller.ts verifyWebhookOrThrow)
// takes the shop to act on from the X-Shopify-Shop-Domain HEADER, which the HMAC does not cover, and never
// compares it with the shop named inside the signed body (`shop_domain` on shop/redact and the customers/* topics,
// `myshopify_domain` on app/uninstalled). It also never checks X-Shopify-Topic against the route, nor the
// delivery's age / X-Shopify-Webhook-Id. So one genuine signed delivery can be replayed with another shop's name in
// the header and Rankvora AI will act on THAT shop: erase it (shop/redact) or mark it uninstalled (app/uninstalled).
//
// EXPECTED (secure) behaviour, asserted below: a signed body that names shop A is never applied to shop B.
// These tests FAIL today. They are the acceptance tests for the fix.

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { eq } from 'drizzle-orm';
import { makeTenant, sendWebhook, startApp, stopApp } from './helpers/qa-auth-shopify.js';

const { db } = await import('../db/client.js');
const { shopifyConnections, users } = await import('../db/schema.js');

before(startApp);
after(stopApp);

describe('AS-002: a signed webhook for shop A must not be applied to shop B', () => {
  it('shop/redact signed for A, replayed with B in X-Shopify-Shop-Domain, must not erase B', async () => {
    const a = await makeTenant('as2a');
    // B has uninstalled (so a redact is "eligible") and, like any connection made before shop ids were recorded,
    // has no stored Shopify shop id — the one thing that would otherwise make eraseShopData refuse A's shop_id.
    const b = await makeTenant('as2b', { shopGid: null });
    // A's genuine redact body is the only thing the attacker holds.
    await sendWebhook('app-uninstalled', b.shop, { myshopify_domain: b.shop });
    const signedForA = JSON.stringify({ shop_id: 1, shop_domain: a.shop });

    const reply = await sendWebhook('shop-redact', b.shop, null, { raw: signedForA });

    assert.ok(reply.status >= 400, `a header that contradicts the signed body must be refused, got ${reply.status}`);
    assert.equal((await db.select().from(users).where(eq(users.id, b.userId))).length, 1, 'B’s account must still exist');
  });

  it('app/uninstalled signed for A, replayed with B in the header, must not uninstall B', async () => {
    const a = await makeTenant('as2c');
    const b = await makeTenant('as2d');
    const signedForA = JSON.stringify({ id: 1, domain: a.shop, myshopify_domain: a.shop });

    const reply = await sendWebhook('app-uninstalled', b.shop, null, { raw: signedForA });

    assert.ok(reply.status >= 400, `a header that contradicts the signed body must be refused, got ${reply.status}`);
    const [row] = await db.select().from(shopifyConnections).where(eq(shopifyConnections.id, b.connectionId));
    assert.equal(row!.uninstalledAt, null, 'B must still be installed');
  });

  it('a signed app/uninstalled body posted to the shop/redact route (cross-topic replay) must not erase', async () => {
    const a = await makeTenant('as2e');
    await sendWebhook('app-uninstalled', a.shop, { myshopify_domain: a.shop });
    // The same bytes Shopify signed for app/uninstalled, sent to the erasure endpoint with the topic header saying so.
    const reply = await sendWebhook('shop-redact', a.shop, { id: 1, myshopify_domain: a.shop }, { headers: { 'X-Shopify-Topic': 'app/uninstalled' } });
    assert.ok(reply.status >= 400, `X-Shopify-Topic says app/uninstalled but the route is shop-redact; got ${reply.status}`);
    assert.equal((await db.select().from(users).where(eq(users.id, a.userId))).length, 1, 'the account must survive a mismatched topic');
  });
});
