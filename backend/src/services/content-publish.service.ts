import { createHash } from 'node:crypto';
import { and, desc, eq } from 'drizzle-orm';
import { db } from '../db/client.js';
import { audits, auditScores } from '../db/schema.js';
import { ApiError } from '../middleware/error.js';
import { StoreDataError } from '../audit-engine/store-data/types.js';
import type { ShopifyClient } from '../audit-engine/store-data/shopify-client.js';
import { htmlToText } from '../audit-engine/checks/shared/html.js';
import { FIELD_RULES, titleFieldRule, validateProposedValue, type FieldRule } from '../lib/ai/fix-policy.js';
import { htmlToMarkup, markupToHtml, nothingLost, unfilledNotes, type LostContent } from '../lib/content/markup.js';
import { describeError } from '../lib/logger.js';
import { getFixContext } from './fixability.service.js';
import { automationConsentFor, writeIsPermitted } from './onboarding.service.js';
import { judgeProtectedPath, protectedPathsFor, readResourcePath, storefrontPath } from './protected-paths.service.js';
import {
  claimPublish,
  getDraft,
  releasePublish,
  saveDraft,
  type ContentDraft,
  type DraftType,
} from './content-draft.service.js';
import {
  ARTICLE_CREATE_MUTATION,
  COLLECTION_DESCRIPTION_MUTATION,
  PAGE_CREATE_MUTATION,
  PRODUCT_DESCRIPTION_MUTATION,
  connectionFor,
  contentClient,
  createOnlyClient,
  gidFor,
  listBlogs,
  numericId,
  readRecentlyCreated,
  readResource,
  shopifyFailure,
  type StudioResource,
} from './content-shopify.service.js';

/**
 * ─── Putting a draft on the store ────────────────────────────────────
 *
 * The one place a content draft leaves Rankvora AI. In order, as fix-apply.service.ts does it:
 *
 *   1. the merchant's own setup answer ("Never change my store" writes nothing at all);
 *   2. the right to publish THIS draft, taken by a unique row so it cannot be sent twice at once;
 *   3. the draft as it stands now — not published, not unconfirmed, unchanged since it was reviewed;
 *   4. its content and search listing, checked again;
 *   5. the scope the store actually granted, and the pages the merchant said to leave alone;
 *   6. for a rewrite, that the description in Shopify is still the one the merchant reviewed.
 *
 * Then the draft is marked 'unconfirmed' BEFORE the request is sent, so that a process that dies, or
 * a connection that drops, leaves a draft that says so rather than one that invites a second copy.
 * 'published' is written only from a response carrying the id Shopify created or updated.
 */

const SEO_NAMESPACE = 'global';
const SEO_TYPE = 'single_line_text_field';

const isRewrite = (type: DraftType): type is 'product' | 'collection' => type === 'product' || type === 'collection';

// ─── May this store be written to ────────────────────────────────────

export interface WriteGate { allowed: boolean; code: string | null; reason: string | null }

const OPEN: WriteGate = { allowed: true, code: null, reason: null };

export async function writeGates(storeId: number): Promise<{ content: WriteGate; products: WriteGate; connected: boolean }> {
  const [consent, connection, { grantedScopes }] = await Promise.all([
    automationConsentFor(storeId),
    connectionFor(storeId),
    getFixContext(storeId),
  ]);
  const permission = writeIsPermitted(consent);
  const refusal: WriteGate | null = !permission.allowed
    ? { allowed: false, code: 'AUTOMATION_NOT_PERMITTED', reason: permission.reason }
    : !connection
      ? { allowed: false, code: 'SHOPIFY_NOT_CONNECTED', reason: 'Connect your Shopify store to publish.' }
      : null;
  const scoped = (granted: boolean, what: string): WriteGate => refusal ?? (granted
    ? OPEN
    : { allowed: false, code: 'MISSING_WRITE_SCOPE', reason: `Reconnect your Shopify store to grant Rankvora AI permission to ${what}.` });

  return {
    content: scoped(grantedScopes.includes('write_content') || grantedScopes.includes('write_online_store_pages'), 'create pages and blog posts'),
    products: scoped(grantedScopes.includes('write_products'), 'change product and collection descriptions'),
    connected: Boolean(connection),
  };
}

// ─── The search listing's bounds ─────────────────────────────────────

export interface SeoRules { title: FieldRule; description: FieldRule; suffixLength: number }

/**
 * The same rules an applied fix is judged by, including the characters the store's theme adds after
 * every title, as the latest analysis measured them (title-tags).
 */
export async function seoRules(storeId: number): Promise<SeoRules> {
  const [row] = await db
    .select({ details: auditScores.details })
    .from(auditScores)
    .innerJoin(audits, eq(auditScores.auditId, audits.id))
    .where(and(eq(audits.storeId, storeId), eq(auditScores.pillar, 'seo'), eq(auditScores.subPillar, 'title-tags')))
    .orderBy(desc(audits.id))
    .limit(1);
  const stored = (row?.details as { titleSuffix?: { value?: unknown } } | null | undefined)?.titleSuffix;
  const suffixLength = typeof stored?.value === 'string' ? stored.value.length : 0;
  return { title: titleFieldRule(FIELD_RULES['seo.title'], suffixLength), description: FIELD_RULES['seo.description'], suffixLength };
}

// ─── What stands in the way ──────────────────────────────────────────

interface CurrentValues { descriptionHtml: string; seoTitle: string; seoDescription: string }

const oneLine = (value: string) => value.replace(/\s+/g, ' ').trim();

/** Problems with the draft itself. Empty means it can be sent. */
export function draftProblems(draft: ContentDraft, rules: SeoRules, current: CurrentValues | null): string[] {
  const problems: string[] = [];
  const html = markupToHtml(draft.body);

  if (!isRewrite(draft.type) && !draft.title.trim()) problems.push('Add a title.');
  if (!htmlToText(html) && !html.includes('<img')) problems.push('Write the content before publishing.');

  const notes = unfilledNotes([draft.title, draft.body, draft.seoTitle, draft.seoDescription].join('\n'));
  if (notes.length > 0) problems.push(`Fill in or remove the notes left in the text: ${[...new Set(notes)].slice(0, 4).join(', ')}.`);

  for (const [value, rule, held] of [
    [draft.seoTitle, rules.title, current?.seoTitle ?? ''],
    [draft.seoDescription, rules.description, current?.seoDescription ?? ''],
  ] as const) {
    // Empty leaves Shopify's own default; unchanged is not sent.
    if (!value.trim() || oneLine(value) === oneLine(held)) continue;
    const check = validateProposedValue(rule, value, held);
    if (!check.ok) problems.push(`${check.detail}.`);
  }

  if (draft.type === 'blog') {
    if (!draft.blogId) problems.push('Choose which blog this goes in.');
    if (!draft.author.trim()) problems.push('Add an author name.');
  }
  if (isRewrite(draft.type)) {
    if (!draft.target) problems.push(`Choose the ${draft.type} this description is for.`);
    else if (current && htmlToMarkup(current.descriptionHtml).markup === htmlToMarkup(html).markup && !changedSeo(draft, current)) {
      problems.push('This is the same as what the store already has.');
    }
  }
  return problems;
}

/** The SEO values to send: only those filled in and different from what the store holds. */
function changedSeo(draft: ContentDraft, current: { seoTitle: string; seoDescription: string } | null): { title?: string; description?: string } | null {
  const seo: { title?: string; description?: string } = {};
  if (draft.seoTitle.trim() && oneLine(draft.seoTitle) !== oneLine(current?.seoTitle ?? '')) seo.title = oneLine(draft.seoTitle);
  if (draft.seoDescription.trim() && oneLine(draft.seoDescription) !== oneLine(current?.seoDescription ?? '')) seo.description = oneLine(draft.seoDescription);
  return Object.keys(seo).length > 0 ? seo : null;
}

const hashOf = (value: string) => createHash('sha256').update(value).digest('hex');

/** The handle Shopify would make from a title, near enough to check it against protected sections. */
const handleFor = (title: string) =>
  title.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '') || 'new';

/** Where a new page or post would live, and the blog it goes in. */
async function newPathFor(client: ShopifyClient, draft: ContentDraft): Promise<{ path: string; problem: string | null }> {
  if (draft.type === 'page') return { path: storefrontPath('page', handleFor(draft.title))!, problem: null };
  const blog = (await listBlogs(client)).find((entry) => entry.id === draft.blogId);
  if (!blog) return { path: '', problem: 'The chosen blog is no longer in your store. Choose another.' };
  return { path: storefrontPath('article', handleFor(draft.title), blog.handle)!, problem: null };
}

async function resourceFor(client: ShopifyClient, draft: ContentDraft): Promise<StudioResource> {
  const resource = await readResource(client, draft.type as 'product' | 'collection', draft.target!.id);
  if (!resource) throw new ApiError(404, `That ${draft.type} is no longer in your store.`, 'RESOURCE_NOT_FOUND');
  return resource;
}

// ─── Review ──────────────────────────────────────────────────────────

export interface PublishReview {
  newHtml: string;
  newSeoTitle: string;
  newSeoDescription: string;
  /** For a rewrite: what the store holds now. */
  current: { title: string; html: string; seoTitle: string; seoDescription: string } | null;
  /** Names the current description that was reviewed; publishing requires it. */
  currentHash: string | null;
  /** What the current description holds that the new one would remove. */
  lost: (LostContent & { missingImages: number }) | null;
  problems: string[];
  /** Why this store cannot be written to, whatever the draft says. */
  blocked: WriteGate | null;
}

function lostBetween(currentHtml: string, newHtml: string): PublishReview['lost'] {
  const { markup, lost } = htmlToMarkup(currentHtml);
  const images = [...markup.matchAll(/!\[[^\]]*\]\(([^)\s]+)\)/g)].map((match) => match[1]!);
  const missingImages = images.filter((source) => !newHtml.includes(source.replace(/&/g, '&amp;'))).length;
  return nothingLost(lost) && missingImages === 0 ? null : { ...lost, missingImages };
}

export async function reviewDraft(storeId: number, id: string): Promise<PublishReview> {
  const draft = await getDraft(storeId, id);
  const [gates, rules, protectedPaths] = await Promise.all([writeGates(storeId), seoRules(storeId), protectedPathsFor(storeId)]);
  const gate = isRewrite(draft.type) ? gates.products : gates.content;
  const newHtml = markupToHtml(draft.body);

  let current: StudioResource | null = null;
  let blocked: WriteGate | null = gate.allowed ? null : gate;
  const extra: string[] = [];

  if (gates.connected) {
    const client = await contentClient(storeId);
    if (isRewrite(draft.type) && draft.target) {
      current = await resourceFor(client, draft);
    }
    if (protectedPaths.length > 0 || draft.type === 'blog') {
      let path: string | null = null;
      if (current) path = storefrontPath(current.type, current.handle || null);
      else if (!isRewrite(draft.type)) {
        const target = draft.type === 'blog' && !draft.blogId ? null : await newPathFor(client, draft);
        if (target?.problem) extra.push(target.problem);
        path = target?.path || null;
      }
      const verdict = path ? judgeProtectedPath(protectedPaths, path) : null;
      if (verdict && !verdict.allowed) blocked ??= { allowed: false, code: 'PAGE_PROTECTED', reason: verdict.reason };
    }
  }

  return {
    newHtml,
    newSeoTitle: oneLine(draft.seoTitle),
    newSeoDescription: oneLine(draft.seoDescription),
    current: current ? { title: current.title, html: current.descriptionHtml, seoTitle: current.seoTitle, seoDescription: current.seoDescription } : null,
    currentHash: current ? hashOf(current.descriptionHtml) : null,
    lost: current ? lostBetween(current.descriptionHtml, newHtml) : null,
    problems: [...draftProblems(draft, rules, current), ...extra],
    blocked,
  };
}

// ─── Publish ─────────────────────────────────────────────────────────

export interface PublishInput {
  /** The `updatedAt` of the draft the merchant reviewed. */
  version: string;
  /** 'visible' publishes a page or post to shoppers at once. A rewrite is always live. */
  visibility: 'hidden' | 'visible';
  /** For a rewrite: the review's `currentHash`. */
  currentHash?: string;
}

interface Plan {
  client: ShopifyClient;
  query: string;
  variables: Record<string, unknown>;
  root: 'pageCreate' | 'articleCreate' | 'productUpdate' | 'collectionUpdate';
  key: 'page' | 'article' | 'product' | 'collection';
  /** Where it will be served, before Shopify has said what handle it gave. */
  path: string;
  visible: boolean;
}

const refuse = (gate: WriteGate): never => {
  throw new ApiError(gate.code === 'SHOPIFY_NOT_CONNECTED' ? 409 : 403, gate.reason ?? 'Rankvora AI may not change this store.', gate.code ?? 'WRITE_NOT_PERMITTED');
};

async function protect(storeId: number, path: () => Promise<string | null>): Promise<void> {
  const protectedPaths = await protectedPathsFor(storeId);
  if (protectedPaths.length === 0) return;
  const verdict = judgeProtectedPath(protectedPaths, await path());
  if (!verdict.allowed) throw new ApiError(403, verdict.reason, 'PAGE_PROTECTED');
}

async function planFor(storeId: number, draft: ContentDraft, input: PublishInput, rules: SeoRules): Promise<Plan> {
  const reader = await contentClient(storeId);
  const html = markupToHtml(draft.body);

  if (isRewrite(draft.type)) {
    const current = draft.target ? await resourceFor(reader, draft) : null;
    const problems = draftProblems(draft, rules, current);
    if (problems.length > 0) throw new ApiError(422, problems.join(' '), 'DRAFT_INVALID');
    const gid = gidFor(draft.type === 'product' ? 'Product' : 'Collection', current!.id);
    await protect(storeId, () => readResourcePath(reader, gid));
    if (input.currentHash !== hashOf(current!.descriptionHtml)) {
      throw new ApiError(409, 'The description in Shopify changed since you reviewed it. Review it again before replacing it.', 'CURRENT_CHANGED');
    }
    const seo = changedSeo(draft, current);
    const value = { id: gid, descriptionHtml: html, ...(seo ? { seo } : {}) };
    return {
      client: reader,
      query: draft.type === 'product' ? PRODUCT_DESCRIPTION_MUTATION : COLLECTION_DESCRIPTION_MUTATION,
      variables: draft.type === 'product' ? { product: value } : { collection: value },
      root: draft.type === 'product' ? 'productUpdate' : 'collectionUpdate',
      key: draft.type,
      path: storefrontPath(draft.type, current!.handle || null) ?? '',
      visible: true,
    };
  }

  const problems = draftProblems(draft, rules, null);
  if (problems.length > 0) throw new ApiError(422, problems.join(' '), 'DRAFT_INVALID');
  const target = await newPathFor(reader, draft);
  if (target.problem) throw new ApiError(422, target.problem, 'DRAFT_INVALID');
  await protect(storeId, async () => target.path);

  const seo = changedSeo(draft, null);
  const metafields = [
    ...(seo?.title ? [{ namespace: SEO_NAMESPACE, key: 'title_tag', value: seo.title, type: SEO_TYPE }] : []),
    ...(seo?.description ? [{ namespace: SEO_NAMESPACE, key: 'description_tag', value: seo.description, type: SEO_TYPE }] : []),
  ];
  const visible = input.visibility === 'visible';
  const shared = { title: draft.title.trim(), body: html, isPublished: visible, ...(metafields.length > 0 ? { metafields } : {}) };
  const client = await createOnlyClient(storeId);
  return draft.type === 'page'
    ? { client, query: PAGE_CREATE_MUTATION, variables: { page: shared }, root: 'pageCreate', key: 'page', path: target.path, visible }
    : {
      client,
      query: ARTICLE_CREATE_MUTATION,
      variables: { article: { ...shared, blogId: draft.blogId, author: { name: draft.author.trim() } } },
      root: 'articleCreate',
      key: 'article',
      path: target.path,
      visible,
    };
}

/** Whether a failed request certainly never ran, so the same draft may safely be sent again. */
function certainlyNotRun(error: unknown): boolean {
  if (!(error instanceof StoreDataError)) return false;
  if (['NOT_CONNECTED', 'TOKEN_REVOKED', 'MISSING_SCOPES', 'RATE_LIMITED'].includes(error.code)) return true;
  // A 4xx that is none of the above: Shopify refused the request itself.
  return error.code === 'API_UNAVAILABLE' && !error.retryable;
}

const UNCONFIRMED = 'Shopify did not confirm whether this was published. Check Shopify before trying again.';

interface Written { id?: string; handle?: string; blog?: { handle?: string | null } | null }

const ADMIN_SECTION: Record<DraftType, string> = { page: 'pages', blog: 'articles', product: 'products', collection: 'collections' };

async function publishedRecord(
  storeId: number,
  draft: ContentDraft,
  written: { id: string; handle: string; path: string; visible: boolean },
) {
  const connection = await connectionFor(storeId);
  const shop = connection?.shopDomain ?? '';
  return {
    at: new Date().toISOString(),
    resourceId: written.id,
    handle: written.handle,
    visible: written.visible,
    adminUrl: `https://${shop}/admin/${ADMIN_SECTION[draft.type]}/${numericId(written.id)}`,
    publicUrl: written.visible && written.path ? `https://${shop}${written.path}` : null,
  };
}

const pathWith = (path: string, handle: string) => (path ? `${path.slice(0, path.lastIndexOf('/') + 1)}${handle}` : '');

async function withClaim<T>(storeId: number, id: string, work: () => Promise<T>): Promise<T> {
  if (!(await claimPublish(storeId, id))) {
    throw new ApiError(409, 'This draft is already being published. Wait a moment, then reload.', 'PUBLISH_IN_PROGRESS');
  }
  try {
    return await work();
  } finally {
    await releasePublish(storeId, id).catch((error: unknown) => {
      // The claim expires by itself; the draft's own status is what stops a second send.
      console.warn(`[scorelo-studio] could not release a publish claim (store ${storeId}): ${describeError(error)}`);
    });
  }
}

export async function publishDraft(storeId: number, id: string, input: PublishInput): Promise<ContentDraft> {
  // The merchant's own answer, before anything else — nothing below may override it.
  const permission = writeIsPermitted(await automationConsentFor(storeId));
  if (!permission.allowed) throw new ApiError(403, permission.reason, 'AUTOMATION_NOT_PERMITTED');

  return withClaim(storeId, id, async () => {
    const draft = await getDraft(storeId, id);
    if (draft.status === 'published') throw new ApiError(409, 'This draft is already published.', 'ALREADY_PUBLISHED');
    if (draft.status === 'unconfirmed') throw new ApiError(409, UNCONFIRMED, 'PUBLISH_UNCONFIRMED');
    if (draft.updatedAt !== input.version) {
      throw new ApiError(409, 'This draft changed since you reviewed it. Review it again.', 'DRAFT_CHANGED');
    }

    const gates = await writeGates(storeId);
    const gate = isRewrite(draft.type) ? gates.products : gates.content;
    if (!gate.allowed) refuse(gate);

    let plan: Plan;
    try {
      plan = await planFor(storeId, draft, input, await seoRules(storeId));
    } catch (error) {
      return shopifyFailure(error);
    }

    const sending = await saveDraft(storeId, {
      ...draft,
      status: 'unconfirmed',
      attempt: { at: new Date().toISOString(), visible: plan.visible, path: plan.path },
      lastError: null,
    });
    const backToDraft = (reason: string) => saveDraft(storeId, { ...sending, status: 'draft', attempt: null, lastError: reason.slice(0, 500) });

    let data: Record<string, (Record<string, unknown> & { userErrors?: Array<{ message?: string }> }) | undefined>;
    try {
      data = await plan.client.graphql(plan.query, plan.variables);
    } catch (error) {
      console.warn(`[scorelo-studio] ${plan.root} did not answer (store ${storeId}): ${describeError(error)}`);
      if (certainlyNotRun(error)) {
        await backToDraft(error instanceof Error ? error.message : 'Shopify refused the request.');
        return shopifyFailure(error);
      }
      await saveDraft(storeId, { ...sending, lastError: UNCONFIRMED });
      throw new ApiError(502, UNCONFIRMED, 'PUBLISH_UNCONFIRMED');
    }

    const payload = data[plan.root];
    const refusals = (payload?.userErrors ?? []).map((entry) => entry.message).filter(Boolean);
    if (refusals.length > 0) {
      const reason = `Shopify rejected it: ${refusals.join('; ')}`.slice(0, 500);
      await backToDraft(reason);
      throw new ApiError(422, reason, 'SHOPIFY_REJECTED');
    }

    const written = payload?.[plan.key] as Written | undefined;
    if (!written?.id) {
      await saveDraft(storeId, { ...sending, lastError: UNCONFIRMED });
      throw new ApiError(502, UNCONFIRMED, 'PUBLISH_UNCONFIRMED');
    }

    const handle = written.handle ?? '';
    console.log(`[scorelo-studio] published a ${draft.type} (store ${storeId})`);
    return saveDraft(storeId, {
      ...sending,
      status: 'published',
      attempt: null,
      published: await publishedRecord(storeId, draft, {
        id: written.id,
        handle,
        path: handle ? pathWith(plan.path, handle) : plan.path,
        visible: plan.visible,
      }),
    });
  });
}

// ─── Settling an unconfirmed publish ─────────────────────────────────

/** Allowance for the difference between this server's clock and Shopify's. */
const CLOCK_SLACK_MS = 2 * 60 * 1000;

/**
 * Asks Shopify whether the unanswered request did its work. Only what Shopify holds can mark the
 * draft published; finding nothing changes nothing.
 */
export async function checkPublished(storeId: number, id: string): Promise<{ found: boolean; draft: ContentDraft }> {
  return withClaim(storeId, id, async () => {
    const draft = await getDraft(storeId, id);
    if (draft.status !== 'unconfirmed' || !draft.attempt) return { found: draft.status === 'published', draft };
    const attempt = draft.attempt;
    const client = await contentClient(storeId);

    let written: { id: string; handle: string; path: string; visible: boolean } | null = null;
    if (draft.type === 'page' || draft.type === 'blog') {
      const since = Date.parse(attempt.at) - CLOCK_SLACK_MS;
      const section = attempt.path.slice(0, attempt.path.lastIndexOf('/') + 1);
      const match = (await readRecentlyCreated(client, draft.type)).find((entry) =>
        entry.title.trim() === draft.title.trim()
        && Date.parse(entry.createdAt) >= since
        && (draft.type === 'page' || section === `/blogs/${entry.blog?.handle ?? ''}/`));
      if (match) written = { id: match.id, handle: match.handle, path: pathWith(attempt.path, match.handle), visible: match.isPublished };
    } else if (draft.target) {
      const resource = await readResource(client, draft.type, draft.target.id);
      if (resource && htmlToMarkup(resource.descriptionHtml).markup === htmlToMarkup(markupToHtml(draft.body)).markup) {
        written = { id: gidFor(draft.type === 'product' ? 'Product' : 'Collection', resource.id), handle: resource.handle, path: attempt.path, visible: true };
      }
    }

    if (!written) return { found: false, draft };
    return {
      found: true,
      draft: await saveDraft(storeId, { ...draft, status: 'published', attempt: null, lastError: null, published: await publishedRecord(storeId, draft, written) }),
    };
  });
}

/** The merchant says it is not in Shopify, so the draft may be edited and sent again. */
export async function releaseUnconfirmed(storeId: number, id: string): Promise<ContentDraft> {
  return withClaim(storeId, id, async () => {
    const draft = await getDraft(storeId, id);
    if (draft.status !== 'unconfirmed') return draft;
    return saveDraft(storeId, { ...draft, status: 'draft', attempt: null, lastError: null });
  });
}
