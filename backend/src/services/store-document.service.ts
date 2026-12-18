/**
 * ─── Per-store documents ─────────────────────────────────────────────
 * Small JSON documents a feature keeps for one store: content drafts, the IndexNow submission log,
 * a saved analysis. They live in `page_settings`, which already is "one JSON value per store and
 * name", so a new feature needs no table of its own.
 *
 * SERVER-OWNED. Every name starts with `sys:`, and the generic page-settings route refuses that
 * prefix (schemas/pageSettings.schema.ts). A browser therefore cannot write one of these directly:
 * it can only go through the feature's own route, which validates what it stores. That matters for
 * records such as a submission log, which must say what really happened.
 *
 * KEEP THEM SMALL. D1 limits a row to a couple of megabytes. A caller that appends must also trim.
 */
import { randomUUID } from 'node:crypto';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { db } from '../db/client.js';
import { pageSettings } from '../db/schema.js';
import { describeError } from '../lib/logger.js';
import { ApiError } from '../middleware/error.js';

export const SYSTEM_SLUG_PREFIX = 'sys:';

/** Well under D1's row limit, with room for the other columns. */
export const MAX_DOCUMENT_BYTES = 900_000;

const slugFor = (key: string) => `${SYSTEM_SLUG_PREFIX}${key}`;

const matches = (storeId: number, key: string) => and(eq(pageSettings.storeId, storeId), eq(pageSettings.slug, slugFor(key)));

/** The document, or null when this store has never written it. */
export async function readDocument<T>(storeId: number, key: string): Promise<T | null> {
  const [row] = await db.select({ values: pageSettings.values }).from(pageSettings).where(matches(storeId, key)).limit(1);
  return row ? (row.values as T) : null;
}

export async function writeDocument(storeId: number, key: string, value: object): Promise<void> {
  if (Buffer.byteLength(JSON.stringify(value), 'utf8') > MAX_DOCUMENT_BYTES) {
    throw new ApiError(413, 'There is too much saved here. Delete some items and try again.', 'DOCUMENT_TOO_LARGE');
  }
  await db
    .insert(pageSettings)
    .values({ storeId, slug: slugFor(key), values: value })
    .onConflictDoUpdate({
      target: [pageSettings.storeId, pageSettings.slug],
      set: { values: value, updatedAt: new Date() },
    });
}

/**
 * Changes a document from what it holds now, without losing a change made at the same moment.
 *
 * `readDocument` then `writeDocument` is a read-modify-write: two requests that both read before
 * either writes each write back a list that lacks the other's change, and the second silently erases
 * the first. D1 has no transaction across requests, so this checks instead: the new value is written
 * only if the stored text is still exactly what `mutate` was shown (or, for a document that did not
 * exist, only if no one created it first). When someone got in between, it reads again and re-applies
 * the change to what is stored now.
 *
 * `mutate` gets the document (null when never written) and returns what to store (null: store
 * nothing) plus the value to hand back. It may run more than once, so it must not have side effects.
 */
export async function updateDocument<T, R>(
  storeId: number,
  key: string,
  mutate: (current: T | null) => Promise<{ write: object | null; result: R }> | { write: object | null; result: R },
): Promise<R> {
  const ATTEMPTS = 8;
  for (let attempt = 0; attempt < ATTEMPTS; attempt += 1) {
    const [row] = await db
      .select({ raw: sql<string>`${pageSettings.values}`, values: pageSettings.values })
      .from(pageSettings)
      .where(matches(storeId, key))
      .limit(1);
    const { write, result } = await mutate(row ? (row.values as T) : null);
    if (write === null) return result;
    if (Buffer.byteLength(JSON.stringify(write), 'utf8') > MAX_DOCUMENT_BYTES) {
      throw new ApiError(413, 'There is too much saved here. Delete some items and try again.', 'DOCUMENT_TOO_LARGE');
    }
    const stored = row
      ? await db
        .update(pageSettings)
        .set({ values: write, updatedAt: new Date() })
        .where(and(matches(storeId, key), sql`${pageSettings.values} = ${row.raw}`))
        .returning({ id: pageSettings.id })
      : await db
        .insert(pageSettings)
        .values({ storeId, slug: slugFor(key), values: write })
        .onConflictDoNothing({ target: [pageSettings.storeId, pageSettings.slug] })
        .returning({ id: pageSettings.id });
    if (stored.length > 0) return result;
  }
  throw new ApiError(409, 'This changed at the same time somewhere else. Try again.', 'DOCUMENT_CONFLICT');
}

export async function deleteDocument(storeId: number, key: string): Promise<void> {
  await db.delete(pageSettings).where(matches(storeId, key));
}

/**
 * Several documents in one query, in the order asked for; null where one was never written. For a
 * list split over documents (D1 limits how large one row may be). At most 90 keys, so the
 * statement stays inside D1's 100 bound values.
 */
export async function readDocuments<T>(storeId: number, keys: string[]): Promise<Array<T | null>> {
  if (keys.length === 0) return [];
  const rows = await db
    .select({ slug: pageSettings.slug, values: pageSettings.values })
    .from(pageSettings)
    .where(and(eq(pageSettings.storeId, storeId), inArray(pageSettings.slug, keys.map(slugFor))));
  const bySlug = new Map(rows.map((row) => [row.slug, row.values as T]));
  return keys.map((key) => bySlug.get(slugFor(key)) ?? null);
}

/**
 * Takes the one right to do something for this store, until released or until `ttlMs` has passed (so
 * a request that died cannot hold it for ever). The table's unique index on (store, name) is the
 * check: only one caller can create the row, so two requests at once cannot both go ahead.
 *
 * Returns this caller's token, or null when someone else holds the claim. Give the token to
 * `releaseClaim` when done: it lets go only of a claim that is still THIS caller's. A caller that ran
 * longer than `ttlMs` has lost its claim to the next one, and removing that one would let a third
 * request in on top of the second.
 */
export async function claimDocumentToken(storeId: number, key: string, ttlMs: number): Promise<string | null> {
  const token = randomUUID();
  const insert = () => db
    .insert(pageSettings)
    .values({ storeId, slug: slugFor(key), values: { at: new Date().toISOString(), token } })
    .onConflictDoNothing({ target: [pageSettings.storeId, pageSettings.slug] })
    .returning({ id: pageSettings.id });

  if ((await insert()).length > 0) return token;
  const [row] = await db
    .select({ raw: sql<string>`${pageSettings.values}`, values: pageSettings.values })
    .from(pageSettings)
    .where(matches(storeId, key))
    .limit(1);
  const held = row ? (row.values as { at?: string } | null) : null;
  if (held && Date.now() - Date.parse(held.at ?? '') < ttlMs) return null;

  // Take over a claim that has gone stale. The old claim is removed ONLY if it is still exactly what was
  // read above. Two waiters can both read the same stale claim; the first replaces it with a fresh one,
  // and an unconditional delete by the second would then remove that fresh claim and let both of them
  // believe they hold it. With the condition, the second one deletes nothing, its insert meets the
  // first one's row, and it is refused. A claim the holder released in the meantime is simply free.
  if (row) {
    await db.delete(pageSettings).where(and(matches(storeId, key), sql`${pageSettings.values} = ${row.raw}`));
  }
  return (await insert()).length > 0 ? token : null;
}

/** `claimDocumentToken` for a caller that never releases (the claim simply expires), or releases by deleting. */
export async function claimDocument(storeId: number, key: string, ttlMs: number): Promise<boolean> {
  return (await claimDocumentToken(storeId, key, ttlMs)) !== null;
}

/** Lets go of a claim taken with `claimDocumentToken`, but only if it is still the one this token names. */
export async function releaseClaim(storeId: number, key: string, token: string): Promise<void> {
  await db.delete(pageSettings).where(and(matches(storeId, key), sql`json_extract(${pageSettings.values}, '$.token') = ${token}`));
}

/**
 * Runs `work` as the only one doing it for this store, or throws what `busy` makes when someone else is.
 *
 * The claim is a stored row and not a variable in this process, because the app runs as several Workers
 * and a double click can land on two of them. It is given back when the work ends, however it ends — and
 * only if it is still this call's own: work that ran past `ttlMs` has lost its claim to the next caller,
 * and removing THAT one would let a third in on top of the second. A failure to give it back is logged and
 * never replaces what the work itself ended with; the claim lapses by itself after `ttlMs`.
 *
 * `ttlMs` is only for work that died without giving the claim back (a Worker that was cut off), so it must
 * be longer than the work can take.
 */
export async function withStoreClaim<T>(
  storeId: number,
  key: string,
  ttlMs: number,
  busy: () => Error,
  work: () => Promise<T>,
): Promise<T> {
  const token = await claimDocumentToken(storeId, key, ttlMs);
  if (token === null) throw busy();
  try {
    return await work();
  } finally {
    await releaseClaim(storeId, key, token).catch((error: unknown) => {
      console.warn(`[scorelo-api] store ${storeId}: the "${key}" claim could not be given back, it will expire by itself — ${describeError(error)}`);
    });
  }
}
