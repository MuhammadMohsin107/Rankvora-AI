// ─── Content studio: drafts, publishing and AI drafting (npm test) ───
// Real services against a real (in-memory SQLite) database, and a Shopify and an AI service that
// exist only in this file: nothing leaves the machine, and every request is recorded so a test can
// say exactly what would have been written to a store.

import assert from 'node:assert/strict';
import { after, beforeEach, describe, it } from 'node:test';
import jwt from 'jsonwebtoken';

await import('./helpers/database.js');
const { db } = await import('../db/client.js');
const { insertReturning } = await import('../db/returning.js');
const { audits, auditScores, onboardingState, shopifyConnections, stores, users } = await import('../db/schema.js');
const { env } = await import('../config/env.js');
const { encryptToken } = await import('../lib/crypto.js');
const drafts = await import('../services/content-draft.service.js');
const { checkPublished, draftProblems, publishDraft, releaseUnconfirmed, reviewDraft, seoRules, writeGates } = await import('../services/content-publish.service.js');
const { draftWithAi } = await import('../services/content-ai.service.js');
const { writeOnboardingPreferences } = await import('../services/onboarding-preferences.service.js');

const aiEnv = env as unknown as { openaiApiKey?: string; aiRecommendationsEnabled: boolean; aiProvider: string };

// ─── A Shopify and an AI service of our own ──────────────────────────

interface Call { name: string; variables: any }
interface FakeShop {
  products: Record<string, { title: string; handle: string; descriptionHtml: string; seo: { title: string | null; description: string | null } }>;
  collection: { title: string; handle: string; descriptionHtml: string };
  blogs: Array<{ id: string; title: string; handle: string }>;
  pages: Array<{ id: string; title: string; handle: string; isPublished: boolean; createdAt: string }>;
  calls: Call[];
  /** How the next write goes. */
  nextWrite: 'ok' | 'refuse' | 'drop' | 'throttle' | 'server-error';
  /** Set to keep a page that was "created" before the connection dropped. */
  createsBeforeDropping: boolean;
  aiReply: unknown;
  aiPrompts: string[];
}

let shop: FakeShop;
const OLD_DESCRIPTION = '<p>An old description of the mug.</p><iframe src="https://video.example/1"></iframe>';
const fresh = (): FakeShop => ({
  products: {
    '1': { title: 'Blue Mug', handle: 'blue-mug', descriptionHtml: OLD_DESCRIPTION, seo: { title: null, description: null } },
    '2': { title: 'Red Mug', handle: 'red-mug', descriptionHtml: '<p>A red mug.</p>', seo: { title: null, description: null } },
  },
  collection: { title: 'Mugs', handle: 'mugs', descriptionHtml: '<p>All mugs.</p>' },
  blogs: [{ id: 'gid://shopify/Blog/7', title: 'News', handle: 'news' }],
  pages: [],
  calls: [],
  nextWrite: 'ok',
  createsBeforeDropping: false,
  aiReply: null,
  aiPrompts: [],
});

const WRITES = ['RankvoraCreatePage', 'RankvoraCreateArticle', 'RankvoraUpdateProductDescription', 'RankvoraUpdateCollectionDescription'];
const writes = () => shop.calls.filter((call) => WRITES.includes(call.name));

const realFetch = globalThis.fetch;
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const answer = (data: unknown) => json({ data });
const numeric = (gid: string) => gid.slice(gid.lastIndexOf('/') + 1);

globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = String(input instanceof Request ? input.url : input);
  if (url.startsWith('https://api.openai.com/')) {
    const body = JSON.parse(String(init?.body)) as { messages: Array<{ content: string }> };
    shop.aiPrompts.push(body.messages.map((message) => message.content).join('\n=====\n'));
    return json({ choices: [{ message: { content: JSON.stringify(shop.aiReply) } }] });
  }
  if (!url.includes('.myshopify.com/admin/api/')) throw new Error(`No test may call ${url}`);

  const { query, variables } = JSON.parse(String(init?.body)) as { query: string; variables: any };
  const name = /(?:query|mutation)\s+(\w+)/.exec(query)![1]!;
  shop.calls.push({ name, variables });

  if (WRITES.includes(name)) {
    const outcome = shop.nextWrite;
    shop.nextWrite = 'ok';
    if (outcome === 'throttle') return json({}, 429);
    if (outcome === 'drop' || outcome === 'server-error') {
      if (shop.createsBeforeDropping && variables.page) {
        shop.pages.unshift({ id: 'gid://shopify/Page/55', title: variables.page.title, handle: 'made-anyway', isPublished: variables.page.isPublished, createdAt: new Date().toISOString() });
      }
      if (outcome === 'server-error') return json({}, 502);
      throw new TypeError('fetch failed');
    }
    const refused = outcome === 'refuse' ? [{ field: ['title'], message: 'Title has already been taken' }] : [];
    const done = refused.length === 0;
    if (name === 'RankvoraCreatePage') return answer({ pageCreate: { page: done ? { id: 'gid://shopify/Page/11', handle: 'our-story', isPublished: variables.page.isPublished } : null, userErrors: refused } });
    if (name === 'RankvoraCreateArticle') return answer({ articleCreate: { article: done ? { id: 'gid://shopify/Article/12', handle: 'caring', isPublished: variables.article.isPublished, blog: { handle: 'news' } } : null, userErrors: refused } });
    if (name === 'RankvoraUpdateProductDescription') {
      const product = shop.products[numeric(variables.product.id)]!;
      if (done) product.descriptionHtml = variables.product.descriptionHtml;
      return answer({ productUpdate: { product: done ? { id: variables.product.id, handle: product.handle } : null, userErrors: refused } });
    }
    if (done) shop.collection.descriptionHtml = variables.collection.descriptionHtml;
    return answer({ collectionUpdate: { collection: done ? { id: variables.collection.id, handle: shop.collection.handle } : null, userErrors: refused } });
  }

  if (name === 'RankvoraStudioResource') {
    const id = numeric(variables.id);
    if (variables.id.includes('/Collection/')) {
      return answer({ node: { __typename: 'Collection', id: variables.id, ...shop.collection, seo: null, products: { nodes: [{ title: 'Blue Mug' }] } } });
    }
    const product = shop.products[id];
    return answer({ node: product ? { __typename: 'Product', id: variables.id, ...product, productType: 'Mugs', vendor: 'Clay Co', tags: ['stoneware'], options: [{ name: 'Size', values: ['350 ml'] }] } : null });
  }
  if (name === 'ScoreloResourcePath') {
    if (variables.id.includes('/Collection/')) return answer({ node: { __typename: 'Collection', handle: shop.collection.handle } });
    return answer({ node: { __typename: 'Product', handle: shop.products[numeric(variables.id)]!.handle } });
  }
  if (name === 'RankvoraBlogs') return answer({ blogs: { nodes: shop.blogs } });
  if (name === 'RankvoraRecentPages') return answer({ pages: { nodes: shop.pages } });
  if (name === 'RankvoraStudioStoreFacts') return answer({ products: { nodes: [{ title: 'Blue Mug', productType: 'Mugs' }] }, collections: { nodes: [{ title: 'Mugs' }] } });
  if (name === 'RankvoraStudioPolicies') return answer({ shop: { shopPolicies: [{ type: 'REFUND_POLICY', body: '<p>Returns within 14 days.</p>' }] } });
  throw new Error(`Unexpected query: ${name}`);
}) as typeof fetch;

after(() => { globalThis.fetch = realFetch; });
beforeEach(() => {
  shop = fresh();
  aiEnv.openaiApiKey = 'sk-test-not-a-real-key';
  aiEnv.aiRecommendationsEnabled = true;
  aiEnv.aiProvider = 'openai';
});

// ─── Fixtures ────────────────────────────────────────────────────────

let counter = 0;

async function fixture(options: { scope?: string; consent?: string } = {}) {
  counter += 1;
  const user = await insertReturning(users, { fullName: 'Test', email: `studio${counter}@example.com` });
  const store = await insertReturning(stores, {
    ownerId: user.id, workspaceName: 'W', name: `Mug Store ${counter}`, url: 'https://s.example', platform: 'Shopify',
    industry: 'x', country: 'PK', timezone: 'UTC', currency: 'PKR',
  });
  const domain = `studio-${process.pid}-${counter}.myshopify.com`;
  await db.insert(shopifyConnections).values({
    storeId: store.id, shopDomain: domain, accessTokenEncrypted: encryptToken('token'),
    scope: options.scope ?? 'write_products,write_content,read_content',
  });
  if (options.consent) await db.insert(onboardingState).values({ storeId: store.id, automationConsent: options.consent });
  return { user, store, storeId: store.id, domain };
}

const BODY = '## Who we are\n\nWe make **mugs**.';

async function pageDraft(storeId: number, fields: Parameters<typeof drafts.createDraft>[2] = {}) {
  return drafts.createDraft(storeId, 'page', { title: 'Our story', body: BODY, ...fields });
}

const publish = (storeId: number, draft: { id: string; updatedAt: string }, extra: { visibility?: 'hidden' | 'visible'; currentHash?: string } = {}) =>
  publishDraft(storeId, draft.id, { version: draft.updatedAt, visibility: extra.visibility ?? 'hidden', currentHash: extra.currentHash });

const refusedWith = (code: string) => (error: unknown) => (error as { code?: string }).code === code;

// ─── Drafts ──────────────────────────────────────────────────────────

describe('drafts', () => {
  it('are created, listed, edited and deleted, one store at a time', async () => {
    const { storeId } = await fixture();
    const { storeId: other } = await fixture();
    const draft = await pageDraft(storeId, { keyword: 'handmade mugs' });
    assert.equal(draft.status, 'draft');

    assert.deepEqual((await drafts.listDrafts(storeId)).map((entry) => [entry.title, entry.keyword, entry.status]), [['Our story', 'handmade mugs', 'draft']]);
    assert.deepEqual(await drafts.listDrafts(other), []);
    await assert.rejects(drafts.getDraft(other, draft.id), refusedWith('DRAFT_NOT_FOUND'));

    const saved = await drafts.updateDraft(storeId, draft.id, { title: 'About us' }, draft.updatedAt);
    assert.equal(saved.title, 'About us');
    assert.equal(saved.body, BODY);
    assert.notEqual(saved.updatedAt, draft.updatedAt);
    assert.equal((await drafts.listDrafts(storeId))[0]!.title, 'About us');
    // The version the first save started from is gone: a second tab cannot overwrite it.
    await assert.rejects(drafts.updateDraft(storeId, draft.id, { title: 'Stale' }, draft.updatedAt), refusedWith('DRAFT_CHANGED'));

    await drafts.deleteDraft(storeId, draft.id);
    assert.deepEqual(await drafts.listDrafts(storeId), []);
    await assert.rejects(drafts.getDraft(storeId, draft.id), refusedWith('DRAFT_NOT_FOUND'));
  });

  it('stop at the limit', async () => {
    const { storeId } = await fixture();
    for (let index = 0; index < drafts.MAX_DRAFTS; index += 1) await drafts.createDraft(storeId, 'page', {});
    await assert.rejects(drafts.createDraft(storeId, 'page', {}), refusedWith('DRAFT_LIMIT'));
  });
});

// ─── Publishing ──────────────────────────────────────────────────────

describe('publishing a page or post', () => {
  it('saves a page hidden, with its search listing, and records what Shopify returned', async () => {
    const { storeId, domain } = await fixture();
    const draft = await pageDraft(storeId, { seoDescription: 'Who makes our mugs, where they are made, and how we look after the people who buy them.' });
    const published = await publish(storeId, draft);

    const [call] = writes();
    assert.equal(call!.name, 'RankvoraCreatePage');
    assert.equal(call!.variables.page.isPublished, false, 'pageCreate publishes by default, so false must be sent');
    assert.equal(call!.variables.page.body, '<h2>Who we are</h2>\n<p>We make <strong>mugs</strong>.</p>');
    assert.deepEqual(call!.variables.page.metafields, [
      { namespace: 'global', key: 'description_tag', value: draft.seoDescription, type: 'single_line_text_field' },
    ]);
    assert.equal(published.status, 'published');
    assert.deepEqual(
      [published.published!.resourceId, published.published!.visible, published.published!.publicUrl, published.published!.adminUrl],
      ['gid://shopify/Page/11', false, null, `https://${domain}/admin/pages/11`],
    );
  });

  it('never publishes the same draft twice, and locks it', async () => {
    const { storeId } = await fixture();
    const draft = await pageDraft(storeId);
    const published = await publish(storeId, draft, { visibility: 'visible' });
    assert.equal(writes()[0]!.variables.page.isPublished, true);
    assert.ok(published.published!.publicUrl!.endsWith('/pages/our-story'));

    await assert.rejects(publish(storeId, published), refusedWith('ALREADY_PUBLISHED'));
    await assert.rejects(drafts.updateDraft(storeId, draft.id, { title: 'x' }, published.updatedAt), refusedWith('DRAFT_LOCKED'));
    assert.equal(writes().length, 1);
  });

  it('lets only one of two requests at once through', async () => {
    const { storeId } = await fixture();
    const draft = await pageDraft(storeId);
    const results = await Promise.allSettled([publish(storeId, draft), publish(storeId, draft)]);
    assert.equal(results.filter((result) => result.status === 'fulfilled').length, 1);
    const failed = results.find((result) => result.status === 'rejected') as PromiseRejectedResult;
    assert.match((failed.reason as { code: string }).code, /PUBLISH_IN_PROGRESS|ALREADY_PUBLISHED/);
    assert.equal(writes().length, 1);
  });

  it('writes a post into the chosen blog under the given author', async () => {
    const { storeId } = await fixture();
    const draft = await drafts.createDraft(storeId, 'blog', { title: 'Caring for mugs', body: BODY, blogId: 'gid://shopify/Blog/7', author: 'Sam' });
    const published = await publish(storeId, draft);
    const { article } = writes()[0]!.variables;
    assert.deepEqual([article.blogId, article.author, article.isPublished], ['gid://shopify/Blog/7', { name: 'Sam' }, false]);
    assert.equal(published.status, 'published');
  });

  it('refuses a blog that is not in the store', async () => {
    const { storeId } = await fixture();
    const draft = await drafts.createDraft(storeId, 'blog', { title: 'T', body: BODY, blogId: 'gid://shopify/Blog/999', author: 'Sam' });
    await assert.rejects(publish(storeId, draft), /blog is no longer in your store/);
    assert.equal(writes().length, 0);
  });

  it('stays a draft, with Shopify’s reason, when Shopify refuses it', async () => {
    const { storeId } = await fixture();
    const draft = await pageDraft(storeId);
    shop.nextWrite = 'refuse';
    await assert.rejects(publish(storeId, draft), refusedWith('SHOPIFY_REJECTED'));
    const after_ = await drafts.getDraft(storeId, draft.id);
    assert.equal(after_.status, 'draft');
    assert.equal(after_.published, null);
    assert.match(after_.lastError!, /already been taken/);
    // And it can be sent again once fixed.
    assert.equal((await publish(storeId, after_)).status, 'published');
  });

  it('stays a draft when Shopify did not run the request', async () => {
    const { storeId } = await fixture();
    const draft = await pageDraft(storeId);
    shop.nextWrite = 'throttle';
    await assert.rejects(publish(storeId, draft), refusedWith('SHOPIFY_RATE_LIMITED'));
    assert.equal((await drafts.getDraft(storeId, draft.id)).status, 'draft');
    assert.equal(writes().length, 1);
  });

  for (const outcome of ['drop', 'server-error'] as const) {
    it(`does not retry or claim success after a ${outcome}, and locks the draft until checked`, async () => {
      const { storeId } = await fixture();
      const draft = await pageDraft(storeId);
      shop.nextWrite = outcome;
      await assert.rejects(publish(storeId, draft), refusedWith('PUBLISH_UNCONFIRMED'));
      assert.equal(writes().length, 1, 'a create is never sent a second time by itself');

      const held = await drafts.getDraft(storeId, draft.id);
      assert.equal(held.status, 'unconfirmed');
      assert.equal(held.published, null);
      await assert.rejects(publish(storeId, held), refusedWith('PUBLISH_UNCONFIRMED'));
      await assert.rejects(drafts.updateDraft(storeId, draft.id, { title: 'x' }, held.updatedAt), refusedWith('DRAFT_LOCKED'));

      // Shopify has nothing of that name: nothing changes until the merchant says so.
      assert.equal((await checkPublished(storeId, draft.id)).found, false);
      assert.equal((await drafts.getDraft(storeId, draft.id)).status, 'unconfirmed');
      const released = await releaseUnconfirmed(storeId, draft.id);
      assert.equal(released.status, 'draft');
      assert.equal(writes().length, 1);
    });
  }

  it('marks an unconfirmed draft published only when Shopify holds the page', async () => {
    const { storeId } = await fixture();
    // An older page with the same title is not the one that was sent.
    shop.pages.push({ id: 'gid://shopify/Page/1', title: 'Our story', handle: 'our-story', isPublished: true, createdAt: '2020-01-01T00:00:00Z' });
    const draft = await pageDraft(storeId);
    shop.nextWrite = 'drop';
    await assert.rejects(publish(storeId, draft));
    assert.equal((await checkPublished(storeId, draft.id)).found, false);

    shop.pages.unshift({ id: 'gid://shopify/Page/55', title: 'Our story', handle: 'our-story-1', isPublished: false, createdAt: new Date().toISOString() });
    const checked = await checkPublished(storeId, draft.id);
    assert.equal(checked.found, true);
    assert.deepEqual([checked.draft.status, checked.draft.published!.resourceId, checked.draft.published!.visible], ['published', 'gid://shopify/Page/55', false]);
  });
});

// ─── What stops a write ──────────────────────────────────────────────

describe('publishing is refused', () => {
  it('for a store that said "never change my store", before anything is sent', async () => {
    const { storeId } = await fixture({ consent: 'none' });
    const draft = await pageDraft(storeId);
    await assert.rejects(publish(storeId, draft), refusedWith('AUTOMATION_NOT_PERMITTED'));
    assert.equal(shop.calls.length, 0);
    assert.equal((await writeGates(storeId)).content.code, 'AUTOMATION_NOT_PERMITTED');
  });

  it('without the scope for it', async () => {
    const { storeId } = await fixture({ scope: 'write_products' });
    const draft = await pageDraft(storeId);
    await assert.rejects(publish(storeId, draft), refusedWith('MISSING_WRITE_SCOPE'));
    assert.equal(writes().length, 0);
    const gates = await writeGates(storeId);
    assert.deepEqual([gates.products.allowed, gates.content.code], [true, 'MISSING_WRITE_SCOPE']);
  });

  it('into a protected part of the store', async () => {
    const { storeId } = await fixture();
    await writeOnboardingPreferences(storeId, { protectedPaths: ['/pages', '/blogs/news', '/products/blue-mug'] });
    const page = await pageDraft(storeId);
    await assert.rejects(publish(storeId, page), refusedWith('PAGE_PROTECTED'));
    const post = await drafts.createDraft(storeId, 'blog', { title: 'T', body: BODY, blogId: 'gid://shopify/Blog/7', author: 'Sam' });
    await assert.rejects(publish(storeId, post), refusedWith('PAGE_PROTECTED'));

    const rewrite = await drafts.createDraft(storeId, 'product', { body: 'New words.', target: { id: '1', title: 'Blue Mug', handle: 'blue-mug' } });
    const review = await reviewDraft(storeId, rewrite.id);
    assert.equal(review.blocked?.code, 'PAGE_PROTECTED');
    await assert.rejects(publish(storeId, rewrite, { currentHash: review.currentHash! }), refusedWith('PAGE_PROTECTED'));
    assert.equal(writes().length, 0);
    assert.equal((await drafts.getDraft(storeId, rewrite.id)).status, 'draft');
  });

  it('for a draft that is not finished', async () => {
    const { storeId } = await fixture();
    for (const fields of [
      { title: '' },
      { body: '   ' },
      { body: 'Returns: [add: your window]' },
      { seoTitle: 'Too short' },
      { seoDescription: 'x'.repeat(161) },
    ]) {
      const draft = await pageDraft(storeId, fields);
      await assert.rejects(publish(storeId, draft), refusedWith('DRAFT_INVALID'), JSON.stringify(fields));
    }
    assert.equal(writes().length, 0);
  });

  it('for a draft edited after it was reviewed', async () => {
    const { storeId } = await fixture();
    const draft = await pageDraft(storeId);
    await drafts.updateDraft(storeId, draft.id, { title: 'Changed' }, draft.updatedAt);
    await assert.rejects(publish(storeId, draft), refusedWith('DRAFT_CHANGED'));
    assert.equal(writes().length, 0);
  });

  it('holds titles to what is left after the theme’s own suffix, as applied fixes are', async () => {
    const { storeId } = await fixture();
    const audit = await insertReturning(audits, { storeId, overallScore: 50, source: 'engine' });
    await db.insert(auditScores).values({ auditId: audit.id, pillar: 'seo', subPillar: 'title-tags', score: 40, details: { status: 'ok', titleSuffix: { value: ' – The Mug Store', observedOn: 5, comparedPages: 5 } } });
    const rules = await seoRules(storeId);
    assert.deepEqual([rules.suffixLength, rules.title.maxLength], [16, 44]);
    const draft = await pageDraft(storeId, { seoTitle: 'A perfectly ordinary title of fifty characters!!!!' });
    assert.match(draftProblems(draft, rules, null).join(' '), /over the 44 limit/);
  });
});

// ─── Rewriting a description ─────────────────────────────────────────

describe('rewriting a description', () => {
  const target = { id: '1', title: 'Blue Mug', handle: 'blue-mug' };

  it('reviews current against new, then replaces only what was reviewed', async () => {
    const { storeId } = await fixture();
    const draft = await drafts.createDraft(storeId, 'product', { body: 'A **new** description.', target });
    const review = await reviewDraft(storeId, draft.id);
    assert.equal(review.current!.html, OLD_DESCRIPTION);
    assert.equal(review.newHtml, '<p>A <strong>new</strong> description.</p>');
    assert.equal(review.lost!.embeds, 1);
    assert.deepEqual(review.problems, []);
    assert.equal(writes().length, 0, 'reviewing writes nothing');

    await assert.rejects(publish(storeId, draft), refusedWith('CURRENT_CHANGED'));
    shop.products['1']!.descriptionHtml = '<p>Edited in Shopify meanwhile.</p>';
    await assert.rejects(publish(storeId, draft, { currentHash: review.currentHash! }), refusedWith('CURRENT_CHANGED'));
    assert.equal(writes().length, 0);

    const again = await reviewDraft(storeId, draft.id);
    const published = await publish(storeId, draft, { currentHash: again.currentHash! });
    assert.equal(published.status, 'published');
    assert.deepEqual(writes()[0]!.variables, { product: { id: 'gid://shopify/Product/1', descriptionHtml: review.newHtml } });
    await assert.rejects(publish(storeId, published, { currentHash: again.currentHash! }), refusedWith('ALREADY_PUBLISHED'));
  });

  it('updates a collection through the `collection` argument, sending only changed listing fields', async () => {
    const { storeId } = await fixture();
    const description = 'Every mug we make, in one place, each thrown and glazed by hand in our own studio.';
    const draft = await drafts.createDraft(storeId, 'collection', { body: 'Hand made mugs.', seoDescription: description, target: { id: '3', title: 'Mugs', handle: 'mugs' } });
    const review = await reviewDraft(storeId, draft.id);
    await publish(storeId, draft, { currentHash: review.currentHash! });
    assert.deepEqual(writes()[0]!.variables, { collection: { id: 'gid://shopify/Collection/3', descriptionHtml: '<p>Hand made mugs.</p>', seo: { description } } });
  });

  it('refuses a rewrite that changes nothing', async () => {
    const { storeId } = await fixture();
    const draft = await drafts.createDraft(storeId, 'product', { body: 'A red mug.', target: { id: '2', title: 'Red Mug', handle: 'red-mug' } });
    const review = await reviewDraft(storeId, draft.id);
    assert.match(review.problems.join(' '), /same as what the store already has/);
    await assert.rejects(publish(storeId, draft, { currentHash: review.currentHash! }), refusedWith('DRAFT_INVALID'));
  });
});

// ─── Drafting with AI ────────────────────────────────────────────────

describe('drafting with AI', () => {
  const REPLY = { title: 'Ignored for a rewrite', body: '<p>A mug in stoneware.</p>', seoTitle: 'Blue stoneware mug, 350 ml', seoDescription: 'A blue stoneware mug.' };

  it('writes from the product’s real details, is told not to invent, and saves nothing', async () => {
    const { storeId } = await fixture();
    shop.aiReply = REPLY;
    const draft = await draftWithAi(storeId, { type: 'product', targetId: '1', keyword: 'stoneware mug' });

    const prompt = shop.aiPrompts[0]!;
    for (const fact of ['Product name: Blue Mug', 'Product type: Mugs', 'Vendor: Clay Co', 'Tags: stoneware', 'Size options: 350 ml', 'An old description', 'stoneware mug']) {
      assert.ok(prompt.includes(fact), `missing ${fact}`);
    }
    assert.match(prompt, /Never invent claims/);
    assert.equal(draft.title, 'Blue Mug');
    assert.equal(draft.body, 'A mug in stoneware.', 'HTML that came back is converted, not shown as tags');
    assert.ok(draft.factsUsed.length > 0);
    assert.deepEqual(await drafts.listDrafts(storeId), []);
    assert.equal(writes().length, 0);
  });

  it('is asked for questions and answers only when the merchant ticks it', async () => {
    const { storeId } = await fixture();
    shop.aiReply = REPLY;
    await draftWithAi(storeId, { type: 'product', targetId: '1' });
    await draftWithAi(storeId, { type: 'product', targetId: '1', includeQa: true });
    assert.doesNotMatch(shop.aiPrompts[0]!, /Questions and answers/);
    assert.match(shop.aiPrompts[1]!, /"## Questions and answers"/);
    assert.match(shop.aiPrompts[1]!, /Include only questions that the facts answer/);
  });

  it('gives an FAQ the store’s published policies', async () => {
    const { storeId } = await fixture();
    shop.aiReply = { ...REPLY, title: 'Questions' };
    const draft = await draftWithAi(storeId, { type: 'page', pageKind: 'faq' });
    assert.ok(shop.aiPrompts[0]!.includes('Returns within 14 days.'));
    assert.ok(draft.factsUsed.includes('Your published store policies'));
    assert.equal(draft.title, 'Questions');
  });

  it('asks for two products before comparing', async () => {
    const { storeId } = await fixture();
    await assert.rejects(draftWithAi(storeId, { type: 'page', pageKind: 'comparison', productIds: ['1'] }), refusedWith('PRODUCTS_REQUIRED'));
    assert.equal(shop.aiPrompts.length, 0);
  });

  it('says so when there is no AI service, and manual drafts still work', async () => {
    const { storeId } = await fixture();
    aiEnv.openaiApiKey = undefined;
    await assert.rejects(draftWithAi(storeId, { type: 'page' }), refusedWith('AI_NOT_CONFIGURED'));
    assert.equal((await publish(storeId, await pageDraft(storeId))).status, 'published');
  });

  it('refuses an unusable reply', async () => {
    const { storeId } = await fixture();
    shop.aiReply = { title: 'x' };
    await assert.rejects(draftWithAi(storeId, { type: 'page' }), refusedWith('AI_BAD_RESPONSE'));
  });
});

// ─── Over HTTP ───────────────────────────────────────────────────────

describe('/api/content-studio', () => {
  it('needs a sign-in, accepts only a draft’s own fields, and keeps to the caller’s store', async () => {
    const made = await fixture();
    const other = await fixture();
    const now = Math.floor(Date.now() / 1000);
    const idToken = jwt.sign(
      { iss: `https://${made.domain}/admin`, dest: `https://${made.domain}`, aud: env.shopifyApiKey, sub: '1', exp: now + 60, nbf: now - 5, iat: now - 5, jti: 'studio' },
      env.shopifyApiSecret!,
      { algorithm: 'HS256' },
    );
    const headers = { Authorization: `Bearer ${idToken}`, 'Content-Type': 'application/json' };

    const { app } = await import('../app.js');
    const server = app.listen(0, '127.0.0.1');
    await new Promise<void>((resolve) => server.once('listening', resolve));
    try {
      const base = `http://127.0.0.1:${(server.address() as { port: number }).port}/api/content-studio`;
      const call = (path: string, method = 'GET', body?: unknown) =>
        realFetch(`${base}${path}`, { method, headers, ...(body ? { body: JSON.stringify(body) } : {}) });

      assert.equal((await realFetch(`${base}/drafts`)).status, 401);
      assert.equal((await call('/drafts', 'POST', { type: 'page', status: 'published' })).status, 400);
      assert.equal((await call('/drafts', 'POST', { type: 'newsletter' })).status, 400);

      const created = await call('/drafts', 'POST', { type: 'page', title: 'Hello', body: BODY });
      assert.equal(created.status, 201);
      const { data: draft } = await created.json() as { data: { id: string; updatedAt: string } };

      assert.equal((await call(`/drafts/${draft.id}`, 'PUT', { version: draft.updatedAt, published: {} })).status, 400);
      assert.equal((await call(`/drafts/not-an-id`)).status, 400);
      assert.equal((await call(`/drafts?storeId=${other.storeId}`)).status, 404);

      const preview = await call('/preview', 'POST', { body: '<script>x</script>' });
      assert.deepEqual(await preview.json(), { data: { html: '<p>&lt;script&gt;x&lt;/script&gt;</p>' } });

      const capabilities = await (await call('/capabilities')).json() as { data: { publish: { content: { allowed: boolean } }; seo: { title: { maxLength: number } } } };
      assert.equal(capabilities.data.publish.content.allowed, true);
      assert.equal(capabilities.data.seo.title.maxLength, 60);

      const resource = await (await call('/resources/product/1')).json() as { data: { markup: string; lost: { embeds: number } } };
      assert.deepEqual([resource.data.markup, resource.data.lost.embeds], ['An old description of the mug.', 1]);

      assert.equal((await call(`/drafts/${draft.id}/publish`, 'POST', { version: draft.updatedAt, visibility: 'now' })).status, 400);
      const published = await call(`/drafts/${draft.id}/publish`, 'POST', { version: draft.updatedAt });
      assert.equal(published.status, 200);
      assert.equal(writes().at(-1)!.variables.page.isPublished, false);

      assert.equal((await call(`/drafts/${draft.id}`, 'DELETE')).status, 204);
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });
});
