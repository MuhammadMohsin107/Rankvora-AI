// ─── The one-at-a-time claim on a store document (npm test) ───
// `claimDocument` is what keeps two requests from doing the same thing at once (an OAuth return, a
// sync, an index check). Its weak spot was taking over a claim that had gone stale: a waiter that had
// READ the stale claim could, after another waiter had already replaced it, delete that waiter's FRESH
// claim and insert its own, and both would believe they held it.

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { eq } from 'drizzle-orm';

await import('./helpers/database.js');
const { db, runWithDatabase } = await import('../db/client.js');
const { insertReturning } = await import('../db/returning.js');
const { pageSettings, stores, users } = await import('../db/schema.js');
const { claimDocument, claimDocumentToken, deleteDocument, readDocument, releaseClaim, withStoreClaim, writeDocument } = await import('../services/store-document.service.js');

let counter = 0;
async function newStore(): Promise<number> {
  counter += 1;
  const user = await insertReturning(users, { fullName: 'Test', email: `claim${counter}@example.com` });
  const store = await insertReturning(stores, {
    ownerId: user.id, workspaceName: 'W', name: `Store ${counter}`, url: 'https://shop.example', platform: 'Shopify',
    industry: 'x', country: 'PK', timezone: 'UTC', currency: 'PKR',
  });
  return store.id;
}

const LONG_AGO = () => new Date(Date.now() - 60 * 60 * 1000).toISOString();

/**
 * A database for ONE caller whose DELETE waits at a gate. It lets a test hold a waiter after it has read
 * the stale claim and before it removes it, so another waiter can finish a whole takeover in between: the
 * exact interleaving that two real requests can produce, made repeatable.
 */
function databaseWithHeldDelete() {
  // Captured outside the run below, where `db` still points at the real database.
  const real = { select: db.select, insert: db.insert, update: db.update, delete: db.delete, run: db.run };
  let reachedDelete!: () => void;
  const atDelete = new Promise<void>((resolve) => { reachedDelete = resolve; });
  let open!: () => void;
  const gate = new Promise<void>((resolve) => { open = resolve; });

  const held = {
    ...real,
    delete: (table: unknown) => {
      const builder = (real.delete as (t: unknown) => { where: (c: unknown) => { then: (a: unknown, b: unknown) => unknown } })(table);
      const where = builder.where.bind(builder);
      builder.where = (condition: unknown) => {
        const query = where(condition);
        const run = query.then.bind(query);
        query.then = (resolve: unknown, reject: unknown) => {
          reachedDelete();
          return gate.then(() => run(resolve, reject));
        };
        return query;
      };
      return builder;
    },
  };
  return { database: held as never, atDelete, open };
}

describe('claimDocument', () => {
  it('gives the right to the first caller and refuses the next while the claim is fresh', async () => {
    const storeId = await newStore();
    assert.equal(await claimDocument(storeId, 'job', 60_000), true);
    assert.equal(await claimDocument(storeId, 'job', 60_000), false);
  });

  it('can be taken again once the holder has released it', async () => {
    const storeId = await newStore();
    assert.equal(await claimDocument(storeId, 'job', 60_000), true);
    await deleteDocument(storeId, 'job');
    assert.equal(await claimDocument(storeId, 'job', 60_000), true);
  });

  it('lets exactly one of several callers take over a stale claim', async () => {
    const storeId = await newStore();
    await writeDocument(storeId, 'job', { at: LONG_AGO() });

    const results = await Promise.all(Array.from({ length: 6 }, () => claimDocument(storeId, 'job', 60_000)));

    assert.equal(results.filter(Boolean).length, 1, `exactly one caller may win, got ${JSON.stringify(results)}`);
    const stored = await readDocument<{ at: string }>(storeId, 'job');
    assert.ok(stored && Date.now() - Date.parse(stored.at) < 60_000, 'the stored claim is the winner\'s fresh one');
  });

  it('does not delete a fresh claim that another waiter put in place after this one read the stale one', async () => {
    const storeId = await newStore();
    await writeDocument(storeId, 'job', { at: LONG_AGO() });

    // Waiter B reads the stale claim and stops just before removing it.
    const slow = databaseWithHeldDelete();
    const waiterB = runWithDatabase(slow.database, () => claimDocument(storeId, 'job', 60_000));
    await slow.atDelete;

    // Waiter A takes the stale claim over completely in the meantime.
    assert.equal(await claimDocument(storeId, 'job', 60_000), true, 'waiter A took over the stale claim');
    const freshClaim = await readDocument<{ at: string }>(storeId, 'job');

    // Waiter B carries on. Its claim was based on a claim that no longer exists, so it must be refused
    // and must leave A's claim exactly as it is.
    slow.open();
    assert.equal(await waiterB, false, 'waiter B must not also believe it holds the claim');
    assert.deepEqual(await readDocument(storeId, 'job'), freshClaim, 'A\'s claim is untouched');
    assert.equal(await claimDocument(storeId, 'job', 60_000), false, 'and the claim is still held');
  });

  it('lets the holder release its own claim, and only its own', async () => {
    const storeId = await newStore();
    const mine = await claimDocumentToken(storeId, 'job', 60_000);
    assert.ok(mine);
    assert.equal(await claimDocumentToken(storeId, 'job', 60_000), null);

    // A holder that ran past its time has lost the claim to the next caller...
    await writeDocument(storeId, 'job', { at: LONG_AGO(), token: mine });
    const next = await claimDocumentToken(storeId, 'job', 60_000);
    assert.ok(next && next !== mine);

    // ...and letting go of the OLD claim must not take the new holder's away.
    await releaseClaim(storeId, 'job', mine);
    assert.equal(await claimDocumentToken(storeId, 'job', 60_000), null, 'the new holder still holds it');

    await releaseClaim(storeId, 'job', next);
    assert.ok(await claimDocumentToken(storeId, 'job', 60_000), 'free again once its own holder lets go');
  });

  it('treats a stored value without a time as stale rather than holding the claim for ever', async () => {
    const storeId = await newStore();
    await writeDocument(storeId, 'job', { note: 'written by something else' });
    assert.equal(await claimDocument(storeId, 'job', 60_000), true);
  });

  it('keeps one row per claim', async () => {
    const storeId = await newStore();
    await claimDocument(storeId, 'job', 60_000);
    await claimDocument(storeId, 'job', 60_000);
    const rows = await db.select().from(pageSettings).where(eq(pageSettings.storeId, storeId));
    assert.equal(rows.filter((row) => row.slug === 'sys:job').length, 1);
  });
});

describe('withStoreClaim', () => {
  const busy = () => new Error('busy');

  it('runs the work, hands back what it returned, and lets go afterwards', async () => {
    const storeId = await newStore();
    assert.equal(await withStoreClaim(storeId, 'job', 60_000, busy, async () => 'done'), 'done');
    assert.equal(await readDocument(storeId, 'job'), null);
  });

  it('turns a second caller away without running its work, and says what the caller asked it to say', async () => {
    const storeId = await newStore();
    let release!: () => void;
    const first = withStoreClaim(storeId, 'job', 60_000, busy, () => new Promise<void>((resolve) => { release = resolve; }));
    await new Promise((resolve) => setTimeout(resolve, 10));

    let ran = false;
    await assert.rejects(withStoreClaim(storeId, 'job', 60_000, busy, async () => { ran = true; }), { message: 'busy' });
    assert.equal(ran, false);

    release();
    await first;
    assert.equal(await withStoreClaim(storeId, 'job', 60_000, busy, async () => 'again'), 'again');
  });

  it('lets go when the work fails, and passes the failure on unchanged', async () => {
    const storeId = await newStore();
    await assert.rejects(withStoreClaim(storeId, 'job', 60_000, busy, async () => { throw new Error('the work failed'); }), { message: 'the work failed' });
    assert.equal(await readDocument(storeId, 'job'), null);
  });

  it('does not turn finished work into an error when the claim cannot be given back', async () => {
    const storeId = await newStore();
    const real = { select: db.select, insert: db.insert, update: db.update, run: db.run };
    const refusing = () => { throw new Error('D1_ERROR: simulated'); };
    const failing = { ...real, delete: refusing } as never;

    assert.equal(await runWithDatabase(failing, () => withStoreClaim(storeId, 'job', 60_000, busy, async () => 'finished')), 'finished');
    // It was left in place, and expires by itself.
    assert.ok(await readDocument(storeId, 'job'));
  });

  it('lets go only of its own claim when the work ran past its time', async () => {
    const storeId = await newStore();
    let releaseFirst!: () => void;
    let releaseSecond!: () => void;
    // Whether a claim is still held is judged by the caller that finds it, with that caller's own time limit.
    // The first one's is tiny, so the second can take its claim over while the first is still working.
    const first = withStoreClaim(storeId, 'job', 5, busy, () => new Promise<void>((resolve) => { releaseFirst = resolve; }));
    await new Promise((resolve) => setTimeout(resolve, 20));
    const second = withStoreClaim(storeId, 'job', 5, busy, () => new Promise<void>((resolve) => { releaseSecond = resolve; }));
    await new Promise((resolve) => setTimeout(resolve, 20));

    // The first one finishes late. The second one's claim must still stand (a caller with a normal time limit finds it held).
    releaseFirst();
    await first;
    assert.equal(await claimDocumentToken(storeId, 'job', 60_000), null, 'the second caller still holds it');

    releaseSecond();
    await second;
    assert.ok(await claimDocumentToken(storeId, 'job', 60_000), 'free once the second caller is done');
  });
});
