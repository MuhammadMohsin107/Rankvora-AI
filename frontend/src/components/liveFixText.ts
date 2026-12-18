/**
 * The words a connected store's Fix dialog uses to report what the server answered. Each sentence is chosen from the
 * server's own result, so none of them can say more than the server did.
 */
import type { AiFixProposal, ApplyAllResult, ApplyFixResult, PlanAiFixesResult } from '../data/findings.repository';
import type { RevertFixResult } from '../data/fixCenter.repository';

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Why a draft request produced nothing, in words that say what to do. Null when it produced drafts. */
export function planProblem(result: Pick<PlanAiFixesResult, 'planned' | 'unavailableReason' | 'proposals'>): string | null {
  if (result.planned && result.proposals.length > 0) return null;
  switch (result.unavailableReason) {
    case 'disabled':
    case 'not_configured':
      return 'AI drafting is not set up on this server, so nothing was drafted and nothing was changed.';
    case 'unavailable':
      return 'The AI service could not write drafts just now. Nothing was changed. Try again in a moment.';
    case 'not_fixable':
      return 'Rankvora AI cannot write this check to your store, so there is nothing to draft.';
    case 'nothing_to_fix':
      return 'There is nothing left to draft here. Items already saved from Rankvora AI are skipped until the next audit.';
    default:
      return 'No usable draft came back. Nothing was changed.';
  }
}

/** The one-line verdict on a save, from the counts the server returned. */
export function applyHeadline(r: Pick<ApplyAllResult, 'applied' | 'failed' | 'skipped'>): { tone: 'success' | 'warning' | 'critical'; text: string } {
  const parts: string[] = [];
  if (r.applied) parts.push(`${plural(r.applied, 'change')} saved to your store`);
  if (r.failed) parts.push(`${plural(r.failed, 'change')} could not be saved`);
  if (r.skipped) parts.push(`${plural(r.skipped, 'change')} skipped`);
  const text = parts.length ? `${parts.join(', ')}.` : 'The server reported nothing saved.';
  if (r.applied > 0 && r.failed === 0 && r.skipped === 0) return { tone: 'success', text };
  if (r.applied > 0) return { tone: 'warning', text };
  return { tone: 'critical', text };
}

/** What happens next to the score, when the server said anything about it. */
export function reauditNote(reaudit: ApplyAllResult['reaudit'] | RevertFixResult['reaudit']): string | null {
  if (reaudit === 'queued') return 'A new audit was started so your score can catch up. The score does not change until it finishes.';
  // The running audit read the store when it started, so it may not have these changes: the server starts one more when it ends.
  if (reaudit === 'already-running') return 'An audit is already running and may have read your store before these changes, so another one will start when it finishes. The score does not change until then.';
  if (reaudit === 'failed') return 'A new audit could not be started. Press Re-analyze to update your score.';
  return null;
}

/** The result for one row of a save. */
export function rowOutcome(result: ApplyFixResult | undefined): { tone: 'success' | 'critical' | 'warning' | 'neutral'; text: string } {
  if (!result) return { tone: 'neutral', text: 'Not saved: this item was not part of the request.' };
  if (result.status === 'applied') return { tone: 'success', text: 'Saved to your store' };
  if (result.status === 'failed') return { tone: 'critical', text: `Could not be saved${result.detail ? `: ${result.detail}` : '.'}` };
  return { tone: 'warning', text: `Skipped${result.detail ? `: ${result.detail}` : '.'}` };
}

/** What an undo did, from the server's answer. */
export function undoMessage(r: Pick<RevertFixResult, 'written'>): string {
  return r.written
    ? 'Undone. The previous value is back in your store.'
    : 'Nothing was written: your store already had the previous value.';
}

export const RESOURCE_WORD: Record<string, string> = { product: 'Product', collection: 'Collection', page: 'Page', article: 'Blog post', productImage: 'Image' };

/** A resource's name for the review: the name the audit recorded, else its type and id. */
export function resourceLabel(p: Pick<AiFixProposal, 'resourceType' | 'resourceId'>, names: Map<string, string>): string {
  return names.get(`${p.resourceType}:${p.resourceId}`) ?? `${RESOURCE_WORD[p.resourceType] ?? p.resourceType} ${p.resourceId}`;
}

/** Drafts that can still be reviewed and saved: not saved, not turned down, not undone. */
export const isOpenDraft = (p: Pick<AiFixProposal, 'status'>): boolean => p.status === 'proposed' || p.status === 'approved' || p.status === 'failed';
