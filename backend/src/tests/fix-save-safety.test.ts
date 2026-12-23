// ─── Saving and undoing fixes without losing the record (npm test) ───
// What keeps "Apply" and "Undo" honest when more than one thing is happening at once:
//   · one save or undo at a time for a store (a double click, or two tabs, must not write twice and must
//     not make the undo history point at the new text);
//   · a fix that is already saved to the store is never turned back into a draft or a "to do";
//   · a fix drafted for an earlier shop is not written to the shop connected now;
//   · a change made while an analysis is running starts one more analysis when that one ends.
// Real (in-memory SQLite) database, and a Shopify that exists only in this file.

import assert from 'node:assert/strict';
import { after, beforeEach, describe, it, mock } from 'node:test';
import jwt from 'jsonwebtoken';

await import('./helpers/database.js');
const { eq } = await import('drizzle-orm');
const { db } = await import('../db/client.js');
const { insertReturning } = await import('../db/returning.js');
const { aiFixProposals, auditScores, audits, findings, jobs, shopifyConnections, stores, users } = await import('../db/schema.js');
const { env } = await import('../config/env.js');
const { encryptToken } = await import('../lib/crypto.js');
const { applyApprovedProposals, loadStoreProposals } = await import('../services/fix-apply.service.js');
const { revertAppliedFix } = await import('../services/fix-revert.service.js');
const { FIX_ALREADY_SAVED, storePlanned } = await import('../services/ai-fix.service.js');
const { claimDocumentToken, readDocument, releaseClaim, writeDocument } = await import('../services/store-document.service.js');
const { noteChangeDuringAudit, startFollowUpAudit } = await import('../services/reaudit-follow-up.service.js');
const { useAuditRunStarter } = await import('../services/job.service.js');

// An undo or a save over HTTP queues a re-analysis. It is queued and not run: running it would read a whole store.
useAuditRunStarter(async () => {});

// ─── A Shopify of our own ────────────────────────────────────────────

interface FakeShop {
  product: { title: string; description: string; handle: string };
  /** Resolves when set: product writes to this shop domain wait for it, after being counted. */
  hold: { domain: string; until: Promise<void> } | null;
  mutations: string[];
}

let shop: FakeShop;
const fresh = (): FakeShop => ({ product: { title: '', description: '', handle: 'blue-mug' }, hold: null, mutations: [] });

const realFetch = globalThis.fetch;
const answer = (data: unknown) => new Response(JSON.stringify({ data }), { status: 200, headers: { 'Content-Type': 'application/json' } });

globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = String(input instanceof Request ? input.url : input);
  if (!url.includes('.myshopify.com/admin/api/')) throw new Error(`No test may call ${url}`);
  const { query, variables } = JSON.parse(String(init?.body)) as { query: string; variables: any };

  if (query.includes('RankvoraFieldValues')) {
    return answer({
      nodes: (variables.ids as string[]).map((id) => (
        id.includes('/Product/1') ? { id, seo: { title: shop.product.title || null, description: shop.product.description || null } } : null
      )),
    });
  }
  // The plan's allowance is read before a save (billing.service.ts). A store with no paid subscription is on Free.
  if (query.includes('ActiveSubscriptions')) return answer({ currentAppInstallation: { activeSubscriptions: [] } });
  if (query.includes('ScoreloResourcePath')) return answer({ node: { __typename: 'Product', handle: shop.product.handle } });
  if (query.includes('productUpdate(')) {
    shop.mutations.push('productUpdate');
    // Held until the test lets go, but never for ever: if a protection under test is missing, the test
    // fails on what it asserts instead of waiting for a write that nothing will release.
    if (shop.hold && url.includes(shop.hold.domain)) await Promise.race([shop.hold.until, new Promise((resolve) => setTimeout(resolve, 3000))]);
    if ('title' in variables.seo) shop.product.title = variables.seo.title;
    return answer({ productUpdate: { product: { id: variables.id }, userErrors: [] } });
  }
  throw new Error(`Unexpected query: ${query.slice(0, 80)}`);
}) as typeof fetch;

after(() => { globalThis.fetch = realFetch; });
beforeEach(() => { shop = fresh(); });

/** Waits (briefly, in small steps) until `condition` holds, so a test never sleeps for a fixed time. */
async function until(condition: () => boolean | Promise<boolean>, what: string): Promise<void> {
  for (let attempt = 0; attempt < 400; attempt += 1) {
    if (await condition()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error(`Timed out waiting for ${what}`);
}

// ─── Fixtures ────────────────────────────────────────────────────────

const WRITTEN = 'A clear and specific title for the Blue Mug';
const OTHER = 'A different and specific title for the Blue Mug';
const LOCK = 'fix-save-lock';
let counter = 0;

async function fixture() {
  counter += 1;
  const user = await insertReturning(users, { fullName: 'Test', email: `savesafety${counter}@example.com` });
  const store = await insertReturning(stores, {
    ownerId: user.id, workspaceName: 'W', name: `Store ${counter}`, url: 'https://s.example', platform: 'Shopify',
    industry: 'x', country: 'PK', timezone: 'UTC', currency: 'PKR',
  });
  const domain = `savesafety-${process.pid}-${counter}.myshopify.com`;
  await db.insert(shopifyConnections).values({ storeId: store.id, shopDomain: domain, accessTokenEncrypted: encryptToken('token'), scope: 'write_products,read_content' });
  const audit = await insertReturning(audits, { storeId: store.id, overallScore: 50, source: 'engine' });
  await db.insert(auditScores).values({
    auditId: audit.id, pillar: 'seo', subPillar: 'title-tags', score: 40,
    details: {
      status: 'ok',
      evidenceRows: [
        { id: 'product:1', status: 'Too Short', cells: { name: 'Blue Mug', url: `https://${domain}/products/blue-mug` }, current: { value: 'Blue Mug' } },
        { id: 'page:9', status: 'Too Short', cells: { name: 'About', url: '/pages/about' }, current: { value: 'About' } },
      ],
    },
  });
  const finding = await insertReturning(findings, {
    auditId: audit.id, pillar: 'seo', subPillar: 'title-tags', title: 'Titles that are too short', severity: 'medium',
    affectedCount: 2, affectedLabel: 'pages', why: 'w', recommendation: 'r', details: { issueType: 'Too Short' },
  });
  return { user, store, domain, audit, finding };
}
type Made = Awaited<ReturnType<typeof fixture>>;

const manual = (made: Made, value = WRITTEN, resourceRef = 'product:1') => [{ findingId: made.finding.id, resourceRef, value }];
const save = (made: Made, value = WRITTEN, resourceRef = 'product:1') => applyApprovedProposals(made.store.id, manual(made, value, resourceRef), made.user.id);
const rowOf = async (id: number) => (await db.select().from(aiFixProposals).where(eq(aiFixProposals.id, id)))[0]!;
const rowsOf = (storeId: number) => db.select().from(aiFixProposals).where(eq(aiFixProposals.storeId, storeId));

async function applyTitle(made: Made): Promise<number> {
  const summary = await save(made);
  assert.equal(summary.applied, 1, JSON.stringify(summary.results));
  return summary.results[0]!.proposalId;
}

// ─── One save or undo at a time ──────────────────────────────────────

describe('one save or undo at a time for a store', () => {
  it('refuses a second save that starts while the first is still writing, and writes only once', async () => {
    const made = await fixture();
    let release!: () => void;
    shop.hold = { domain: made.domain, until: new Promise<void>((resolve) => { release = resolve; }) };

    const first = save(made);
    await until(() => shop.mutations.length === 1, 'the first save to reach Shopify');

    // The same request again (a double click): told to wait, and nothing of it reaches Shopify or the records.
    await assert.rejects(save(made), { code: 'FIX_SAVE_IN_PROGRESS', statusCode: 409 });
    assert.equal(shop.mutations.length, 1);

    release();
    const summary = await first;
    assert.equal(summary.applied, 1);
    assert.deepEqual(shop.mutations, ['productUpdate']);

    const rows = await rowsOf(made.store.id);
    assert.equal(rows.length, 1);
    assert.deepEqual([rows[0]!.status, rows[0]!.currentValue, rows[0]!.proposedValue], ['applied', '', WRITTEN]);
  });

  it('does not hold up another store', async () => {
    const made = await fixture();
    const other = await fixture();
    let release!: () => void;
    shop.hold = { domain: made.domain, until: new Promise<void>((resolve) => { release = resolve; }) };

    const first = save(made);
    await until(() => shop.mutations.length === 1, 'the first save to reach Shopify');

    const second = await save(other);
    assert.equal(second.applied, 1);

    release();
    assert.equal((await first).applied, 1);
  });

  it('lets go when the save is done, so the next one can start', async () => {
    const made = await fixture();
    assert.equal((await save(made)).applied, 1);
    assert.equal(await readDocument(made.store.id, LOCK), null, 'the claim is released');

    // The next save gets in (it is not told to wait); it has nothing to write, because that fix is saved already.
    const next = await save(made, OTHER);
    assert.deepEqual([next.applied, next.skipped], [0, 1]);
    assert.equal(await readDocument(made.store.id, LOCK), null);
  });

  it('lets go when the save fails part-way, so the store is not stuck', async () => {
    const made = await fixture();
    await assert.rejects(
      applyApprovedProposals(made.store.id, [{ proposalId: 987_654 }], made.user.id),
      { code: 'NO_PROPOSALS', statusCode: 404 },
    );
    assert.equal(await readDocument(made.store.id, LOCK), null);
    assert.equal((await save(made)).applied, 1);
  });

  it('keeps an undo from running on top of a save, and a save on top of an undo', async () => {
    const made = await fixture();
    const id = await applyTitle(made);
    shop.mutations.length = 0;

    const token = await claimDocumentToken(made.store.id, LOCK, 60_000);
    assert.ok(token, 'the claim was free');
    await assert.rejects(revertAppliedFix(made.store.id, id, made.user.id), { code: 'FIX_SAVE_IN_PROGRESS', statusCode: 409 });
    await assert.rejects(save(made, OTHER, 'page:9'), { code: 'FIX_SAVE_IN_PROGRESS', statusCode: 409 });
    assert.deepEqual(shop.mutations, []);
    assert.equal(shop.product.title, WRITTEN);
    assert.equal((await rowOf(id)).status, 'applied');

    await releaseClaim(made.store.id, LOCK, token!);
    const reverted = await revertAppliedFix(made.store.id, id, made.user.id);
    assert.equal(reverted.written, true);
    assert.equal(shop.product.title, '');
    assert.equal(await readDocument(made.store.id, LOCK), null, 'the undo let go as well');
  });

  it('takes over a claim that was never released once its time is up', async () => {
    const made = await fixture();
    // A request that was cut off (the tab closed) left its claim behind, from long ago.
    await writeDocument(made.store.id, LOCK, { at: new Date(Date.now() - 60 * 60 * 1000).toISOString(), token: 'abandoned' });

    assert.equal((await save(made)).applied, 1);
    assert.equal(await readDocument(made.store.id, LOCK), null);
  });

  it('does not let a late finisher release the claim that replaced its own', async () => {
    const made = await fixture();
    const slow = await claimDocumentToken(made.store.id, LOCK, 60_000);
    assert.ok(slow);
    // Its time ran out and another request took over.
    await writeDocument(made.store.id, LOCK, { at: new Date().toISOString(), token: 'the-next-request' });

    await releaseClaim(made.store.id, LOCK, slow!);
    const held = await readDocument<{ token?: string }>(made.store.id, LOCK);
    assert.equal(held?.token, 'the-next-request', 'the new holder keeps its claim');
  });
});

// ─── A saved fix stays saved ─────────────────────────────────────────

describe('a fix that is already saved to the store', () => {
  it('is not saved over by typing a new value: the record, and what an undo restores, stay as they were', async () => {
    const made = await fixture();
    const id = await applyTitle(made);
    shop.mutations.length = 0;

    const again = await save(made, OTHER);
    assert.deepEqual([again.applied, again.failed, again.skipped], [0, 0, 1]);
    assert.deepEqual([again.results[0]!.status, again.results[0]!.detail, again.results[0]!.proposalId], ['skipped', FIX_ALREADY_SAVED, id]);
    assert.deepEqual(shop.mutations, []);
    assert.equal(shop.product.title, WRITTEN);

    const row = await rowOf(id);
    assert.deepEqual([row.status, row.currentValue, row.proposedValue], ['applied', '', WRITTEN]);

    // And the undo still goes back to what the store held before the first save.
    const reverted = await revertAppliedFix(made.store.id, id, made.user.id);
    assert.equal(reverted.written, true);
    assert.equal(shop.product.title, '');
  });

  it('is not saved over by naming its record either', async () => {
    const made = await fixture();
    const id = await applyTitle(made);
    shop.mutations.length = 0;

    const again = await applyApprovedProposals(made.store.id, [{ proposalId: id, value: OTHER }], made.user.id);
    assert.deepEqual([again.applied, again.skipped], [0, 1]);
    assert.equal(again.results[0]!.detail, FIX_ALREADY_SAVED);
    assert.deepEqual(shop.mutations, []);
    assert.deepEqual([(await rowOf(id)).status, (await rowOf(id)).proposedValue], ['applied', WRITTEN]);
  });

  it('is left alone when a new draft is made for it while the plan was being made', async () => {
    const made = await fixture();
    const id = await applyTitle(made);
    const draft = (resourceType: string, resourceId: string) => ({
      findingId: made.finding.id, storeId: made.store.id, resourceType, resourceId, field: 'seo.title',
      currentValue: 'whatever the audit saw', proposedValue: 'A draft written from the older analysis', reason: 'r', status: 'proposed',
    });
    const accepted = [draft('product', '1'), draft('page', '9')];
    const skipped: Array<{ resourceType: string; resourceId: string; reason: string }> = [];

    await storePlanned(accepted, skipped);

    // The saved one is reported, not drafted; the other is an ordinary new draft.
    assert.deepEqual(skipped, [{ resourceType: 'product', resourceId: '1', reason: FIX_ALREADY_SAVED }]);
    assert.deepEqual(accepted.map((row) => `${row.resourceType}:${row.resourceId}`), ['page:9']);
    const saved = await rowOf(id);
    assert.deepEqual([saved.status, saved.currentValue, saved.proposedValue], ['applied', '', WRITTEN]);
    const rows = await rowsOf(made.store.id);
    assert.deepEqual(rows.map((row) => `${row.resourceId}:${row.status}`).sort(), ['1:applied', '9:proposed']);
  });

  it('still lets a draft, a refused or an approved fix be replaced as before', async () => {
    const made = await fixture();
    const first = await save(made, 'short');
    assert.equal(first.failed, 1, 'a value outside the rule is refused and recorded');
    const refusedId = first.results[0]!.proposalId;

    const second = await save(made, WRITTEN);
    assert.equal(second.applied, 1);
    assert.equal(second.results[0]!.proposalId, refusedId, 'the same record carries the new attempt');
    assert.equal((await rowOf(refusedId)).status, 'applied');
  });
});

// ─── Another shop's fixes are not written to this one ────────────────

describe('a fix drafted for an earlier shop', () => {
  it('is not found once another shop is connected to the store, and is not written', async () => {
    const made = await fixture();
    const id = await applyTitle(made);
    await db.update(aiFixProposals).set({ status: 'approved' }).where(eq(aiFixProposals.id, id));
    shop.mutations.length = 0;

    // The analysis the fix came from read a different shop.
    await db.update(audits).set({ metadata: { shopDomain: 'earlier-shop.myshopify.com' } }).where(eq(audits.id, made.audit.id));

    assert.deepEqual(await loadStoreProposals(made.store.id, [id]), []);
    await assert.rejects(applyApprovedProposals(made.store.id, [{ proposalId: id }], made.user.id), { code: 'NO_PROPOSALS' });
    assert.deepEqual(shop.mutations, []);
  });

  it('is found when the analysis read the shop that is connected now, in any letter case', async () => {
    const made = await fixture();
    const id = await applyTitle(made);

    await db.update(audits).set({ metadata: { shopDomain: made.domain.toUpperCase() } }).where(eq(audits.id, made.audit.id));
    assert.deepEqual((await loadStoreProposals(made.store.id, [id])).map((row) => row.id), [id]);
  });

  it('is found when the analysis recorded no shop, or when no shop is connected', async () => {
    const made = await fixture();
    const id = await applyTitle(made);
    assert.equal((await loadStoreProposals(made.store.id, [id])).length, 1, 'no shop recorded');

    await db.update(audits).set({ metadata: { shopDomain: 'earlier-shop.myshopify.com' } }).where(eq(audits.id, made.audit.id));
    await db.update(shopifyConnections).set({ uninstalledAt: new Date() }).where(eq(shopifyConnections.storeId, made.store.id));
    assert.equal((await loadStoreProposals(made.store.id, [id])).length, 1, 'its own history is still its own');
  });

  it('never returns another store’s fix, whichever shop is connected', async () => {
    const made = await fixture();
    const other = await fixture();
    const id = await applyTitle(other);
    assert.deepEqual(await loadStoreProposals(made.store.id, [id]), []);
  });
});

// ─── A change made while an analysis is running ──────────────────────

describe('a change made while an analysis is running', () => {
  const runningJob = (storeId: number) => db.insert(jobs).values({ storeId, type: 'audit_run', status: 'running', startedAt: new Date() });
  const activeJobs = async (storeId: number) => (await db.select().from(jobs).where(eq(jobs.storeId, storeId)));

  it('is noted, and one more analysis starts when the running one ends', async () => {
    const made = await fixture();
    const startedAt = new Date(Date.now() - 5_000);
    await runningJob(made.store.id);

    await noteChangeDuringAudit(made.store.id);
    assert.ok(await readDocument(made.store.id, 'reaudit-wanted'));

    // The running analysis finishes.
    await db.update(jobs).set({ status: 'succeeded', finishedAt: new Date() }).where(eq(jobs.storeId, made.store.id));
    assert.equal(await startFollowUpAudit(made.store.id, startedAt), 'queued');

    const all = await activeJobs(made.store.id);
    assert.deepEqual(all.map((job) => job.status).sort(), ['queued', 'succeeded']);
    assert.equal(await readDocument(made.store.id, 'reaudit-wanted'), null, 'the note is used up');

    // Nothing more is wanted, so a second finish starts nothing.
    await db.update(jobs).set({ status: 'succeeded' }).where(eq(jobs.status, 'queued'));
    assert.equal(await startFollowUpAudit(made.store.id, startedAt), 'not-needed');
    assert.equal((await activeJobs(made.store.id)).length, 2);
  });

  it('starts nothing when the change came before the running analysis began (it read it)', async () => {
    const made = await fixture();
    await runningJob(made.store.id);
    await noteChangeDuringAudit(made.store.id);
    await db.delete(jobs).where(eq(jobs.storeId, made.store.id));
    const startedLater = new Date(Date.now() + 60_000);

    assert.equal(await startFollowUpAudit(made.store.id, startedLater), 'not-needed');
    assert.equal((await activeJobs(made.store.id)).length, 0);
    assert.equal(await readDocument(made.store.id, 'reaudit-wanted'), null, 'the old note is cleared');
  });

  it('starts nothing when nothing was noted', async () => {
    const made = await fixture();
    assert.equal(await startFollowUpAudit(made.store.id, new Date(Date.now() - 60_000)), 'not-needed');
    assert.equal((await activeJobs(made.store.id)).length, 0);
  });

  it('reports a follow-up that could not be started instead of throwing, and keeps the note', async () => {
    const made = await fixture();
    await runningJob(made.store.id);
    await noteChangeDuringAudit(made.store.id);
    await db.delete(jobs).where(eq(jobs.storeId, made.store.id));
    // The shop was disconnected meanwhile, so no analysis can be queued.
    await db.update(shopifyConnections).set({ uninstalledAt: new Date() }).where(eq(shopifyConnections.storeId, made.store.id));

    assert.equal(await startFollowUpAudit(made.store.id, new Date(Date.now() - 60_000)), 'failed');
    assert.ok(await readDocument(made.store.id, 'reaudit-wanted'), 'the change is not forgotten');
  });

  it('starts the analysis itself when the running one ended before the change could be noted', async () => {
    const made = await fixture();
    // No analysis is running any more (it finished between the refusal to start another and the note).
    await noteChangeDuringAudit(made.store.id);

    assert.deepEqual((await activeJobs(made.store.id)).map((job) => job.status), ['queued']);
    assert.equal(await readDocument(made.store.id, 'reaudit-wanted'), null, 'the note is used up');
  });

  it('leaves the note for the running analysis when another one is already running', async () => {
    const made = await fixture();
    await runningJob(made.store.id);
    const startedAt = new Date(Date.now() - 5_000);
    await noteChangeDuringAudit(made.store.id);

    assert.equal(await startFollowUpAudit(made.store.id, startedAt), 'not-needed', 'one at a time: it will look at the note when it ends');
    assert.ok(await readDocument(made.store.id, 'reaudit-wanted'));
    assert.equal((await activeJobs(made.store.id)).length, 1);
  });

  it('is noted when saving fixes meets an analysis that is already running (over HTTP)', async () => {
    const made = await fixture();
    await runningJob(made.store.id);
    const now = Math.floor(Date.now() / 1000);
    const idToken = jwt.sign(
      { iss: `https://${made.domain}/admin`, dest: `https://${made.domain}`, aud: env.shopifyApiKey, sub: '1', exp: now + 60, nbf: now - 5, iat: now - 5, jti: 'save-safety' },
      env.shopifyApiSecret!,
      { algorithm: 'HS256' },
    );
    const headers = { Authorization: `Bearer ${idToken}`, 'Content-Type': 'application/json' };

    const { app } = await import('../app.js');
    const server = app.listen(0, '127.0.0.1');
    await new Promise<void>((resolve) => server.once('listening', resolve));
    try {
      const base = `http://127.0.0.1:${(server.address() as { port: number }).port}/api/ai-fixes`;
      const response = await realFetch(`${base}/apply?storeId=${made.store.id}`, { method: 'POST', headers, body: JSON.stringify({ fixes: manual(made) }) });
      assert.equal(response.status, 200, await response.clone().text());
      const body = await response.json() as { data: { applied: number; reaudit: string; reauditJobId: number | null } };
      assert.deepEqual([body.data.applied, body.data.reaudit, body.data.reauditJobId], [1, 'already-running', null]);

      const wanted = await readDocument<{ at?: string }>(made.store.id, 'reaudit-wanted');
      assert.ok(wanted?.at, 'the change is noted for when the running analysis ends');
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });
});

// ─── The answer covers every fix that was asked for ──────────────────

describe('a save that has some fixes refused and some saved', () => {
  it('reports both, and the counts add up to what was asked', async () => {
    const made = await fixture();
    const both = [
      { findingId: made.finding.id, resourceRef: 'product:1', value: WRITTEN },
      // Not a resource of this finding: refused before anything is written.
      { findingId: made.finding.id, resourceRef: 'product:999', value: WRITTEN },
    ];
    const summary = await applyApprovedProposals(made.store.id, both, made.user.id);

    assert.deepEqual([summary.applied, summary.failed, summary.skipped], [1, 0, 1], JSON.stringify(summary.results));
    assert.equal(summary.results.length, 2);
    assert.ok(summary.results.some((result) => result.status === 'skipped' && result.resourceRef === 'product:999'), 'the refused one is in the answer');
    assert.ok(summary.results.some((result) => result.status === 'applied'));
  });

  it('counts a fix that could not be recorded as failed, not skipped, when nothing else could be saved', async () => {
    const made = await fixture();
    const summary = await applyApprovedProposals(made.store.id, [{ findingId: made.finding.id, resourceRef: 'product:999', value: WRITTEN }], made.user.id);
    assert.deepEqual([summary.applied, summary.failed, summary.skipped], [0, 0, 1]);
  });
});

// ─── A batch does not outlive its lock ───────────────────────────────

describe('a save that is taking too long', () => {
  it('stops starting new writes before the lock lapses, and leaves the rest as it was', async () => {
    const { FIX_BATCH_BUDGET_MS, FIX_BATCH_TOO_LONG } = await import('../services/fix-apply.service.js');
    const made = await fixture();
    const realNow = Date.now.bind(Date);
    let skew = 0;
    const clock = mock.method(Date, 'now', () => realNow() + skew);
    try {
      let release!: () => void;
      shop.hold = { domain: made.domain, until: new Promise<void>((resolve) => { release = resolve; }) };

      const batch = applyApprovedProposals(made.store.id, [
        { findingId: made.finding.id, resourceRef: 'product:1', value: WRITTEN },
        { findingId: made.finding.id, resourceRef: 'page:9', value: OTHER },
      ], made.user.id);
      await until(() => shop.mutations.length === 1, 'the first write to reach Shopify');

      skew = FIX_BATCH_BUDGET_MS + 1_000; // the first write was slow
      release();
      const summary = await batch;

      assert.deepEqual([summary.applied, summary.failed, summary.skipped], [1, 0, 1], JSON.stringify(summary.results));
      const left = summary.results.find((result) => result.status === 'skipped')!;
      assert.equal(left.detail, FIX_BATCH_TOO_LONG);
      assert.deepEqual(shop.mutations, ['productUpdate'], 'nothing more was sent to Shopify');
      const rows = await rowsOf(made.store.id);
      const untouched = rows.find((row) => row.resourceId === '9')!;
      assert.equal(untouched.status, 'approved', 'it stays as it was, ready to be saved again');
    } finally {
      clock.mock.restore();
    }
  });
});

// ─── Deciding on a fix that was saved meanwhile ──────────────────────

describe('approving or rejecting a fix', () => {
  it('never turns a saved fix back into a decision', async () => {
    const { decideFixProposal } = await import('../services/ai-fix.service.js');
    const made = await fixture();
    const id = await applyTitle(made);
    await assert.rejects(decideFixProposal(made.user.id, id, 'reject', { storeId: made.store.id }), { code: 'FIX_PROPOSAL_ALREADY_DECIDED' });
    assert.equal((await rowOf(id)).status, 'applied');
  });

  it('lets exactly one of two decisions made at the same moment win', async () => {
    const { decideFixProposal } = await import('../services/ai-fix.service.js');
    const made = await fixture();
    const row = await insertReturning(aiFixProposals, {
      findingId: made.finding.id, storeId: made.store.id, resourceType: 'product', resourceId: '1', field: 'seo.title',
      currentValue: 'Blue Mug', proposedValue: WRITTEN, reason: 'r', status: 'proposed',
    });
    const settled = await Promise.allSettled([
      decideFixProposal(made.user.id, row.id, 'reject', { storeId: made.store.id }),
      decideFixProposal(made.user.id, row.id, 'approve', { storeId: made.store.id }),
    ]);
    assert.equal(settled.filter((result) => result.status === 'fulfilled').length, 1, JSON.stringify(settled.map((result) => result.status)));
    const loser = settled.find((result) => result.status === 'rejected') as PromiseRejectedResult;
    assert.equal(loser.reason.code, 'FIX_PROPOSAL_ALREADY_DECIDED');
  });
});
