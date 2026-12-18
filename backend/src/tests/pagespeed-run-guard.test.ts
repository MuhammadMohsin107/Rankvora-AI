// ─── PageSpeed: one merchant-started speed test per store at a time (audit L8) (npm test) ───
// POST /api/pagespeed/run and /run-page each ask Google twice (mobile and desktop) on the server's shared key and
// store two readings. A double click, or a second tab, ran the pair twice: double the quota spent, and two near
// identical readings stored. The REAL app over HTTP on the in-memory database; Google is a local stand-in.

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { eq } from 'drizzle-orm';
import { call, makeTenant, startApp, stopApp, type Tenant } from './helpers/qa-inventory-core.js';

const { db } = await import('../db/client.js');
const { pagespeedReports } = await import('../db/schema.js');
const service = await import('../services/pagespeed.service.js');
const { readDocument, writeDocument } = await import('../services/store-document.service.js');

const LOCK = 'pagespeed-run-lock';
const RUN = '/api/pagespeed/run';
const RUN_PAGE = '/api/pagespeed/run-page';
const PAGE_BODY = { page: 'product', address: '/products/linen-shirt' };

/** What the stand-in for Google does next. */
const script = {
  /** The next `holdAsks` questions wait for `hold`: a measurement that stays in flight. */
  hold: null as Promise<void> | null,
  holdAsks: 0,
  heldArrived: null as (() => void) | null,
  reply: 'ok' as 'ok' | 'quota',
};
const asked: string[] = [];

const lighthouse = (url: string) => new Response(JSON.stringify({
  lighthouseResult: {
    finalDisplayedUrl: url,
    categories: { performance: { score: 0.5 } },
    audits: { 'largest-contentful-paint': { numericValue: 5000 }, 'cumulative-layout-shift': { numericValue: 0.02 } },
  },
}), { status: 200 });

before(async () => {
  await startApp();
  const blocking = globalThis.fetch;
  globalThis.fetch = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
    if (url.hostname !== 'www.googleapis.com') return blocking(input, init);
    const measured = url.searchParams.get('url')!;
    asked.push(measured);
    if (script.holdAsks > 0) {
      script.holdAsks -= 1;
      if (script.holdAsks === 0) script.heldArrived?.();
      await script.hold;
    }
    if (script.reply === 'quota') return new Response(JSON.stringify({ error: { status: 'RESOURCE_EXHAUSTED' } }), { status: 429 });
    return lighthouse(measured);
  }) as typeof fetch;
});
after(async () => { await stopApp(); });

const post = (tenant: Tenant, path: string, body: unknown) => call(path, { method: 'POST', token: tenant.token(), body });
const readings = (tenant: Tenant) => db.select().from(pagespeedReports).where(eq(pagespeedReports.storeId, tenant.storeId));

/** Starts a speed test and waits until both of its questions are with Google; `finish()` lets Google answer. */
async function startHeldTest(tenant: Tenant, path: string, body: unknown) {
  let finish!: () => void;
  script.hold = new Promise<void>((resolve) => { finish = resolve; });
  script.holdAsks = 2;
  const reached = new Promise<void>((resolve) => { script.heldArrived = resolve; });
  const reply = post(tenant, path, body);
  await reached;
  return { reply, finish };
}

describe('one speed test per store at a time (L8)', () => {
  it('refuses a second test while the first is being measured, and accepts another once it has finished', async () => {
    const tenant = await makeTenant('speed-guard');
    script.reply = 'ok';
    asked.length = 0;
    const running = await startHeldTest(tenant, RUN, {});
    try {
      const refused = await post(tenant, RUN, {});
      assert.equal(refused.status, 409, `a second test during the first was answered ${refused.status} ${refused.text.slice(0, 120)}`);
      assert.equal(refused.json.code, 'PAGESPEED_RUN_IN_PROGRESS');
      assert.match(refused.json.error, /already running/i);
      assert.equal(asked.length, 2, 'the refused test must not have asked Google anything');
    } finally {
      running.finish();
    }

    const first = await running.reply;
    assert.equal(first.status, 200, first.text.slice(0, 200));
    assert.equal((await readings(tenant)).length, 2, 'one pair of readings, not two');

    const third = await post(tenant, RUN, {});
    assert.equal(third.status, 200, third.text.slice(0, 200));
    assert.equal((await readings(tenant)).length, 4);
    assert.equal(await readDocument(tenant.storeId, LOCK), null, 'the claim must be released when the test ends');
  });

  for (const [running, refused] of [[RUN, RUN_PAGE], [RUN_PAGE, RUN], [RUN_PAGE, RUN_PAGE]] as const) {
    it(`one claim covers both kinds of test: ${running.split('/').pop()} in progress, ${refused.split('/').pop()} refused`, async () => {
      const tenant = await makeTenant('speed-guard-kinds');
      script.reply = 'ok';
      const held = await startHeldTest(tenant, running, running === RUN ? {} : PAGE_BODY);
      try {
        const reply = await post(tenant, refused, refused === RUN ? {} : { page: 'collection', address: '/collections/summer' });
        assert.equal(reply.status, 409, `${reply.status} ${reply.text.slice(0, 120)}`);
        assert.equal(reply.json.code, 'PAGESPEED_RUN_IN_PROGRESS');
      } finally {
        held.finish();
      }
      assert.equal((await held.reply).status, 200);
      assert.equal((await readings(tenant)).length, 2);
    });
  }

  it('is per store: a test running for one store does not hold back another store', async () => {
    const busy = await makeTenant('speed-guard-a');
    const other = await makeTenant('speed-guard-b');
    script.reply = 'ok';
    const held = await startHeldTest(busy, RUN, {});
    try {
      const reply = await post(other, RUN, {});
      assert.equal(reply.status, 200, `another store's test was answered ${reply.status} ${reply.text.slice(0, 120)}`);
    } finally {
      held.finish();
    }
    assert.equal((await held.reply).status, 200);
  });

  it('frees the store when Google fails the test, so the merchant can try again', async () => {
    const tenant = await makeTenant('speed-guard-fail');
    script.reply = 'quota';
    const failed = await post(tenant, RUN, {});
    assert.equal(failed.status, 502, failed.text.slice(0, 200));
    assert.equal(failed.json.code, 'PAGESPEED_RUN_FAILED', 'the way a failure is reported is unchanged');
    assert.equal(await readDocument(tenant.storeId, LOCK), null, 'a failed test must not leave the store claimed');

    script.reply = 'ok';
    const retry = await post(tenant, RUN, {});
    assert.equal(retry.status, 200, `${retry.status} ${retry.text.slice(0, 120)}`);
  });

  it('does not take a claim for a request that is refused before anything is measured', async () => {
    const tenant = await makeTenant('speed-guard-early');
    script.reply = 'ok';
    asked.length = 0;
    const elsewhere = await post(tenant, RUN_PAGE, { page: 'product', address: 'https://someone-else.example/products/x' });
    assert.equal(elsewhere.status, 422);
    assert.equal(elsewhere.json.code, 'PAGESPEED_PAGE_INVALID');
    assert.equal(await readDocument(tenant.storeId, LOCK), null);
    assert.deepEqual(asked, []);
  });

  it('does not let the claim of a test that died block the store for ever, but does honour a recent one', async () => {
    const tenant = await makeTenant('speed-guard-stale');
    script.reply = 'ok';

    // Taken a minute ago: that test may well still be waiting on Google.
    await writeDocument(tenant.storeId, LOCK, { at: new Date(Date.now() - 60_000).toISOString() });
    const recent = await post(tenant, RUN, {});
    assert.equal(recent.status, 409);
    assert.equal(recent.json.code, 'PAGESPEED_RUN_IN_PROGRESS');

    // Taken ten minutes ago: a run is cut off after two, so whoever took it is gone.
    await writeDocument(tenant.storeId, LOCK, { at: new Date(Date.now() - 10 * 60_000).toISOString() });
    const afterCrash = await post(tenant, RUN, {});
    assert.equal(afterCrash.status, 200, `a claim ten minutes old still blocked the store: ${afterCrash.status} ${afterCrash.text.slice(0, 120)}`);
    assert.equal(await readDocument(tenant.storeId, LOCK), null);
  });

  it('never makes the refresh beside an analysis wait for, or be refused by, a merchant\'s test', async () => {
    const tenant = await makeTenant('speed-guard-refresh');
    script.reply = 'ok';
    const held = await startHeldTest(tenant, RUN, {});
    try {
      const refresh = service.startPageSpeedRefresh(tenant.storeId);
      assert.equal(await refresh.home, 'measured', 'the analysis must still be able to take its own reading');
      await refresh.done;
      assert.equal((await readings(tenant)).length, 2, 'the refresh stored its pair while the merchant\'s test was still out');
    } finally {
      held.finish();
    }
    assert.equal((await held.reply).status, 200);
    assert.equal((await readings(tenant)).length, 4);
    assert.equal(await readDocument(tenant.storeId, LOCK), null);
  });
});
