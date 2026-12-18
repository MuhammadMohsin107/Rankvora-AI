import { eq } from 'drizzle-orm';
import { db } from '../db/client.js';
import { stores } from '../db/schema.js';
import { describeError } from '../lib/logger.js';
import { ApiError } from '../middleware/error.js';
import { createAuditJob } from './job.service.js';
import { deleteDocument, readDocument, writeDocument } from './store-document.service.js';

/**
 * ─── A change made while an analysis is running ──────────────────────
 *
 * Saving or undoing a fix, or adding an image, changes the storefront, and the score only moves when
 * an analysis reads the change. Normally one is queued right after. When one is ALREADY running, the
 * store cannot take a second (one at a time), and the answer used to be "it will read these changes".
 * It often will not: the running analysis read the catalogue at its start and may be minutes into the
 * checks, so what it finishes with describes the store from before the change, and nothing ever asks
 * for another run. The merchant is left looking at a score that does not reflect what they just did.
 *
 * So the change is noted, and when that analysis finishes it starts one more if the change came after
 * it began. The note is a document of the store (store-document.service.ts), so it needs no table and
 * works the same on Node and on Cloudflare.
 */

const WANTED_KEY = 'reaudit-wanted';

/**
 * Records that the store changed while an analysis was running, then looks once more: that analysis may have
 * finished in the moment between the refusal to start another and this note, and it would then never see the note.
 * Never throws: the change is already saved.
 */
export async function noteChangeDuringAudit(storeId: number): Promise<void> {
  try {
    await writeDocument(storeId, WANTED_KEY, { at: new Date().toISOString() });
  } catch (error) {
    console.warn(`[scorelo-api] could not note a store change made during an analysis (store ${storeId}): ${describeError(error)}`);
    return;
  }
  // The change is after any run that began before now, so this starts one if none is running any more, and does
  // nothing (the note stays for that run to read) if one still is.
  await startFollowUpAudit(storeId, new Date(0));
}

/** Takes the note away, but only the one that was read: a newer change noted meanwhile is kept. */
async function clearNote(storeId: number, at: string | undefined): Promise<void> {
  const current = await readDocument<{ at?: string }>(storeId, WANTED_KEY);
  if (current && current.at === at) await deleteDocument(storeId, WANTED_KEY);
}

/**
 * Called when an analysis has finished: starts one more if the store changed after that analysis began.
 * A change made before it began was read by it, so only the note is cleared. Never throws.
 *
 * The note is cleared only once the next analysis is queued. When it cannot be queued (the run limit, a failed
 * start) the note stays, so the change is not forgotten; and when another analysis is running already, that one
 * reads the note when it ends.
 */
export async function startFollowUpAudit(storeId: number, runStartedAt: Date): Promise<'queued' | 'not-needed' | 'failed'> {
  try {
    const wanted = await readDocument<{ at?: string }>(storeId, WANTED_KEY);
    if (!wanted) return 'not-needed';

    const changedAt = Date.parse(wanted.at ?? '');
    if (Number.isFinite(changedAt) && changedAt < runStartedAt.getTime()) {
      await clearNote(storeId, wanted.at);
      return 'not-needed';
    }

    const [store] = await db.select({ ownerId: stores.ownerId }).from(stores).where(eq(stores.id, storeId)).limit(1);
    if (!store) {
      await clearNote(storeId, wanted.at);
      return 'not-needed';
    }
    try {
      await createAuditJob(store.ownerId, storeId);
    } catch (error) {
      if (error instanceof ApiError && error.statusCode === 409) return 'not-needed';
      throw error;
    }
    await clearNote(storeId, wanted.at);
    console.log(`[scorelo-api] audit: started a follow-up analysis for store ${storeId}, which changed while the last one was running`);
    return 'queued';
  } catch (error) {
    console.warn(`[scorelo-api] audit: the follow-up analysis for store ${storeId} could not be started: ${describeError(error)}`);
    return 'failed';
  }
}
