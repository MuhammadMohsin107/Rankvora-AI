import { randomBytes } from 'node:crypto';
import { db } from '../db/client.js';
import { pageSettings } from '../db/schema.js';
import { describeError } from '../lib/logger.js';
import { ApiError } from '../middleware/error.js';
import { deleteDocument, readDocument, SYSTEM_SLUG_PREFIX, updateDocument } from './store-document.service.js';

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

type Index = { items?: DraftSummary[] };

const linesOf = (index: Index | null): DraftSummary[] => (Array.isArray(index?.items) ? index.items : []);

async function readIndex(storeId: number): Promise<DraftSummary[]> {
  return linesOf(await readDocument<Index>(storeId, INDEX_KEY));
}

const notFound = () => new ApiError(404, 'This draft no longer exists.', 'DRAFT_NOT_FOUND');
const changedElsewhere = () => new ApiError(409, 'This draft was changed somewhere else since you opened it. Reload to see the latest version.', 'DRAFT_CHANGED');
const limitReached = () => new ApiError(409, `You have ${MAX_DRAFTS} drafts, the most a store can keep. Delete one to make room.`, 'DRAFT_LIMIT');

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
  if (!draft) throw notFound();
  return draft;
}

// ─── Writing a draft ─────────────────────────────────────────────────
//
// A draft is two documents: its own, and its line in the index. They cannot be written as one (D1 has no
// transaction across requests), so each is changed through updateDocument, which writes only if what is
// stored is still what was read. Two requests at the same moment therefore cannot undo each other:
//
//   - the version check is made on the draft's own document, in the same step as the write;
//   - the index is changed one line at a time, on the index as stored when the line is written, so lines
//     that other requests added or removed stay, and the limit is counted on that same index.
//
// The draft's own document is written first and the index second. A failure between the two leaves a
// draft that is not listed, or listed with an old title: it does no harm and the next save puts it right.
// The other way round it would leave a listed draft that opens to "no longer exists".

/**
 * Puts a draft's line in the index, or brings it up to date. `adding` is for a draft that is new: only
 * then is the limit applied, and it is applied to the index as it is now, so two creations at the same
 * moment cannot both take the last place.
 */
function listDraft(storeId: number, summary: DraftSummary, adding: boolean): Promise<void> {
  return updateDocument<Index, void>(storeId, INDEX_KEY, (stored) => {
    const lines = linesOf(stored);
    const current = lines.find((line) => line.id === summary.id);
    // Saves of one draft can get here in either order. The line that is already newer stays.
    if (current && current.updatedAt >= summary.updatedAt) return { write: null, result: undefined };
    if (!current && adding && lines.length >= MAX_DRAFTS) throw limitReached();
    return { write: { items: [summary, ...lines.filter((line) => line.id !== summary.id)] }, result: undefined };
  });
}

/** Takes a draft's line out of the index. True when it was there. */
function unlistDraft(storeId: number, id: string): Promise<boolean> {
  return updateDocument<Index, boolean>(storeId, INDEX_KEY, (stored) => {
    const lines = linesOf(stored);
    const rest = lines.filter((line) => line.id !== id);
    return rest.length === lines.length ? { write: null, result: false } : { write: { items: rest }, result: true };
  });
}

/**
 * Writes a draft's own document, then its line in the index. `decide` gets the document as it is stored
 * at the moment of writing (null when there is none) and returns what to store, or throws to refuse. It
 * may be called again if the document changed in between, so it must have no side effects.
 */
async function persist(
  storeId: number,
  id: string,
  decide: (stored: ContentDraft | null) => ContentDraft,
  adding = false,
): Promise<ContentDraft> {
  const saved = await updateDocument<ContentDraft, ContentDraft>(storeId, draftKey(id), (stored) => {
    const next = decide(stored);
    return { write: next, result: next };
  });
  try {
    await listDraft(storeId, summaryOf(saved), adding);
  } catch (error) {
    // A new draft that cannot be listed helps nobody: its id has not been handed out. Take it away again.
    if (adding) {
      await deleteDocument(storeId, draftKey(id)).catch((cleanup: unknown) => {
        console.warn(`[scorelo-studio] could not remove a draft that was never listed (store ${storeId}): ${describeError(cleanup)}`);
      });
    }
    throw error;
  }
  return saved;
}

/**
 * The draft as a replacement for the stored one, but only if the stored one is still the version the
 * caller read (`draft.updatedAt`). If it has moved on, writing would erase what was saved in between.
 */
const over = (draft: ContentDraft) => (stored: ContentDraft | null): ContentDraft => {
  if (stored && stored.updatedAt !== draft.updatedAt) throw changedElsewhere();
  return { ...draft, updatedAt: stamp(draft.updatedAt) };
};

/**
 * Writes the draft and its line in the index, with a new version time. The publisher calls this with the
 * draft it has just read or saved; if the stored draft has changed since, it is refused (DRAFT_CHANGED)
 * rather than written over, so an edit made in between is never lost.
 */
export async function saveDraft(storeId: number, draft: ContentDraft): Promise<ContentDraft> {
  return persist(storeId, draft.id, over(draft));
}

export async function createDraft(storeId: number, type: DraftType, fields: DraftFields): Promise<ContentDraft> {
  // Refused before anything is written when the list is already full, which is when this error nearly
  // always happens. The check that counts is the one made when the line is added (listDraft).
  if ((await readIndex(storeId)).length >= MAX_DRAFTS) throw limitReached();
  const now = new Date().toISOString();
  const draft: ContentDraft = {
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
  };
  return persist(storeId, draft.id, over(draft), true);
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
  // Every check is made on the draft as stored at the moment it is written, so of two edits made from
  // the same version only one gets in: the other finds a newer version and is refused. A draft that the
  // publisher marked as sent in between is refused as locked.
  return persist(storeId, id, (draft) => {
    if (!draft) throw notFound();
    if (draft.status !== 'draft') {
      throw new ApiError(
        409,
        draft.status === 'published'
          ? 'This draft is already published and cannot be changed. Duplicate it to write a new version.'
          : 'Shopify has not confirmed whether this was published. Check that before editing.',
        'DRAFT_LOCKED',
      );
    }
    if (draft.updatedAt !== version) throw changedElsewhere();
    return { ...draft, ...fields, lastError: null, updatedAt: stamp(draft.updatedAt) };
  });
}

/** Removes the draft from Rankvora AI. Whatever was published stays on the store. */
export async function deleteDraft(storeId: number, id: string): Promise<void> {
  await assertNotPublishing(storeId, id);
  const stored = await readDocument<ContentDraft>(storeId, draftKey(id));
  // Out of the list first. If the next step then fails, what is left is a draft nobody sees, which does
  // no harm and goes when it is deleted again. The other way round it would stay listed, open to "no
  // longer exists", and count towards the limit. A line whose document is already gone (left by an older
  // version of this code) can be deleted too, so it does not stay for ever.
  const wasListed = await unlistDraft(storeId, id);
  if (!stored && !wasListed) throw notFound();
  await deleteDocument(storeId, draftKey(id));
}
