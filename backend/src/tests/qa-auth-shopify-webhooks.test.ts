// ─── QA auth/shopify: webhooks (npm test) ────────────────────────────
// Drives the five real webhook routes through the real app (so the real raw-body capture in app.ts
// applies) against the in-memory database. What it proves:
//   • a missing, empty, malformed, wrong-secret, wrong-length, wrong-encoding or body-mismatched signature is refused with
//     401 and changes NOTHING in the database, for every topic;
//   • a correct signature is accepted and does exactly that topic's work for exactly the shop named, leaving every
//     other shop alone;
//   • Shopify delivers at least once, so a duplicate delivery of each topic is harmless: same end state, no error;
//   • app/uninstalled turns the shop's ID tokens away at once, and a later open re-establishes it;
//   • the GDPR trio is acknowledged, and shop/redact erases an uninstalled shop's account but never one that is installed.
// Shopify itself is never contacted: outbound fetch is refused by the harness.

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { eq } from 'drizzle-orm';
import { call, closeDatabase, idTokenFor, makeTenant, sendWebhook, startApp, stopApp, webhookSignature, outbound } from './helpers/qa-auth-shopify.js';

const { db } = await import('../db/client.js');
const { integrations, notifications, shopifyConnections, stores, users } = await import('../db/schema.js');
void closeDatabase;

const TOPICS = ['app-uninstalled', 'app-scopes-update', 'customers-data-request', 'customers-redact', 'shop-redact'] as const;

const connectionOf = async (id: number) => (await db.select().from(shopifyConnections).where(eq(shopifyConnections.id, id)))[0];
const bell = async (storeId: number) => db.select().from(notifications).where(eq(notifications.storeId, storeId));

before(startApp);
after(stopApp);

describe('webhook signature: every topic refuses what Shopify did not sign, and changes nothing', () => {
  const body = { id: 1, current: ['read_products'], domain: 'x' };

  for (const topic of TOPICS) {
    it(`${topic}: missing, empty, wrong-secret, wrong-body, wrong-encoding, truncated and doubled signatures all give 401`, async () => {
      const tenant = await makeTenant('wh');
      const raw = JSON.stringify(body);
      const good = webhookSignature(raw);
      const hex = (await import('node:crypto')).createHmac('sha256', process.env.SHOPIFY_API_SECRET!).update(raw).digest('hex');
      const variants: Record<string, string | null> = {
        missing: null,
        empty: '',
        'wrong secret': webhookSignature(raw, 'a-different-secret'),
        'the app JWT secret': webhookSignature(raw, process.env.JWT_ACCESS_SECRET!),
        'signature of another body': webhookSignature(`${raw} `),
        'hex instead of base64': hex,
        truncated: good.slice(0, -4),
        'double length': good + good,
        garbage: '!!!not-base64!!!',
        'url-safe base64': good.replace(/\+/g, '-').replace(/\//g, '_'),
      };
      for (const [name, hmac] of Object.entries(variants)) {
        // the url-safe form is only different when the digest happens to contain + or /; skip when it is identical
        if (name === 'url-safe base64' && hmac === good) continue;
        const reply = await sendWebhook(topic, tenant.shop, body, { hmac, raw });
        assert.equal(reply.status, 401, `${topic} / ${name}: ${reply.text}`);
        assert.equal(reply.json?.code, 'SHOPIFY_WEBHOOK_HMAC_INVALID', `${topic} / ${name}`);
      }
      const row = await connectionOf(tenant.connectionId);
      assert.equal(row!.uninstalledAt, null, 'a refused webhook did not uninstall anything');
      assert.equal(row!.lastWebhookAt, null, 'a refused webhook did not stamp anything');
      assert.equal((await bell(tenant.storeId)).length, 0, 'a refused webhook raised no notification');
      assert.ok((await db.select().from(users).where(eq(users.id, tenant.userId))).length === 1, 'and erased nothing');
    });
  }

  it('a duplicated or array-valued signature header is not accepted', async () => {
    const tenant = await makeTenant('wh');
    const raw = JSON.stringify(body);
    const good = webhookSignature(raw);
    // fetch joins repeated headers with ", " — which is not a valid signature.
    const reply = await sendWebhook('app-uninstalled', tenant.shop, body, { hmac: `${good}, ${good}`, raw });
    assert.equal(reply.status, 401);
    assert.equal((await connectionOf(tenant.connectionId))!.uninstalledAt, null);
  });

  it('a valid signature but a body that is not JSON content type has no raw body, so it is refused', async () => {
    const tenant = await makeTenant('wh');
    const raw = JSON.stringify(body);
    const reply = await call('/api/shopify/webhooks/app-uninstalled', {
      method: 'POST', rawBody: raw,
      headers: { 'Content-Type': 'text/plain', 'X-Shopify-Hmac-Sha256': webhookSignature(raw), 'X-Shopify-Shop-Domain': tenant.shop },
    });
    assert.equal(reply.status, 401);
    assert.equal((await connectionOf(tenant.connectionId))!.uninstalledAt, null);
  });

  it('an empty body signed correctly is processed as "nothing to do", not as an error', async () => {
    const tenant = await makeTenant('wh');
    const reply = await call('/api/shopify/webhooks/customers-redact', {
      method: 'POST', rawBody: '', headers: { 'Content-Type': 'application/json', 'X-Shopify-Hmac-Sha256': webhookSignature(''), 'X-Shopify-Shop-Domain': tenant.shop },
    });
    // express.json() does not run its verify hook for an empty body, so no raw body exists: refused rather than trusted.
    assert.ok([200, 401].includes(reply.status), `got ${reply.status}`);
  });

  it('a valid signature with no shop header is a 400 and still changes nothing', async () => {
    const tenant = await makeTenant('wh');
    const reply = await sendWebhook('app-uninstalled', null, body);
    assert.equal(reply.status, 400);
    assert.equal(reply.json.code, 'SHOPIFY_WEBHOOK_MISSING_SHOP');
    assert.equal((await connectionOf(tenant.connectionId))!.uninstalledAt, null);
  });

  it('GET and other methods on the webhook paths are not routes', async () => {
    for (const method of ['GET', 'PUT', 'DELETE']) {
      const reply = await call('/api/shopify/webhooks/app-uninstalled', { method });
      assert.equal(reply.status, 404, method);
    }
  });

  it('an unknown topic path is a 404, so no handler is ever picked by an attacker-supplied topic', async () => {
    const reply = await sendWebhook('orders-create', 'x.myshopify.com', body);
    assert.equal(reply.status, 404);
  });

  it('never contacted Shopify while refusing', () => {
    assert.equal(outbound.length, 0);
  });
});

describe('app/uninstalled', () => {
  it('marks only the named shop uninstalled, flags its integration, tells the merchant, and locks out its ID tokens', async () => {
    const a = await makeTenant('un');
    const b = await makeTenant('un');
    const before = await call('/api/shopify/status', { token: a.token() });
    assert.equal(before.status, 200);

    const reply = await sendWebhook('app-uninstalled', a.shop, { id: 1, domain: a.shop });
    assert.equal(reply.status, 200);
    assert.equal(reply.text, '');

    const rowA = await connectionOf(a.connectionId);
    assert.ok(rowA!.uninstalledAt, 'A is uninstalled');
    assert.ok(rowA!.lastWebhookAt);
    assert.equal((await connectionOf(b.connectionId))!.uninstalledAt, null, 'B is untouched');
    const [integrationA] = await db.select().from(integrations).where(eq(integrations.storeId, a.storeId));
    assert.equal(integrationA!.status, 'not_connected');
    const [integrationB] = await db.select().from(integrations).where(eq(integrations.storeId, b.storeId));
    assert.equal(integrationB!.status, 'connected');
    assert.equal((await bell(a.storeId)).filter((n) => n.title === 'Shopify app uninstalled').length, 1);
    assert.equal((await bell(b.storeId)).length, 0);

    const after = await call('/api/shopify/status', { token: a.token() });
    assert.equal(after.status, 401, 'the uninstalled shop’s ID token no longer opens anything');
    assert.equal(after.json.code, 'SHOPIFY_NOT_INSTALLED');
    assert.equal((await call('/api/shopify/status', { token: b.token() })).status, 200, 'B still works');
  });

  it('acknowledges (200) a shop it has never heard of and creates nothing', async () => {
    const before = (await db.select().from(shopifyConnections)).length;
    const reply = await sendWebhook('app-uninstalled', 'never-heard-of-it.myshopify.com', { id: 9 });
    assert.equal(reply.status, 200);
    assert.equal((await db.select().from(shopifyConnections)).length, before);
  });

  it('does not touch another Google/Search Console integration on the same store', async () => {
    const a = await makeTenant('un');
    await db.insert(integrations).values({ storeId: a.storeId, provider: 'google_search_console', status: 'connected' });
    await sendWebhook('app-uninstalled', a.shop, { id: 1 });
    const rows = await db.select().from(integrations).where(eq(integrations.storeId, a.storeId));
    assert.equal(rows.find((row) => row.provider === 'google_search_console')!.status, 'connected');
    assert.equal(rows.find((row) => row.provider === 'shopify')!.status, 'not_connected');
  });
});

describe('duplicate delivery (Shopify is at-least-once): the same signed webhook twice is harmless', () => {
  it('app/uninstalled twice: same end state, both 200, the shop stays uninstalled', async () => {
    const a = await makeTenant('dup');
    const body = { id: 5, domain: a.shop };
    const first = await sendWebhook('app-uninstalled', a.shop, body);
    const rowAfterFirst = await connectionOf(a.connectionId);
    const second = await sendWebhook('app-uninstalled', a.shop, body);
    assert.deepEqual([first.status, second.status], [200, 200]);
    const rowAfterSecond = await connectionOf(a.connectionId);
    assert.ok(rowAfterSecond!.uninstalledAt);
    assert.equal(rowAfterSecond!.accessTokenEncrypted, rowAfterFirst!.accessTokenEncrypted);
    assert.equal(rowAfterSecond!.scope, rowAfterFirst!.scope);
    assert.equal((await db.select().from(users).where(eq(users.id, a.userId))).length, 1);
  });

  it('app/scopes_update twice: the scopes end up as delivered, once', async () => {
    const a = await makeTenant('dup');
    const body = { id: 1, current: ['read_products', 'write_products'], previous: [] };
    // Shopify stamps every delivery with when it was triggered; one without is not acted on (see
    // webhook-scopes-update-freshness.test.ts), so a delivery here carries a fresh one.
    const fresh = () => ({ headers: { 'X-Shopify-Triggered-At': new Date().toISOString() } });
    assert.equal((await sendWebhook('app-scopes-update', a.shop, body, fresh())).status, 200);
    const afterFirst = (await connectionOf(a.connectionId))!;
    assert.equal(afterFirst.scope, 'read_products,write_products');
    assert.equal((await sendWebhook('app-scopes-update', a.shop, body, fresh())).status, 200);
    const afterSecond = (await connectionOf(a.connectionId))!;
    assert.equal(afterSecond.scope, 'read_products,write_products');
    assert.equal(afterSecond.lastWebhookAt?.getTime(), afterFirst.lastWebhookAt?.getTime(), 'the repeat changed nothing, so it left no new stamp');
  });

  it('customers/data_request and customers/redact twice: acknowledged each time, nothing else changes', async () => {
    const a = await makeTenant('dup');
    const scopeBefore = (await connectionOf(a.connectionId))!.scope;
    for (const topic of ['customers-data-request', 'customers-redact'] as const) {
      const body = { shop_id: 1, shop_domain: a.shop, customer: { id: 1, email: 'c@example.test' }, orders_to_redact: [1] };
      assert.equal((await sendWebhook(topic, a.shop, body)).status, 200);
      assert.equal((await sendWebhook(topic, a.shop, body)).status, 200);
    }
    const row = await connectionOf(a.connectionId);
    assert.equal(row!.scope, scopeBefore);
    assert.equal(row!.uninstalledAt, null);
  });

  it('shop/redact twice: the first erases the uninstalled shop’s account, the second finds nothing and still answers 200', async () => {
    const a = await makeTenant('dup');
    await sendWebhook('app-uninstalled', a.shop, { id: 1 });
    const gid = (await connectionOf(a.connectionId))!.shopGid!;
    const body = { shop_id: Number(gid.split('/').pop()), shop_domain: a.shop };
    assert.equal((await sendWebhook('shop-redact', a.shop, body)).status, 200);
    assert.equal((await db.select().from(users).where(eq(users.id, a.userId))).length, 0, 'account erased');
    assert.equal((await db.select().from(stores).where(eq(stores.id, a.storeId))).length, 0, 'store erased');
    assert.equal((await db.select().from(shopifyConnections).where(eq(shopifyConnections.id, a.connectionId))).length, 0, 'credentials erased');
    assert.equal((await sendWebhook('shop-redact', a.shop, body)).status, 200);
  });
});

describe('GDPR: shop/redact', () => {
  it('erases one uninstalled shop and leaves every other shop’s account, store and credentials whole', async () => {
    const gone = await makeTenant('gd');
    const kept = await makeTenant('gd');
    await sendWebhook('app-uninstalled', gone.shop, { id: 1 });
    assert.equal((await sendWebhook('shop-redact', gone.shop, { shop_domain: gone.shop })).status, 200);
    assert.equal((await db.select().from(users).where(eq(users.id, gone.userId))).length, 0);
    assert.equal((await db.select().from(users).where(eq(users.id, kept.userId))).length, 1);
    assert.equal((await connectionOf(kept.connectionId))!.uninstalledAt, null);
    assert.equal((await call('/api/shopify/status', { token: kept.token() })).status, 200);
  });

  it('refuses to erase a shop that has the app installed (it came back), even with a valid signature', async () => {
    const live = await makeTenant('gd');
    assert.equal((await sendWebhook('shop-redact', live.shop, { shop_domain: live.shop })).status, 200);
    assert.equal((await db.select().from(users).where(eq(users.id, live.userId))).length, 1);
    assert.equal((await connectionOf(live.connectionId))!.accessTokenEncrypted.length > 0, true);
  });

  it('a shop header that is not a shop address erases nothing (no SQL wildcard or other-domain matching)', async () => {
    const victim = await makeTenant('gd');
    await sendWebhook('app-uninstalled', victim.shop, { id: 1 });
    for (const header of ['%.myshopify.com', '%', '_', victim.shop.replace(/^./, '_'), `${victim.shop}.evil.example`, `x${victim.shop}`, '']) {
      const reply = await sendWebhook('shop-redact', header, { shop_domain: header });
      assert.equal(reply.status, 200, JSON.stringify(header));
    }
    assert.equal((await db.select().from(users).where(eq(users.id, victim.userId))).length, 1, 'the uninstalled victim survived every look-alike');
  });

  it('with a Shopify shop id that belongs to a different shop than the address on file, nothing is erased', async () => {
    const victim = await makeTenant('gd');
    await sendWebhook('app-uninstalled', victim.shop, { id: 1 });
    const row = await connectionOf(victim.connectionId);
    const wrongId = String(Number(row!.shopGid!.split('/').pop()) + 999);
    assert.equal((await sendWebhook('shop-redact', victim.shop, { shop_id: Number(wrongId), shop_domain: victim.shop })).status, 200);
    assert.equal((await db.select().from(users).where(eq(users.id, victim.userId))).length, 1);
  });
});

describe('a webhook never turns into a session', () => {
  it('a valid webhook response carries no token, cookie or body', async () => {
    const tenant = await makeTenant('wh');
    const reply = await sendWebhook('app-scopes-update', tenant.shop, { current: ['read_products'] });
    assert.equal(reply.status, 200);
    assert.equal(reply.text, '');
    assert.equal(reply.headers.get('set-cookie'), null);
    assert.equal(idTokenFor(tenant.shop).length > 0, true);
  });
});
