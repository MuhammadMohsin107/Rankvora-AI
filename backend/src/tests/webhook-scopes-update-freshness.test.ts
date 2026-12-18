// ─── app/scopes_update: only a fresh delivery rewrites a shop's stored scopes (npm test) ─────────────
// Shopify signs the BODY of a webhook and nothing else. The shop a delivery is applied to comes from the
// X-Shopify-Shop-Domain header, which the signature does not cover, and the scopes payload names no shop. So a
// genuine, signed delivery for shop A could be re-sent with shop B in that header and would rewrite B's stored
// `scope` — the string fixability.service.ts compares before it offers an Apply.
//
// What this proves, over HTTP against the real app and the in-memory database:
//   • a delivery triggered a minute ago is applied;
//   • one triggered more than ten minutes ago, one with no X-Shopify-Triggered-At and one whose value is not a date
//     are acknowledged (200, so Shopify stops retrying) but change nothing — a trigger makes any write to the row
//     fail the request, and the row is compared afterwards — and the log says so once, with the reason;
//   • the replay itself — A's signed body, B's header, an old timestamp — leaves B's scopes alone;
//   • the body's own `updated_at` is signed, so an old one is refused even when the (unsigned) header claims "now";
//   • a delivery that names the scopes already stored writes nothing at all, not even the webhook stamp.
// Shopify itself is never contacted.

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { eq, sql } from 'drizzle-orm';
import { FULL_SCOPE, makeTenant, sendWebhook, startApp, stopApp } from './helpers/qa-auth-shopify.js';

const { db } = await import('../db/client.js');
const { shopifyConnections } = await import('../db/schema.js');

const row = async (id: number) => (await db.select().from(shopifyConnections).where(eq(shopifyConnections.id, id)))[0]!;
const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

const GRANTED = ['read_products', 'write_products'];
const body = (extra: Record<string, unknown> = {}) => ({ id: 1, previous: ['read_products'], current: GRANTED, ...extra });

/** Posts a scopes delivery. `triggeredAt` undefined sends no X-Shopify-Triggered-At header at all. */
const deliver = (shop: string, payload: unknown, triggeredAt?: string) =>
  sendWebhook('app-scopes-update', shop, payload, { headers: triggeredAt === undefined ? {} : { 'X-Shopify-Triggered-At': triggeredAt } });

/** Every app/scopes_update line written to the log while `run` is going, so a test can see what the handler said. */
async function logged(run: () => Promise<void>): Promise<string[]> {
  const lines: string[] = [];
  const original = console.log;
  console.log = (...args: unknown[]) => { lines.push(args.map(String).join(' ')); };
  try { await run(); } finally { console.log = original; }
  return lines.filter((line) => line.includes('app/scopes_update'));
}

/**
 * Runs `run` while ANY update of the tenant's connection row fails the request, and afterwards checks that the row is
 * exactly as it was. An ignored delivery must write nothing: not the scopes, and not the webhook stamp either.
 */
async function untouched(tenant: { connectionId: number }, run: () => Promise<void>): Promise<void> {
  const before = await row(tenant.connectionId);
  const name = `sf_no_writes_${tenant.connectionId}`;
  await db.run(sql.raw(`CREATE TRIGGER ${name} BEFORE UPDATE ON shopify_connections WHEN NEW.id = ${tenant.connectionId} BEGIN SELECT RAISE(ABORT, 'unexpected write'); END`));
  try { await run(); } finally { await db.run(sql.raw(`DROP TRIGGER ${name}`)); }
  assert.deepEqual(await row(tenant.connectionId), before, 'the connection row is exactly as it was');
}

before(startApp);
after(stopApp);

describe('app/scopes_update freshness', () => {
  it('applies a delivery that was triggered a minute ago', async () => {
    const tenant = await makeTenant('sf-fresh');
    const reply = await deliver(tenant.shop, body(), minutesAgo(1));
    assert.equal(reply.status, 200);
    const stored = await row(tenant.connectionId);
    assert.equal(stored.scope, GRANTED.join(','));
    assert.ok(stored.lastWebhookAt, 'the delivery is stamped');
  });

  it('still applies one that took nine minutes to arrive', async () => {
    const tenant = await makeTenant('sf-nine');
    assert.equal((await deliver(tenant.shop, body(), minutesAgo(9))).status, 200);
    assert.equal((await row(tenant.connectionId)).scope, GRANTED.join(','));
  });

  it('acknowledges but ignores one triggered eleven minutes ago, and says why in one log line', async () => {
    const tenant = await makeTenant('sf-stale');
    let status = 0;
    let lines: string[] = [];
    await untouched(tenant, async () => {
      lines = await logged(async () => { status = (await deliver(tenant.shop, body(), minutesAgo(11))).status; });
    });
    assert.equal(status, 200, 'answered 200 so Shopify does not keep retrying');
    assert.equal((await row(tenant.connectionId)).scope, FULL_SCOPE, 'the stored scopes are untouched');
    assert.equal(lines.length, 1, lines.join('\n'));
    assert.match(lines[0]!, /ignored/);
    assert.match(lines[0]!, /10 minutes/, 'the line names the limit it was held to');
  });

  it('ignores a delivery with no X-Shopify-Triggered-At header, and says which header', async () => {
    const tenant = await makeTenant('sf-missing');
    let status = 0;
    let lines: string[] = [];
    await untouched(tenant, async () => {
      lines = await logged(async () => { status = (await deliver(tenant.shop, body())).status; });
    });
    assert.equal(status, 200);
    assert.equal(lines.length, 1, lines.join('\n'));
    assert.match(lines[0]!, /ignored.*X-Shopify-Triggered-At/);
  });

  it('ignores a delivery whose X-Shopify-Triggered-At is not a date', async () => {
    const tenant = await makeTenant('sf-garbage');
    await untouched(tenant, async () => {
      for (const value of ['yesterday', '', 'NaN', '0x10', 'not a timestamp']) {
        assert.equal((await deliver(tenant.shop, body(), value)).status, 200, JSON.stringify(value));
      }
    });
  });

  it('ignores a timestamp that is not "now" in either direction', async () => {
    const tenant = await makeTenant('sf-future');
    const twoHoursAhead = new Date(Date.now() + 2 * 3_600_000).toISOString();
    await untouched(tenant, async () => {
      assert.equal((await deliver(tenant.shop, body(), twoHoursAhead)).status, 200);
    });
  });

  it('a signed delivery for shop A, replayed hours later with shop B in the header, leaves B alone', async () => {
    const a = await makeTenant('sf-a');
    const b = await makeTenant('sf-b');
    // What Shopify once signed for A. The attacker holds the bytes; the shop header is theirs to choose. Six hours
    // is inside the 48 hours the controller accepts for retries, which is the gap this closes.
    const hoursAgo = minutesAgo(6 * 60);
    const capturedForA = body({ current: ['read_products'], updated_at: hoursAgo });
    await untouched(a, async () => {
      await untouched(b, async () => {
        assert.equal((await deliver(b.shop, capturedForA, hoursAgo)).status, 200);
      });
    });
    assert.equal((await row(b.connectionId)).scope, FULL_SCOPE, 'B’s scopes were not rewritten');
  });

  it('the same replay with a header that claims "now" still cannot get past the signed body’s own date', async () => {
    const b = await makeTenant('sf-b-now');
    // The header is not signed, so the attacker can write whatever they like there. The body’s updated_at is signed.
    await untouched(b, async () => {
      assert.equal((await deliver(b.shop, body({ current: ['read_products'], updated_at: minutesAgo(6 * 60) }), minutesAgo(0))).status, 200);
    });
  });

  it('refuses a body whose own signed updated_at is old, even when the header says it is fresh', async () => {
    const tenant = await makeTenant('sf-signed');
    let lines: string[] = [];
    await untouched(tenant, async () => {
      lines = await logged(async () => { assert.equal((await deliver(tenant.shop, body({ updated_at: minutesAgo(60) }), minutesAgo(0))).status, 200); });
    });
    assert.equal(lines.length, 1, lines.join('\n'));
    assert.match(lines[0]!, /ignored.*updated_at/);
  });

  it('applies a body whose updated_at is recent', async () => {
    const tenant = await makeTenant('sf-signed-ok');
    assert.equal((await deliver(tenant.shop, body({ updated_at: minutesAgo(1) }), minutesAgo(1))).status, 200);
    assert.equal((await row(tenant.connectionId)).scope, GRANTED.join(','));
  });

  it('ignores an updated_at that is not a date, and goes by the header', async () => {
    const tenant = await makeTenant('sf-signed-odd');
    assert.equal((await deliver(tenant.shop, body({ updated_at: 'sometime' }), minutesAgo(1))).status, 200);
    assert.equal((await row(tenant.connectionId)).scope, GRANTED.join(','));
  });

  it('answers 200 for a shop it does not know', async () => {
    assert.equal((await deliver('nobody-sf.myshopify.com', body(), minutesAgo(0))).status, 200);
  });
});

describe('app/scopes_update that changes nothing', () => {
  it('writes nothing when the scopes are the ones already stored (in any order)', async () => {
    const tenant = await makeTenant('sf-same', { scope: 'write_products,read_products' });
    await untouched(tenant, async () => {
      const reply = await deliver(tenant.shop, body(), minutesAgo(0));
      assert.equal(reply.status, 200, reply.text);
    });
    const stored = await row(tenant.connectionId);
    assert.equal(stored.scope, 'write_products,read_products', 'the stored string is left exactly as it was');
    assert.equal(stored.lastWebhookAt, null, 'and no stamp was bumped');
  });

  it('still writes when one scope differs', async () => {
    const tenant = await makeTenant('sf-diff', { scope: 'read_products' });
    assert.equal((await deliver(tenant.shop, body(), minutesAgo(0))).status, 200);
    assert.equal((await row(tenant.connectionId)).scope, GRANTED.join(','));
  });

  it('writes when a scope has been removed, too', async () => {
    const tenant = await makeTenant('sf-fewer', { scope: 'read_products,write_products' });
    assert.equal((await deliver(tenant.shop, { id: 1, previous: GRANTED, current: ['read_products'] }, minutesAgo(0))).status, 200);
    assert.equal((await row(tenant.connectionId)).scope, 'read_products');
  });
});
