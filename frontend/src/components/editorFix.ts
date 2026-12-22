/**
 * ─── Saving the page editor's SEO fields to the store ───────────────────────────────────────
 *
 * The editor writes through the SAME path as the Findings fixes: POST /ai-fixes/apply, anchored to
 * an open finding whose evidence names this resource (see ApplyFixInput in findings.repository).
 * That path carries the merchant's write consent, the granted scopes, validation, fix history and
 * undo — so a field is editable here exactly when an open finding covers its sub-pillar, and this
 * file never invents a second way to change a storefront.
 *
 * Drafts come from the same planner the fix dialog uses: a model request for an 'ai' field, the
 * merchant's own template for a 'template' field. A draft only fills the editor's field; nothing
 * is written until the merchant presses Save.
 *
 * Image alt text is NOT saved from the editor: its fixes target one image (`productImage:
 * <productId>/<mediaId>`), and the editor's state does not know media ids. It is fixed from the
 * Findings pages.
 */
import { applyFixes, planAiFixes, type ApplyFixResult, type ApplyFixesResult } from '../data/findings.repository';
import { isOpenDraft, planProblem } from './liveFixText';
import type { LiveFix, StoreState } from '../state/types';

/** The sub-pillar whose open finding authorizes a write to each editable field. */
export const FIELD_SUB_PILLAR = { seoTitle: 'title-tags', seoDescription: 'meta-descriptions' } as const;
export type EditableFieldKey = keyof typeof FIELD_SUB_PILLAR;
export const EDITABLE_FIELDS = Object.keys(FIELD_SUB_PILLAR) as EditableFieldKey[];
export const FIELD_WORD: Record<EditableFieldKey, string> = { seoTitle: 'Meta title', seoDescription: 'Meta description' };

/** How this field can be written from the editor, or null when no open finding covers it. */
export function editorFixFor(state: Pick<StoreState, 'results'>, key: EditableFieldKey): LiveFix | null {
  const subPillar = FIELD_SUB_PILLAR[key];
  for (const result of state.results) {
    const fix = result.liveFix;
    if (fix && fix.subPillar === subPillar && fix.findingIds.length > 0) return fix;
  }
  return null;
}

/** The server's exact wording when a resource is not among a finding's evidence (fix-apply.service). */
const NOT_IN_FINDING = 'That resource is not part of this finding.';

export interface EditorSaveOutcome {
  result: ApplyFixResult | null;
  reaudit: ApplyFixesResult['reaudit'];
}

/**
 * Writes one field of one resource to the store, through the finding that covers it.
 *
 * A sub-pillar can hold several findings and only one of them names this resource, so each is
 * tried in turn; the distinct "not part of this finding" skip is the only answer that moves on to
 * the next. `reaudit: false` leaves the re-audit to the caller's last write, so one Save queues
 * one audit however many fields it carries.
 */
export async function saveEditorField(fix: LiveFix, resourceRef: string, value: string, options: { reaudit?: boolean } = {}): Promise<EditorSaveOutcome> {
  let last: EditorSaveOutcome = { result: null, reaudit: 'not-needed' };
  for (const findingId of fix.findingIds) {
    const answer = await applyFixes([{ findingId, resourceRef, value }], options);
    last = { result: answer.results.find((r) => r.resourceRef === resourceRef) ?? answer.results[0] ?? null, reaudit: answer.reaudit };
    const r = last.result;
    if (!(r && r.status === 'skipped' && r.detail === NOT_IN_FINDING)) return last;
  }
  return last;
}

export interface EditorDraftOutcome {
  /** The drafted text to put in the field, or null when the server had none. */
  value: string | null;
  /** What happened, in words the field's footer can show. */
  note: string;
}

/**
 * Asks the server to draft this field for this one resource. The request is made only when the
 * merchant presses the button, and its answer is put in the field for them to review.
 */
export async function draftEditorField(fix: LiveFix, resourceRef: string): Promise<EditorDraftOutcome> {
  let note = 'The server returned no draft for this page.';
  for (const findingId of fix.findingIds) {
    const result = await planAiFixes(String(findingId), [resourceRef]);
    const proposal = result.proposals.find((p) => `${p.resourceType}:${p.resourceId}` === resourceRef && isOpenDraft(p));
    if (proposal) {
      return {
        value: proposal.proposedValue,
        note: proposal.model ? 'Drafted by AI from this page’s content. Review it, then save.' : 'Built from your template. Review it, then save.',
      };
    }
    const skipped = result.skipped.find((s) => `${s.resourceType}:${s.resourceId}` === resourceRef);
    if (skipped) return { value: null, note: skipped.reason };
    note = planProblem(result) ?? note;
  }
  return { value: null, note };
}
