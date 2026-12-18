/**
 * ─── Undoing an applied fix ───
 *
 * Writes the previous value back through the same gates as applying it: the merchant's consent, the
 * scopes they granted and the pages they told Rankvora AI to leave alone. And one gate of its own: the
 * field must still hold what Rankvora AI wrote. If it has been changed since, in Shopify's admin or by
 * another app, that newer text is the merchant's and undo would destroy it.
 *
 * RECORDED AS 'rejected' with a `statusDetail` starting "Reverted": the status column's CHECK has no
 * 'reverted' value, and a rejected row is neither re-applied nor counted as a fix in the store.
 */
import { and, eq } from 'drizzle-orm';
import { db } from '../db/client.js';
import { aiFixProposals } from '../db/schema.js';
import { ApiError } from '../middleware/error.js';
import { resolveShopifyClient } from '../audit-engine/store-data/index.js';
import type { ShopifyClient } from '../audit-engine/store-data/shopify-client.js';
import { FIELD_RULES, isFixableResourceType, type FixableField } from '../lib/ai/fix-policy.js';
import { describeError } from '../lib/logger.js';
import { getFixContext } from './fixability.service.js';
import { fieldTargetKey, readFieldValues } from './fix-values.service.js';
import { imageProductGid, loadStoreProposals, restoreField, toGid, withFixLock } from './fix-apply.service.js';
import { automationConsentFor, writeIsPermitted } from './onboarding.service.js';
import { judgeProtectedPath, protectedPathsFor, readResourcePath } from './protected-paths.service.js';

/** Every reverted row's `statusDetail` starts with this; the history reads it back. */
export const REVERTED_PREFIX = 'Reverted';

export interface RevertResult {
  proposalId: number;
  resourceRef: string;
  /** False when the store already held the previous value, so nothing needed writing. */
  written: boolean;
}

/** The comparison Shopify's own trimming and line handling cannot upset. */
const normalise = (value: string) => value.replace(/\s+/g, ' ').trim();

/** What the field holds right now. Refuses rather than guesses when that cannot be read. */
async function readHeld(client: ShopifyClient, row: typeof aiFixProposals.$inferSelect, storeId: number): Promise<string> {
  let values: Map<string, string>;
  try {
    values = await readFieldValues(client, [row]);
  } catch (error) {
    console.warn(`[scorelo-fix] could not read a field for undo (store ${storeId}): ${describeError(error)}`);
    throw new ApiError(502, 'Shopify could not be read, so nothing was changed. Try again in a moment.', 'SHOPIFY_UNAVAILABLE');
  }
  const held = values.get(fieldTargetKey(row));
  if (held === undefined) {
    throw new ApiError(409, 'This item could not be found in your store, so there is nothing to restore.', 'FIX_RESOURCE_GONE');
  }
  return held;
}

/**
 * Puts one applied fix back.
 *
 * @param storeId  Resolved from the authenticated request by the caller, never from a body.
 */
export async function revertAppliedFix(storeId: number, proposalId: number, userId: number): Promise<RevertResult> {
  const permission = writeIsPermitted(await automationConsentFor(storeId));
  if (!permission.allowed) throw new ApiError(403, permission.reason, 'AUTOMATION_NOT_PERMITTED');

  // Saving and undoing share one lock per store: an undo that ran while the same fix was being saved again
  // would read the field mid-change and restore the wrong text.
  return withFixLock(storeId, () => revertWhileHoldingLock(storeId, proposalId, userId));
}

async function revertWhileHoldingLock(storeId: number, proposalId: number, userId: number): Promise<RevertResult> {
  // The store is part of the lookup, so another store's fix is simply not found.
  const [row] = await loadStoreProposals(storeId, [proposalId]);
  if (!row) throw new ApiError(404, 'That fix was not found.', 'PROPOSAL_NOT_FOUND');
  if (row.status !== 'applied') throw new ApiError(409, 'Only a fix that is saved to your store can be undone.', 'FIX_NOT_APPLIED');

  const field = row.field as FixableField;
  const rule = FIELD_RULES[field];
  const resourceType = row.resourceType;
  if (!rule || !isFixableResourceType(resourceType)) {
    throw new ApiError(409, 'This fix cannot be undone from Rankvora AI.', 'FIX_NOT_REVERTIBLE');
  }

  const { grantedScopes } = await getFixContext(storeId);
  if (!grantedScopes.includes(rule.writeScope)) {
    throw new ApiError(403, 'Reconnect your Shopify store to grant Rankvora AI permission to save changes.', 'SHOPIFY_SCOPE_MISSING');
  }

  let client: ShopifyClient;
  try {
    client = await resolveShopifyClient(storeId);
  } catch (error) {
    throw new ApiError(502, error instanceof Error ? error.message : 'Could not reach Shopify.', 'SHOPIFY_UNAVAILABLE');
  }

  const protectedPaths = await protectedPathsFor(storeId);
  if (protectedPaths.length > 0) {
    const gid = resourceType === 'productImage' ? imageProductGid(row.resourceId) : toGid(resourceType, row.resourceId);
    const verdict = judgeProtectedPath(protectedPaths, gid ? await readResourcePath(client, gid) : null);
    if (!verdict.allowed) throw new ApiError(409, verdict.reason, 'PAGE_PROTECTED');
  }

  const previous = row.currentValue;
  const held = await readHeld(client, row, storeId);
  let written = true;

  if (normalise(held) !== normalise(row.proposedValue)) {
    // Already back to what it was (put back by hand, or an earlier undo that could not be recorded):
    // there is nothing to write, only to record.
    if (normalise(held) !== normalise(previous)) {
      throw new ApiError(409, 'This has been changed in your store since Rankvora AI saved it, so it was left as it is.', 'FIX_CHANGED_SINCE');
    }
    written = false;
  } else {
    const outcome = await restoreField(client, resourceType, row.resourceId, field, previous);
    if (!outcome.ok) {
      throw new ApiError(502, `Shopify did not accept the previous value: ${outcome.detail}`, 'SHOPIFY_WRITE_FAILED');
    }
    // Emptying a field is the one write Shopify can accept without doing, so it is read back before
    // anything is reported as restored.
    if (previous === '' && (await readHeld(client, row, storeId)) !== '') {
      throw new ApiError(502, 'Shopify did not clear the field. Remove the text in Shopify to finish undoing this fix.', 'REVERT_NOT_CONFIRMED');
    }
  }

  await db
    .update(aiFixProposals)
    .set({
      status: 'rejected',
      statusDetail: written
        ? `${REVERTED_PREFIX}. The previous value was written back to your store.`
        : `${REVERTED_PREFIX}. Your store already held the previous value.`,
      decidedAt: new Date(),
      decidedBy: userId,
    })
    .where(and(eq(aiFixProposals.id, row.id), eq(aiFixProposals.storeId, storeId)));
  console.log(`[scorelo-fix] reverted ${field} on ${resourceType} (store ${storeId})`);

  return { proposalId: row.id, resourceRef: `${resourceType}:${row.resourceId}`, written };
}
