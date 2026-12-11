// ─── Fix history and undo (npm test) ─────────────────────────────────
// Applying, listing and undoing fixes against a real (in-memory SQLite) database and a Shopify that
// exists only in this file: every request to it is answered from the object below, so nothing leaves
// the machine, and what a write did to the "store" can be read back.

import assert from 'node:assert/strict';
import { after, beforeEach, describe, it } from 'node:test';
import jwt from 'jsonwebtoken';

await import('./helpers/database.js');
const { eq } = await import('drizzle-orm');
const { db } = await import('../db/client.js');
const { insertReturning } = await import('../db/returning.js');
const { aiFixProposals, auditScores, audits, findings, onboardingState, shopifyConnections, stores, users } = await import('../db/schema.js');
const { env } = await import('../config/env.js');
const { encryptToken } = await import('../lib/crypto.js');
const { applyApprovedProposals } = await import('../services/fix-apply.service.js');
const { revertAppliedFix } = await import('../services/fix-revert.service.js');
const { listFixHistory } = await import('../services/fix-history.service.js');
const { writeOnboardingPreferences } = await import('../services/onboarding-preferences.service.js');
const { useAuditRunStarter } = await import('../services/job.service.js');

// An undo over HTTP queues a re-analysis. It is queued and not run: running it would read a whole store.
useAuditRunStarter(async () => {});

// ─── A Shopify of our own ────────────────────────────────────────────

interface FakeShop {
  product: { title: string; description: string; handle: string };
  /** The page's `global` metafields: absent means the metafield does not exist. */
  page: Record<string, string>;
  /** Set to make metafieldsDelete answer success without deleting. */
  ignoreDeletes: boolean;
  /** Set to make the next product write be refused. */
  refuseWith: string | null;
  mutations: string[];
}

let shop: FakeShop;
const fresh = (): FakeShop => ({ product: { title: '', description: '', handle: 'blue-mug' }, page: {}, ignoreDeletes: false, refuseWith: null, mutations: [] });

const realFetch = globalThis.fetch;
const answer = (data: unknown) => new Response(JSON.stringify({ data }), { status: 200, headers: { 'Content-Type': 'application/json' } });

globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = String(input instanceof Request ? input.url : input);
  if (!url.includes('.myshopify.com/admin/api/')) throw new Error(`No test may call ${url}`);
  const { query, variables } = JSON.parse(String(init?.body)) as { query: string; variables: any };

  if (query.includes('RankvoraFieldValues')) {
    return answer({
      nodes: (variables.ids as string[]).map((id) => {
        if (id.includes('/Product/1')) return { id, seo: { title: shop.product.title || null, description: shop.product.description || null } };
        if (id.includes('/Page/9')) {
          const field = (key: string) => (key in shop.page ? { value: shop.page[key] } : null);
          return { id, titleTag: field('title_tag'), descriptionTag: field('description_tag') };
        }
        return null;
      }),
    });
  }
  if (query.includes('ScoreloResourcePath')) {
    return answer({ node: { __typename: 'Product', handle: shop.product.handle } });
  }
  if (query.includes('productUpdate(')) {
    shop.mutations.push('productUpdate');
    if (shop.refuseWith) return answer({ productUpdate: { userErrors: [{ message: shop.refuseWith }] } });
    if ('title' in variables.seo) shop.product.title = variables.seo.title;
    if ('description' in variables.seo) shop.product.description = variables.seo.description;
    return answer({ productUpdate: { product: { id: variables.id }, userErrors: [] } });
  }
  if (query.includes('pageUpdate(')) {
    shop.mutations.push('pageUpdate');
    for (const metafield of variables.metafields) shop.page[metafield.key] = metafield.value;
    return answer({ pageUpdate: { page: { id: variables.id }, userErrors: [] } });
  }
  if (query.includes('metafieldsDelete(')) {
    shop.mutations.push('metafieldsDelete');
    if (!shop.ignoreDeletes) for (const metafield of variables.metafields) delete shop.page[metafield.key];
    return answer({ metafieldsDelete: { deletedMetafields: [], userErrors: [] } });
  }
  throw new Error(`Unexpected query: ${query.slice(0, 80)}`);
}) as typeof fetch;

after(() => { globalThis.fetch = realFetch; });
beforeEach(() => { shop = fresh(); });

// ─── Fixtures ────────────────────────────────────────────────────────

const WRITTEN = 'A clear and specific title for the Blue Mug';
let counter = 0;

async function fixture(options: { scope?: string } = {}) {
  counter += 1;
  const user = await insertReturning(users, { fullName: 'Test', email: `history${counter}@example.com` });
  const store = await insertReturning(stores, {
    ownerId: user.id, workspaceName: 'W', name: `Store ${counter}`, url: 'https://s.example', platform: 'Shopify',
    industry: 'x', country: 'PK', timezone: 'UTC', currency: 'PKR',
  });
  const domain = `history-${process.pid}-${counter}.myshopify.com`;
  await db.insert(shopifyConnections).values({ storeId: store.id, shopDomain: domain, accessTokenEncrypted: encryptToken('token'), scope: options.scope ?? 'write_products,read_content' });
  const audit = await insertReturning(audits, { storeId: store.id, overallScore: 50, source: 'engine' });
  await db.insert(auditScores).values({
    auditId: audit.id, pillar: 'seo', subPillar: 'title-tags', score: 40,
    details: {
      status: 'ok',
      evidenceRows: [
        // The audit judged the rendered title: the product's name, because no SEO title is set.
        { id: 'product:1', status: 'Too Short', cells: { name: 'Blue Mug', url: `https://${domain}/products/blue-mug` }, current: { value: 'Blue Mug' } },
        { id: 'page:9', status: 'Too Short', cells: { name: 'About', url: '/pages/about' }, current: { value: 'About' } },
      ],
    },
  });
  const finding = await insertReturning(findings, {
    auditId: audit.id, pillar: 'seo', subPillar: 'title-tags', title: 'Titles that are too short', severity: 'medium',
    affectedCount: 2, affectedLabel: 'pages', why: 'w', recommendation: 'r', details: { issueType: 'Too Short' },
  });
  return { user, store, domain, finding };
}

async function applyTitle(made: Awaited<ReturnType<typeof fixture>>, resourceRef = 'product:1') {
  const summary = await applyApprovedProposals(made.store.id, [{ findingId: made.finding.id, resourceRef, value: WRITTEN }], made.user.id);
  assert.equal(summary.applied, 1, JSON.stringify(summary.results));
  return summary.results[0]!.proposalId;
}

const rowOf = async (id: number) => (await db.select().from(aiFixProposals).where(eq(aiFixProposals.id, id)))[0]!;
const history = (storeId: number, status?: 'applied' | 'failed' | 'reverted') => listFixHistory(storeId, { page: 1, limit: 20, status });

describe('what applying records', () => {
  it('keeps the value the field really held, not the one the analysis judged', async () => {
    const made = await fixture();
    const id = await applyTitle(made);

    assert.equal(shop.product.title, WRITTEN);
    const row = await rowOf(id);
    assert.equal(row.status, 'applied');
    assert.equal(row.currentValue, '', 'no SEO title was set, whatever the page rendered');
    assert.equal(row.proposedValue, WRITTEN);

    const { items } = await history(made.store.id);
    assert.deepEqual(
      [items[0]!.status, items[0]!.before, items[0]!.after, items[0]!.beforeSource, items[0]!.resourceName, items[0]!.resourcePath, items[0]!.canRevert],
      ['applied', '', WRITTEN, 'store', 'Blue Mug', '/products/blue-mug', true],
    );
  });

  it('lists a refused write with Shopify’s reason, and leaves drafts out', async () => {
    const made = await fixture();
    shop.refuseWith = 'Title is reserved';
    const summary = await applyApprovedProposals(made.store.id, [{ findingId: made.finding.id, resourceRef: 'product:1', value: WRITTEN }], made.user.id);
    assert.equal(summary.failed, 1);
    await db.insert(aiFixProposals).values({
      findingId: made.finding.id, storeId: made.store.id, resourceType: 'page', resourceId: '9', field: 'seo.title',
      currentValue: 'About', proposedValue: 'A draft nobody has pressed Apply on yet', reason: 'r',
    });

    const { items, pagination } = await history(made.store.id);
    assert.equal(pagination.total, 1);
    assert.equal(items[0]!.status, 'failed');
    assert.equal(items[0]!.detail, 'Title is reserved');
    assert.equal(items[0]!.canRevert, false);
    assert.equal((await history(made.store.id, 'applied')).pagination.total, 0);
  });

  it('pages through the history, newest first, and never shows another store’s', async () => {
    const made = await fixture();
    const other = await fixture();
    const first = await applyTitle(made);
    const second = await applyTitle(made, 'page:9');
    await applyTitle(other);
    await db.update(aiFixProposals).set({ decidedAt: new Date(Date.now() - 60_000) }).where(eq(aiFixProposals.id, first));

    const page1 = await listFixHistory(made.store.id, { page: 1, limit: 1 });
    const page2 = await listFixHistory(made.store.id, { page: 2, limit: 1 });
    assert.deepEqual([page1.pagination.total, page1.pagination.totalPages], [2, 2]);
    assert.deepEqual([page1.items[0]!.id, page2.items[0]!.id], [second, first]);
  });
});

describe('undo', () => {
  it('writes the previous value back, records it, and does so only once', async () => {
    const made = await fixture();
    const id = await applyTitle(made);

    const result = await revertAppliedFix(made.store.id, id, made.user.id);
    assert.equal(result.written, true);
    assert.equal(shop.product.title, '');

    const row = await rowOf(id);
    assert.equal(row.status, 'rejected');
    assert.match(row.statusDetail!, /^Reverted/);
    const { items } = await history(made.store.id, 'reverted');
    assert.deepEqual([items[0]!.status, items[0]!.after, items[0]!.canRevert], ['reverted', WRITTEN, false]);
    assert.equal((await history(made.store.id, 'applied')).pagination.total, 0);

    await assert.rejects(revertAppliedFix(made.store.id, id, made.user.id), { code: 'FIX_NOT_APPLIED' });
  });

  it('leaves a value that was changed since alone', async () => {
    const made = await fixture();
    const id = await applyTitle(made);
    shop.product.title = 'Rewritten in the Shopify admin';
    shop.mutations.length = 0;

    await assert.rejects(revertAppliedFix(made.store.id, id, made.user.id), { code: 'FIX_CHANGED_SINCE', statusCode: 409 });
    assert.deepEqual(shop.mutations, []);
    assert.equal(shop.product.title, 'Rewritten in the Shopify admin');
    assert.equal((await rowOf(id)).status, 'applied');
  });

  it('only records the undo when the store already holds the previous value', async () => {
    const made = await fixture();
    const id = await applyTitle(made);
    shop.product.title = '';
    shop.mutations.length = 0;

    assert.equal((await revertAppliedFix(made.store.id, id, made.user.id)).written, false);
    assert.deepEqual(shop.mutations, []);
    assert.equal((await rowOf(id)).status, 'rejected');
  });

  it('deletes a page metafield that did not exist before, and confirms it went', async () => {
    const made = await fixture();
    const id = await applyTitle(made, 'page:9');
    assert.equal(shop.page.title_tag, WRITTEN);

    shop.ignoreDeletes = true;
    await assert.rejects(revertAppliedFix(made.store.id, id, made.user.id), { code: 'REVERT_NOT_CONFIRMED' });
    assert.equal((await rowOf(id)).status, 'applied', 'nothing is reported as undone that was not');

    shop.ignoreDeletes = false;
    await revertAppliedFix(made.store.id, id, made.user.id);
    assert.equal('title_tag' in shop.page, false);
  });

  it('passes the same gates as applying', async () => {
    const made = await fixture();
    const id = await applyTitle(made);
    shop.mutations.length = 0;

    await writeOnboardingPreferences(made.store.id, { protectedPaths: ['/products/blue-mug'] });
    await assert.rejects(revertAppliedFix(made.store.id, id, made.user.id), { code: 'PAGE_PROTECTED' });
    await writeOnboardingPreferences(made.store.id, { protectedPaths: [] });

    await db.insert(onboardingState).values({ storeId: made.store.id, automationConsent: 'none' });
    await assert.rejects(revertAppliedFix(made.store.id, id, made.user.id), { code: 'AUTOMATION_NOT_PERMITTED', statusCode: 403 });
    const { items } = await history(made.store.id);
    assert.equal(items[0]!.canRevert, false);
    assert.match(items[0]!.revertBlockedReason!, /Never publish — recommendations only/);
    await db.delete(onboardingState).where(eq(onboardingState.storeId, made.store.id));

    await db.update(shopifyConnections).set({ scope: 'read_products' }).where(eq(shopifyConnections.storeId, made.store.id));
    await assert.rejects(revertAppliedFix(made.store.id, id, made.user.id), { code: 'SHOPIFY_SCOPE_MISSING' });

    assert.deepEqual(shop.mutations, []);
    assert.equal((await rowOf(id)).status, 'applied');
  });

  it('does not find another store’s fix', async () => {
    const made = await fixture();
    const other = await fixture();
    const id = await applyTitle(made);
    await assert.rejects(revertAppliedFix(other.store.id, id, other.user.id), { code: 'PROPOSAL_NOT_FOUND', statusCode: 404 });
  });
});

// ─── The routes, through the real Express app ────────────────────────

describe('/api/ai-fixes history and revert over HTTP', () => {
  it('needs a sign-in, validates the query, and acts only on the caller’s store', async () => {
    const made = await fixture();
    const other = await fixture();
    const id = await applyTitle(made);
    const now = Math.floor(Date.now() / 1000);
    const idToken = jwt.sign(
      { iss: `https://${made.domain}/admin`, dest: `https://${made.domain}`, aud: env.shopifyApiKey, sub: '1', exp: now + 60, nbf: now - 5, iat: now - 5, jti: 'history' },
      env.shopifyApiSecret!,
      { algorithm: 'HS256' },
    );
    const headers = { Authorization: `Bearer ${idToken}` };

    const { app } = await import('../app.js');
    const server = app.listen(0, '127.0.0.1');
    await new Promise<void>((resolve) => server.once('listening', resolve));
    try {
      const base = `http://127.0.0.1:${(server.address() as { port: number }).port}/api/ai-fixes`;
      assert.equal((await realFetch(`${base}/history`)).status, 401);
      assert.equal((await realFetch(`${base}/history?status=proposed`, { headers })).status, 400);
      assert.equal((await realFetch(`${base}/history?limit=500`, { headers })).status, 400);

      const listed = await realFetch(`${base}/history?storeId=${made.store.id}`, { headers });
      assert.equal(listed.status, 200);
      const body = await listed.json() as { data: { items: Array<{ id: number }>; pagination: { total: number } } };
      assert.deepEqual([body.data.pagination.total, body.data.items[0]!.id], [1, id]);
      assert.equal((await realFetch(`${base}/history?storeId=${other.store.id}`, { headers })).status, 404);

      assert.equal((await realFetch(`${base}/abc/revert`, { method: 'POST', headers })).status, 400);
      const reverted = await realFetch(`${base}/${id}/revert`, { method: 'POST', headers });
      assert.equal(reverted.status, 200);
      const result = await reverted.json() as { data: { written: boolean; reaudit: string } };
      assert.equal(result.data.written, true);
      assert.equal(result.data.reaudit, 'queued');
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });
});
