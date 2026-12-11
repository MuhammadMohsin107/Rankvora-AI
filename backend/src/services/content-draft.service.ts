import { randomBytes } from 'node:crypto';
import { db } from '../db/client.js';
import { pageSettings } from '../db/schema.js';
import { ApiError } from '../middleware/error.js';
import { deleteDocument, readDocument, SYSTEM_SLUG_PREFIX, writeDocument } from './store-document.service.js';

/**
 * ─── Content drafts ──────────────────────────────────────────────────
 *
 * Each draft is one per-store document (store-document.service.ts), with a small index beside them
 * so the list does not read every body. Both are server-owned, which is what makes `status` worth
 * something: only the publishing service can set a draft to 'published', and it does so only with
 * the id Shopify sent back.
 *
 *   draft        editable; nothing has been sent to Shopify (or Shopify refused it).
 *   unconfirmed  it was sent and no clear answer came back. Locked: sending it again could create a
 *                second copy. The merchant checks Shopify first (content-publish.service.ts).
 *   published    Shopify confirmed it. Locked for good; a new version is a new draft.
 */

export const DRAFT_TYPES = ['blog', 'page', 'product', 'collection'] as const;
export type DraftType = (typeof DRAFT_TYPES)[number];

export const PAGE_KINDS = ['faq', 'about', 'comparison', 'other'] as const;
export type PageKind = (typeof PAGE_KINDS)[number];

export const MAX_DRAFTS = 100;

/** Characters per field. The body limit keeps a save well inside the API's 100 KB request limit. */
export const DRAFT_LIMITS = { title: 255, body: 30_000, seoTitle: 200, seoDescription: 500, keyword: 100, author: 80 } as const;

export type DraftStatus = 'draft' | 'unconfirmed' | 'published';

export interface DraftTarget {
  /** The numeric id of the product or collection being rewritten. */
  id: string;
  title: string;
  handle: string;
}

export interface PublishedRecord {
  at: string;
  /** The gid Shopify returned. */
  resourceId: string;
  handle: string;
  /** False for a page or article saved hidden. */
  visible: boolean;
  adminUrl: string;
  publicUrl: string | null;
}

export interface ContentDraft {
  id: string;
  type: DraftType;
  pageKind: PageKind | null;
  title: string;
  /** The text format in lib/content/markup.ts. Never HTML. */
  body: string;
  seoTitle: string;
  seoDescription: string;
  keyword: string;
  target: DraftTarget | null;
  /** The blog an article goes in, as a Shopify gid. */
  blogId: string | null;
  author: string;
  /** The model that drafted it, when one did. */
  aiModel: string | null;
  status: DraftStatus;
  published: PublishedRecord | null;
  /** The last publish attempt, kept while its outcome is unknown. */
  attempt: { at: string; visible: boolean; path: string } | null;
  /** Why the last publish did not happen. */
  lastError: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface DraftSummary {
  id: string;
  type: DraftType;
  pageKind: PageKind | null;
  title: string;
  keyword: string;
  targetTitle: string | null;
  status: DraftStatus;
  visible: boolean | null;
  createdAt: string;
  updatedAt: string;
}

export type DraftFields = Partial<Pick<ContentDraft, 'pageKind' | 'title' | 'body' | 'seoTitle' | 'seoDescription' | 'keyword' | 'target' | 'blogId' | 'author' | 'aiModel'>>;

const INDEX_KEY = 'content-drafts';
const draftKey = (id: string) => `content-draft:${id}`;
export const publishClaimKey = (id: string) => `content-publish:${id}`;

/** How long a publish may hold its claim. A Shopify request times out long before this. */
export const PUBLISH_CLAIM_MS = 3 * 60 * 1000;

async function readIndex(storeId: number): Promise<DraftSummary[]> {
  const index = await readDocument<{ items?: DraftSummary[] }>(storeId, INDEX_KEY);
  return Array.isArray(index?.items) ? index.items : [];
}

const summaryOf = (draft: ContentDraft): DraftSummary => ({
  id: draft.id,
  type: draft.type,
  pageKind: draft.pageKind,
  title: draft.title,
  keyword: draft.keyword,
  targetTitle: draft.target?.title ?? null,
  status: draft.status,
  visible: draft.published?.visible ?? null,
  createdAt: draft.createdAt,
  updatedAt: draft.updatedAt,
});

/** A time later than `previous`, so two saves in the same millisecond still have different versions. */
const stamp = (previous?: string) => new Date(Math.max(Date.now(), previous ? Date.parse(previous) + 1 : 0)).toISOString();

export async function listDrafts(storeId: number): Promise<DraftSummary[]> {
  return (await readIndex(storeId)).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export async function getDraft(storeId: number, id: string): Promise<ContentDraft> {
  const draft = await readDocument<ContentDraft>(storeId, draftKey(id));
  if (!draft) throw new ApiError(404, 'This draft no longer exists.', 'DRAFT_NOT_FOUND');
  return draft;
}

/** Writes the draft and its line in the index, with a new version time. */
export async function saveDraft(storeId: number, draft: ContentDraft): Promise<ContentDraft> {
  const saved = { ...draft, updatedAt: stamp(draft.updatedAt) };
  await writeDocument(storeId, draftKey(saved.id), saved);
  const others = (await readIndex(storeId)).filter((entry) => entry.id !== saved.id);
  await writeDocument(storeId, INDEX_KEY, { items: [summaryOf(saved), ...others] });
  return saved;
}

export async function createDraft(storeId: number, type: DraftType, fields: DraftFields): Promise<ContentDraft> {
  if ((await readIndex(storeId)).length >= MAX_DRAFTS) {
    throw new ApiError(409, `You have ${MAX_DRAFTS} drafts, the most a store can keep. Delete one to make room.`, 'DRAFT_LIMIT');
  }
  const now = new Date().toISOString();
  return saveDraft(storeId, {
    id: randomBytes(8).toString('hex'),
    type,
    pageKind: type === 'page' ? 'other' : null,
    title: '',
    body: '',
    seoTitle: '',
    seoDescription: '',
    keyword: '',
    target: null,
    blogId: null,
    author: '',
    aiModel: null,
    ...fields,
    status: 'draft',
    published: null,
    attempt: null,
    lastError: null,
    createdAt: now,
    updatedAt: now,
  });
}

/** True while a publish of this draft is under way. */
export async function isPublishing(storeId: number, id: string): Promise<boolean> {
  const claim = await readDocument<{ at?: string }>(storeId, publishClaimKey(id));
  return claim !== null && Date.now() - Date.parse(claim.at ?? '') < PUBLISH_CLAIM_MS;
}

/**
 * Takes the one right to publish this draft. The insert is the check: the table's unique index on
 * (store, name) lets only one caller create the row, so two requests at once cannot both send it.
 */
export async function claimPublish(storeId: number, id: string): Promise<boolean> {
  const insert = () => db
    .insert(pageSettings)
    .values({ storeId, slug: `${SYSTEM_SLUG_PREFIX}${publishClaimKey(id)}`, values: { at: new Date().toISOString() } })
    .onConflictDoNothing({ target: [pageSettings.storeId, pageSettings.slug] })
    .returning({ id: pageSettings.id });

  if ((await insert()).length > 0) return true;
  if (await isPublishing(storeId, id)) return false;
  // Left behind by a request that died. If it had got as far as sending, the draft says
  // 'unconfirmed' and is refused for that.
  await releasePublish(storeId, id);
  return (await insert()).length > 0;
}

export async function releasePublish(storeId: number, id: string): Promise<void> {
  await deleteDocument(storeId, publishClaimKey(id));
}

async function assertNotPublishing(storeId: number, id: string): Promise<void> {
  if (await isPublishing(storeId, id)) {
    throw new ApiError(409, 'This draft is being published. Wait a moment, then reload.', 'PUBLISH_IN_PROGRESS');
  }
}

/** `version` is the `updatedAt` the editor started from, so one tab cannot overwrite another's work. */
export async function updateDraft(storeId: number, id: string, fields: DraftFields, version: string): Promise<ContentDraft> {
  await assertNotPublishing(storeId, id);
  const draft = await getDraft(storeId, id);
  if (draft.status !== 'draft') {
    throw new ApiError(
      409,
      draft.status === 'published'
        ? 'This draft is already published and cannot be changed. Duplicate it to write a new version.'
        : 'Shopify has not confirmed whether this was published. Check that before editing.',
      'DRAFT_LOCKED',
    );
  }
  if (draft.updatedAt !== version) {
    throw new ApiError(409, 'This draft was changed somewhere else since you opened it. Reload to see the latest version.', 'DRAFT_CHANGED');
  }
  return saveDraft(storeId, { ...draft, ...fields, lastError: null });
}

/** Removes the draft from Rankvora AI. Whatever was published stays on the store. */
export async function deleteDraft(storeId: number, id: string): Promise<void> {
  await assertNotPublishing(storeId, id);
  await getDraft(storeId, id);
  await deleteDocument(storeId, draftKey(id));
  const others = (await readIndex(storeId)).filter((entry) => entry.id !== id);
  await writeDocument(storeId, INDEX_KEY, { items: others });
}
