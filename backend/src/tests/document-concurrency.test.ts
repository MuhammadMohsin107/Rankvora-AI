// ─── Two requests at the same moment, on one saved document (npm test) ───
// Several services keep a small JSON document per store and change it by reading it, editing it and
// writing the whole thing back. When two requests overlap (two tabs, an autosave and a manual save),
// the second write used to erase the first one's change without any error. Each test here runs the
// REAL service functions against the in-memory database built from the D1 migration, starts two or
// more of them at once, and checks that every change is there afterwards.
//
// Promise.all puts two copies of the same function in step, which is enough for most of these. Where
// it is not (a toggle clicked while a submission is under way, a delete while a draft is created),
// `holdWrite` makes the ordering certain: it keeps one request's write back until the other request
// has finished, which is exactly the order in which the old code lost data. `failWrite` makes one
// write fail, to check what is left when a request that writes twice stops between the two.

import assert from 'node:assert/strict';
import { after, beforeEach, describe, it } from 'node:test';
import type { Database } from '../db/client.js';
import type { ContentDraft } from '../services/content-draft.service.js';

await import('./helpers/database.js');
const { and, eq, like } = await import('drizzle-orm');
const { closeDatabase, db, runWithDatabase } = await import('../db/client.js');
const { insertReturning } = await import('../db/returning.js');
const { pageSettings, stores, users } = await import('../db/schema.js');
const { setIndexNowKey } = await import('../services/ai-discovery.service.js');
const drafts = await import('../services/content-draft.service.js');
const indexnow = await import('../services/indexnow.service.js');
const competitors = await import('../services/competitor.service.js');
const { deleteDocument, writeDocument } = await import('../services/store-document.service.js');
const { prependToList, readList } = await import('../lib/saved-list.js');

// ─── No test may leave the machine ───────────────────────────────────

const KEY = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';
const routes = new Map<string, () => Response>();
const replies: Array<() => Response> = [];

const realFetch = globalThis.fetch;
globalThis.fetch = (async (input: string | URL) => {
  const url = String(input);
  if (url === indexnow.INDEXNOW_ENDPOINT) {
    const reply = replies.shift();
    assert.ok(reply, 'IndexNow was called more often than this test expected');
    return reply();
  }
  const route = routes.get(url);
  if (!route) throw new Error(`No test may call ${url}`);
  return route();
}) as typeof fetch;

after(() => {
  globalThis.fetch = realFetch;
  closeDatabase();
});
beforeEach(() => {
  routes.clear();
  replies.length = 0;
});

// ─── Helpers ─────────────────────────────────────────────────────────

let counter = 0;

async function fixture() {
  counter += 1;
  const origin = `https://concurrency${counter}.example.com`;
  const user = await insertReturning(users, { fullName: 'Test', email: `concurrency${counter}-${process.pid}@example.com` });
  const store = await insertReturning(stores, {
    ownerId: user.id, workspaceName: 'W', name: `Concurrency ${counter}`, url: origin, platform: 'Shopify',
    industry: 'x', country: 'PK', timezone: 'UTC', currency: 'PKR',
  });
  return { storeId: store.id, store: { id: store.id, url: origin }, origin };
}

const refusedWith = (code: string) => (error: unknown) => (error as { code?: string }).code === code;

/** How many requests went through, and the codes of the ones that were refused. */
function outcome(results: PromiseSettledResult<unknown>[]) {
  return {
    done: results.filter((result) => result.status === 'fulfilled').length,
    refused: results.flatMap((result) => (result.status === 'rejected' ? [String((result.reason as { code?: string }).code ?? result.reason)] : [])),
  };
}

/**
 * Runs `operation` with every write it makes to the database passing through `before(n)` first, where
 * n counts the writes from 1. Reads go straight through. A statement is only sent when it is awaited,
 * so the wait goes in front of `then`.
 */
function withWrites<T>(operation: () => Promise<T>, before: (nth: number) => Promise<void>): Promise<T> {
  let writes = 0;
  const gate = () => before((writes += 1));

  const held = (statement: object): object => new Proxy(statement, {
    get(target, property) {
      if (property === 'then') {
        const then = Reflect.get(target, 'then') as ((...args: unknown[]) => unknown) | undefined;
        return then && ((resolve: unknown, reject: unknown) => gate().then(() => then.call(target, resolve, reject), reject as (error: unknown) => void));
      }
      const value = Reflect.get(target, property);
      if (typeof value !== 'function') return value;
      return (...args: unknown[]) => {
        const next = value.apply(target, args);
        return next !== null && typeof next === 'object' ? held(next) : next;
      };
    },
  });

  // The real database's own methods, taken before the operation starts (from then on `db` is this wrapper).
  const real = { select: db.select, insert: db.insert, update: db.update, delete: db.delete } as unknown as Record<'select' | 'insert' | 'update' | 'delete', (...args: unknown[]) => object>;
  const database = {
    select: real.select,
    insert: (...args: unknown[]) => held(real.insert(...args)),
    update: (...args: unknown[]) => held(real.update(...args)),
    delete: (...args: unknown[]) => held(real.delete(...args)),
  } as unknown as Database;
  return runWithDatabase(database, operation);
}

/**
 * Keeps the `nth` write of `operation` back. By then the operation has READ what it is about to change.
 * `waiting` settles when it is at that point; the test then does what another request would have done
 * in the meantime, and `release()` lets the write go ahead.
 */
function holdWrite<T>(operation: () => Promise<T>, nth = 1) {
  let release!: () => void;
  let reached!: () => void;
  const open = new Promise<void>((resolve) => { release = resolve; });
  const arrived = new Promise<void>((resolve) => { reached = resolve; });
  const result = withWrites(operation, async (n) => {
    if (n !== nth) return;
    reached();
    await open;
  });
  // Without this, an operation that finished before its nth write would leave the test waiting for ever.
  const finishedEarly = result.then(() => { throw new Error(`the operation finished before its write number ${nth}`); });
  return { result, waiting: Promise.race([arrived, finishedEarly]), release };
}

/** `operation`, with its `nth` write refused by the database. Everything before it was written. */
const failWrite = <T>(operation: () => Promise<T>, nth: number) =>
  withWrites(operation, async (n) => {
    if (n === nth) throw new Error('the database refused this write');
  });

const draftDocuments = async (storeId: number) =>
  (await db.select({ slug: pageSettings.slug }).from(pageSettings)
    .where(and(eq(pageSettings.storeId, storeId), like(pageSettings.slug, 'sys:content-draft:%')))).length;

// ─── Content drafts ──────────────────────────────────────────────────

describe('content drafts', () => {
  it('lists every draft when several are created at the same time', async () => {
    const { storeId } = await fixture();
    const made = await Promise.all(['one', 'two', 'three', 'four'].map((title) => drafts.createDraft(storeId, 'page', { title })));

    const listed = await drafts.listDrafts(storeId);
    assert.deepEqual(listed.map((entry) => entry.id).sort(), made.map((draft) => draft.id).sort());
    for (const draft of made) assert.equal((await drafts.getDraft(storeId, draft.id)).title, draft.title);
  });

  it('never goes over the limit when creations overlap, and leaves no unlisted draft behind', async () => {
    const { storeId } = await fixture();
    for (let index = 0; index < drafts.MAX_DRAFTS - 1; index += 1) await drafts.createDraft(storeId, 'page', {});

    const results = await Promise.allSettled([
      drafts.createDraft(storeId, 'page', { title: 'a' }),
      drafts.createDraft(storeId, 'page', { title: 'b' }),
      drafts.createDraft(storeId, 'page', { title: 'c' }),
    ]);

    assert.deepEqual(outcome(results), { done: 1, refused: ['DRAFT_LIMIT', 'DRAFT_LIMIT'] });
    assert.equal((await drafts.listDrafts(storeId)).length, drafts.MAX_DRAFTS);
    assert.equal(await draftDocuments(storeId), drafts.MAX_DRAFTS, 'a refused draft is not kept as a document nobody can see');
  });

  it('lets exactly one of two edits made from the same version through', async () => {
    const { storeId } = await fixture();
    const draft = await drafts.createDraft(storeId, 'page', { title: 'Start', body: 'Words.' });

    const results = await Promise.allSettled([
      drafts.updateDraft(storeId, draft.id, { title: 'From one tab' }, draft.updatedAt),
      drafts.updateDraft(storeId, draft.id, { body: 'From the other tab' }, draft.updatedAt),
    ]);

    assert.deepEqual(outcome(results), { done: 1, refused: ['DRAFT_CHANGED'] });
    const winner = (results.find((result) => result.status === 'fulfilled') as PromiseFulfilledResult<ContentDraft>).value;
    assert.deepEqual(await drafts.getDraft(storeId, draft.id), winner, 'what is stored is the winner, whole');
    assert.equal((await drafts.listDrafts(storeId))[0]!.updatedAt, winner.updatedAt);
  });

  it('keeps every change in the list when different drafts are saved at the same time', async () => {
    const { storeId } = await fixture();
    const first = await drafts.createDraft(storeId, 'page', { title: 'First' });
    const second = await drafts.createDraft(storeId, 'page', { title: 'Second' });

    await Promise.all([
      drafts.updateDraft(storeId, first.id, { title: 'First, edited' }, first.updatedAt),
      drafts.updateDraft(storeId, second.id, { title: 'Second, edited' }, second.updatedAt),
    ]);

    assert.deepEqual((await drafts.listDrafts(storeId)).map((entry) => entry.title).sort(), ['First, edited', 'Second, edited']);
  });

  // What the publisher writes just before it sends a draft to Shopify (content-publish.service.ts).
  const sendingMark = (draft: ContentDraft) => ({
    ...draft,
    status: 'unconfirmed' as const,
    attempt: { at: new Date().toISOString(), visible: false, path: '/pages/original' },
  });

  it('does not let an edit that read the draft earlier turn a draft the publisher has marked as sent back into an editable one', async () => {
    const { storeId } = await fixture();
    const draft = await drafts.createDraft(storeId, 'page', { title: 'Original', body: 'Words.' });

    // The edit has read the draft (still editable, same version) and is about to write it.
    const edit = holdWrite(() => drafts.updateDraft(storeId, draft.id, { title: 'Edited' }, draft.updatedAt));
    await edit.waiting;
    await drafts.saveDraft(storeId, sendingMark(draft));
    edit.release();

    await assert.rejects(edit.result, refusedWith('DRAFT_LOCKED'));
    const stored = await drafts.getDraft(storeId, draft.id);
    assert.deepEqual([stored.status, stored.title], ['unconfirmed', 'Original']);
  });

  it('does not let the publisher’s mark, written from a copy read earlier, erase an edit made since', async () => {
    const { storeId } = await fixture();
    const draft = await drafts.createDraft(storeId, 'page', { title: 'Original', body: 'Words.' });

    // The publisher has the draft it read, and is about to write it back marked as sent.
    const mark = holdWrite(() => drafts.saveDraft(storeId, sendingMark(draft)));
    await mark.waiting;
    await drafts.updateDraft(storeId, draft.id, { title: 'Edited' }, draft.updatedAt);
    mark.release();

    // Nothing has been sent at this point, so refusing is the safe answer.
    await assert.rejects(mark.result, refusedWith('DRAFT_CHANGED'));
    const stored = await drafts.getDraft(storeId, draft.id);
    assert.deepEqual([stored.status, stored.title], ['draft', 'Edited']);
  });

  it('keeps the list right when a delete finishes between a creation reading the list and writing it', async () => {
    const { storeId } = await fixture();
    const old = await drafts.createDraft(storeId, 'page', { title: 'Old' });

    // The creation has written its document and read the list as it was (with `old` in it).
    const creation = holdWrite(() => drafts.createDraft(storeId, 'page', { title: 'New' }), 2);
    await creation.waiting;
    await drafts.deleteDraft(storeId, old.id);
    creation.release();
    const made = await creation.result;

    assert.deepEqual((await drafts.listDrafts(storeId)).map((entry) => entry.id), [made.id], 'the deleted draft is not listed again');
  });

  it('writes a new draft before it lists it', async () => {
    const { storeId } = await fixture();

    const creation = holdWrite(() => drafts.createDraft(storeId, 'page', { title: 'New' }), 2);
    await creation.waiting;
    // A failure now leaves a draft that is not listed. That does no harm: nobody has its id.
    assert.deepEqual([await draftDocuments(storeId), await drafts.listDrafts(storeId)], [1, []]);
    creation.release();
    await creation.result;

    assert.equal((await drafts.listDrafts(storeId)).length, 1);
  });

  it('takes a new draft away again when it cannot be listed', async () => {
    const { storeId } = await fixture();

    await assert.rejects(failWrite(() => drafts.createDraft(storeId, 'page', { title: 'New' }), 2), /the database refused this write/);

    assert.deepEqual(await drafts.listDrafts(storeId), []);
    assert.equal(await draftDocuments(storeId), 0, 'the document of a draft that could not be listed is not kept');
  });

  it('takes a draft out of the list before it deletes the draft', async () => {
    const { storeId } = await fixture();
    const draft = await drafts.createDraft(storeId, 'page', { title: 'Going' });

    const deletion = holdWrite(() => drafts.deleteDraft(storeId, draft.id), 2);
    await deletion.waiting;
    // A failure now leaves a draft nobody sees. The other way round it would stay listed and open to "no longer exists".
    assert.deepEqual(await drafts.listDrafts(storeId), []);
    assert.equal((await drafts.getDraft(storeId, draft.id)).title, 'Going');
    deletion.release();
    await deletion.result;

    await assert.rejects(drafts.getDraft(storeId, draft.id), refusedWith('DRAFT_NOT_FOUND'));
  });

  it('can delete a draft that is listed without a document', async () => {
    const { storeId } = await fixture();
    const draft = await drafts.createDraft(storeId, 'page', { title: 'Listed only' });
    await deleteDocument(storeId, `content-draft:${draft.id}`);
    assert.equal((await drafts.listDrafts(storeId)).length, 1);

    await drafts.deleteDraft(storeId, draft.id);

    assert.deepEqual(await drafts.listDrafts(storeId), []);
  });

  it('lists a draft again at its next save, and can delete one that is not listed', async () => {
    const { storeId } = await fixture();
    const draft = await drafts.createDraft(storeId, 'page', { title: 'Stored only' });
    await writeDocument(storeId, 'content-drafts', { items: [] });

    const edited = await drafts.updateDraft(storeId, draft.id, { title: 'Back' }, draft.updatedAt);
    assert.deepEqual((await drafts.listDrafts(storeId)).map((entry) => entry.title), ['Back']);

    await writeDocument(storeId, 'content-drafts', { items: [] });
    await drafts.deleteDraft(storeId, edited.id);
    assert.equal(await draftDocuments(storeId), 0);
    await assert.rejects(drafts.deleteDraft(storeId, edited.id), refusedWith('DRAFT_NOT_FOUND'));
  });
});

// ─── Saved lists (brand sentiment runs, query fan-out analyses) ──────

describe('saved lists', () => {
  it('keeps every entry when several are added at the same time', async () => {
    const { storeId } = await fixture();
    await Promise.all(['a', 'b', 'c', 'd', 'e'].map((id) => prependToList(storeId, 'history', { id }, 50)));

    assert.deepEqual((await readList<{ id: string }>(storeId, 'history')).map((entry) => entry.id).sort(), ['a', 'b', 'c', 'd', 'e']);
  });

  it('keeps no more than the newest few, however many arrive at once', async () => {
    const { storeId } = await fixture();
    await Promise.all(['a', 'b', 'c', 'd', 'e'].map((id) => prependToList(storeId, 'history', { id }, 3)));

    const kept = (await readList<{ id: string }>(storeId, 'history')).map((entry) => entry.id);
    assert.equal(kept.length, 3);
    assert.equal(new Set(kept).size, 3);
  });

  it('still drops the oldest entries, instead of failing, when the list has grown too large', async () => {
    const { storeId } = await fixture();
    for (const id of ['old', 'middle', 'new']) await prependToList(storeId, 'history', { id, text: 'x'.repeat(400_000) }, 10);

    assert.deepEqual((await readList<{ id: string }>(storeId, 'history')).map((entry) => entry.id), ['new', 'middle']);
  });
});

// ─── IndexNow ────────────────────────────────────────────────────────

describe('the IndexNow log and settings', () => {
  const text = (body: string, status = 200) => () => new Response(body, { status, headers: { 'Content-Type': 'text/plain' } });

  async function indexNowStore() {
    const made = await fixture();
    await setIndexNowKey(made.storeId, KEY);
    return made;
  }

  const publish = (origin: string) => {
    routes.set(`${origin}/${KEY}.txt`, text(KEY));
    routes.set(`${origin}/sitemap.xml`, text(`<urlset><url><loc>${origin}/products/mug</loc><lastmod>2020-01-01</lastmod></url></urlset>`));
  };

  it('records both attempts when two submissions are logged at the same time', async () => {
    const { storeId, origin } = await indexNowStore();
    // No key file, so each attempt writes nothing but its own line in the log.
    routes.set(`${origin}/${KEY}.txt`, text('', 404));

    // The first has read the log and is about to write it; the second is logged in full meanwhile.
    const first = holdWrite(() => indexnow.submitToIndexNow(storeId, { mode: 'all' }));
    await first.waiting;
    const second = await indexnow.submitToIndexNow(storeId, { mode: 'all' });
    first.release();
    const firstRecord = await first.result;

    assert.deepEqual((await indexnow.listSubmissions(storeId)).map((entry) => entry.id).sort(), [firstRecord.id, second.id].sort());
  });

  it('keeps the baseline a submission saved while a change of settings was still being written', async () => {
    const { storeId, origin } = await indexNowStore();
    publish(origin);
    replies.push(text('', 200));

    // The switch has read the settings (none saved yet) and is about to write them.
    const switched = holdWrite(() => indexnow.setIndexNowAutoSubmit(storeId, true));
    await switched.waiting;
    await indexnow.submitToIndexNow(storeId, { mode: 'all' });
    assert.ok((await indexnow.readIndexNowSettings(storeId)).baselineAt, 'the submission saved its baseline');
    switched.release();
    await switched.result;

    const settings = await indexnow.readIndexNowSettings(storeId);
    assert.equal(settings.autoSubmit, true);
    assert.ok(settings.baselineAt, 'the change of settings did not write back the settings as they were before the submission');
  });

});

// ─── Competitors ─────────────────────────────────────────────────────

describe('the competitor list', () => {
  it('keeps both competitors, each with the date it was added, when two are added at the same time', async () => {
    const { store } = await fixture();

    await Promise.all([competitors.addCompetitor(store, 'rival-a.example'), competitors.addCompetitor(store, 'rival-b.example')]);

    const listed = await competitors.listCompetitors(store.id);
    assert.deepEqual(listed.map((entry) => entry.domain).sort(), ['rival-a.example', 'rival-b.example']);
    for (const entry of listed) assert.ok(entry.addedAt, `${entry.domain} has the date it was added`);
  });

  it('never goes over the limit when additions overlap', async () => {
    const { store } = await fixture();
    for (let index = 0; index < competitors.MAX_COMPETITORS - 1; index += 1) await competitors.addCompetitor(store, `seed${index}.example`);

    const results = await Promise.allSettled(['x', 'y', 'z'].map((name) => competitors.addCompetitor(store, `${name}.example`)));

    assert.deepEqual(outcome(results), { done: 1, refused: ['COMPETITOR_LIMIT', 'COMPETITOR_LIMIT'] });
    const listed = await competitors.listCompetitors(store.id);
    assert.equal(listed.length, competitors.MAX_COMPETITORS);
    assert.ok(listed.every((entry) => entry.addedAt), 'every competitor, the one that took the last place included, has its date');
  });

  it('keeps an addition and a removal that overlap', async () => {
    const { store } = await fixture();
    await competitors.addCompetitor(store, 'going.example');

    await Promise.all([competitors.removeCompetitor(store.id, 'going.example'), competitors.addCompetitor(store, 'coming.example')]);

    const listed = await competitors.listCompetitors(store.id);
    assert.deepEqual(listed.map((entry) => entry.domain), ['coming.example']);
    assert.ok(listed[0]!.addedAt);
  });

  it('keeps two replacements that overlap', async () => {
    const { store } = await fixture();
    await competitors.addCompetitor(store, 'a.example');
    await competitors.addCompetitor(store, 'b.example');

    await Promise.all([competitors.updateCompetitor(store, 'a.example', 'c.example'), competitors.updateCompetitor(store, 'b.example', 'd.example')]);

    const listed = await competitors.listCompetitors(store.id);
    assert.deepEqual(listed.map((entry) => entry.domain).sort(), ['c.example', 'd.example']);
    assert.ok(listed.every((entry) => entry.addedAt));
  });

  it('keeps a competitor that is added while another is being removed', async () => {
    const { store } = await fixture();
    await competitors.addCompetitor(store, 'first.example');

    // The removal has read the list and is about to write it back without `first`.
    const removal = holdWrite(() => competitors.removeCompetitor(store.id, 'first.example'));
    await removal.waiting;
    await competitors.addCompetitor(store, 'second.example');
    removal.release();
    await removal.result;

    assert.deepEqual((await competitors.listCompetitors(store.id)).map((entry) => entry.domain), ['second.example']);
  });

  it('lists nobody whose date was not saved: a failure between the two writes leaves the list as it was', async () => {
    const { store } = await fixture();

    await assert.rejects(failWrite(() => competitors.addCompetitor(store, 'rival.example'), 2), /the database refused this write/);

    // Listed without its date, it would count answers from before it was added as "not named".
    assert.deepEqual(await competitors.listCompetitors(store.id), []);
  });

  it('removes a competitor even when its date cannot be cleared away afterwards', async () => {
    const { store } = await fixture();
    await competitors.addCompetitor(store, 'going.example');

    const remaining = await failWrite(() => competitors.removeCompetitor(store.id, 'going.example'), 2);

    assert.deepEqual(remaining, []);
    assert.deepEqual(await competitors.listCompetitors(store.id), []);
  });
});
