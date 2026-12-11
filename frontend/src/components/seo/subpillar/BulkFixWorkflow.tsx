import { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertCircle, CheckCircle2, Loader2, Sparkles } from 'lucide-react';
import type { EvidenceRow, RowStatus } from '../../../data/seo/subpillar.model';
import {
  APPLY_BATCH_SIZE,
  applyFixes,
  fetchAiFixStatus,
  planAiFixes,
  type ApplyFixInput,
  type ApplyFixResult,
} from '../../../data/findings.repository';
import { startAuditRun } from '../../../data/audits.repository';
import { followAuditRun } from '../../../data/useAuditRun';
import { FIELD_LENGTHS, titleFieldBounds, valueProblem } from '../../../data/fixBounds';
import { ApiError } from '../../../lib/api';
import Button from '../../../components/polaris/Button';
import { TextAreaField } from '../../polaris/fields';
import { fieldLabel } from './tone';

interface AppliedUpdate {
  id: string;
  before: string;
  after: string;
  beforeStatus: RowStatus;
  status: RowStatus;
}

interface Props {
  rows: EvidenceRow[];
  mode: 'title-tags' | 'generic';
  /**
   * Where the recommended values come from.
   *
   * 'ai' asks a model. 'template' renders the merchant's own saved pattern on the server — no
   * model, no key, no cost. It changes every word this panel uses for the action, because calling
   * it "Draft with AI" when no model is involved misnames what the merchant is about to do, and
   * "AI could not draft these" then misdiagnoses it when it fails.
   */
  generator?: 'ai' | 'template';
  /**
   * The finding each selected row belongs to, as `rowId -> findingId`.
   *
   * Needed because AI planning is scoped to a finding: the backend re-derives which resources that
   * finding actually flagged and refuses anything outside that set. Rows whose finding carries a
   * catalog slug id rather than a database id are simply not plannable, and are left to the
   * deterministic suggestion.
   */
  findingIdByRowId: Record<string, string>;
  /**
   * Selected rows left out because they have no issue to fix (healthy rows). Said in the header, so
   * "103 selected" with 54 empty boxes is not what the merchant sees.
   */
  leftOutCount?: number;
  /** Characters the theme appends to every rendered title, as the audit measured them. */
  titleSuffixLength?: number;
  /** The sub-pillar's slug, which decides the lengths a value must fall between. */
  subPillar?: string;
  onClose: () => void;
  onApply: (updates: AppliedUpdate[]) => void;
}

/** Rows per drafting request when the server does not say (an older server). */
const DEFAULT_BATCH = 15;

/** Only a numeric id is a real database finding the planner can work from. */
const isPersistedFinding = (id: string | undefined): id is string => Boolean(id && /^\d+$/.test(id));

/** Apply requests the server accepts in a quarter of an hour (routes/ai-fixes.ts). */
const APPLY_REQUESTS_PER_WINDOW = 20;

/**
 * Starts the analysis that follows a save made in several requests: none of them queued one, so that
 * it could not read the store while the rest were still being written.
 */
async function analyseAfterSaving(): Promise<'queued' | 'already-running' | 'failed'> {
  try {
    followAuditRun((await startAuditRun()).id);
    return 'queued';
  } catch (error) {
    return error instanceof ApiError && error.status === 409 ? 'already-running' : 'failed';
  }
}

export default function BulkFixWorkflow({
  rows: openedRows,
  mode,
  generator = 'ai',
  findingIdByRowId: openedFindingIds,
  titleSuffixLength = 0,
  leftOutCount: openedLeftOut = 0,
  subPillar,
  onClose,
  onApply,
}: Props) {
  // The items are the ones the review was opened on. The table behind changes as items are saved and
  // when a new analysis lands, and must not swap them out from under what is being written.
  const [{ rows: allRows, findingIdByRowId, leftOutCount }] = useState(() => ({ rows: openedRows, findingIdByRowId: openedFindingIds, leftOutCount: openedLeftOut }));
  /** Items this review has saved, which leave the list. */
  const [savedIds, setSavedIds] = useState<ReadonlySet<string>>(new Set());
  const rows = useMemo(() => allRows.filter((row) => !savedIds.has(row.id)), [allRows, savedIds]);

  const area = subPillar ?? (mode === 'title-tags' ? 'title-tags' : undefined);
  /** The server's own bounds for this field; the copy kept here until it answers. */
  const [served, setServed] = useState<{ minLength: number; maxLength: number } | null>(null);
  useEffect(() => {
    let active = true;
    fetchAiFixStatus()
      .then((status) => {
        const field = status.fields?.find((candidate) => candidate.subPillar === area);
        if (active && field) setServed({ minLength: field.minLength, maxLength: field.maxLength });
      })
      .catch(() => undefined);
    return () => { active = false; };
  }, [area]);
  const lengths = served ?? (area ? FIELD_LENGTHS[area] : undefined);
  // A title's field range depends on what the theme appends to it (data/fixBounds.ts).
  const bounds = lengths && area === 'title-tags' ? titleFieldBounds(lengths.minLength, lengths.maxLength, titleSuffixLength) : lengths;

  const fromTemplate = generator === 'template';
  /** One vocabulary for the whole panel, so no corner of it can claim the wrong engine. */
  const words = fromTemplate
    ? { action: 'Fill from template', busy: 'Filling…', again: 'Fill again', filled: 'filled from your template' }
    : { action: 'Draft with AI', busy: 'Drafting…', again: 'Redraft', filled: 'drafted by AI' };
  const [isGenerating, setIsGenerating] = useState(true);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  /**
   * `rowId -> proposal id`, populated when the model drafts a row.
   *
   * This is what separates a row that can be SAVED TO SHOPIFY from one that can only be edited on
   * screen. The apply endpoint reads the resource and field from the stored proposal — never from
   * this client — so a row with no proposal is not writable, and the UI has to say so rather than
   * showing an Apply button that would silently do nothing.
   */
  const [proposalIds, setProposalIds] = useState<Record<string, number>>({});
  /** Why the model left a specific row blank, keyed by row id. Cleared on a fresh draft. */
  const [skipReasons, setSkipReasons] = useState<Record<string, string>>({});
  /** Per-row failure text from Shopify after an apply, keyed by row id. */
  const [applyErrors, setApplyErrors] = useState<Record<string, string>>({});
  const [applyNotice, setApplyNotice] = useState<string | null>(null);
  const [applyIncomplete, setApplyIncomplete] = useState(false);
  const [isApplying, setIsApplying] = useState(false);
  /** How far a save of several requests has got. */
  const [saveProgress, setSaveProgress] = useState<{ done: number; total: number } | null>(null);
  const [applied, setApplied] = useState<AppliedUpdate[]>([]);
  /** What the last save said about the analysis that follows it. */
  const [afterNote, setAfterNote] = useState('');
  /** What AI actually managed to do, stated plainly rather than implied by a filled box. */
  const [aiNotice, setAiNotice] = useState<string | null>(null);
  const [aiModel, setAiModel] = useState<string | null>(null);
  const [aiCount, setAiCount] = useState(0);
  /** A redraft the merchant asked for, separate from the automatic first pass. */
  const [isDrafting, setIsDrafting] = useState(false);
  /** How far a draft of many rows has got: rows sent to the planner so far, of all to draft. */
  const [draftProgress, setDraftProgress] = useState<{ done: number; total: number } | null>(null);
  /** How the values in this modal were produced. 'manual' until the merchant asks for a draft. */
  const [fillMode, setFillMode] = useState<'manual' | 'ai'>('manual');

  /**
   * Asks the model to draft values for the rows given.
   *
   * `onlyEmpty` is what the automatic first pass uses: a row Rankvora AI could already derive a value
   * for does not need a paid model call. The explicit "Draft with AI" button passes false, because
   * a merchant pressing it is asking for the model's take on everything they selected — including
   * the rows they were not satisfied with.
   *
   * Nothing is invented locally. If the call fails, the boxes stay as they were and the panel says
   * what happened.
   */
  const draftWithAi = useCallback(
    async (onlyEmpty: boolean, current: Record<string, string>) => {
      // The planner works one finding at a time, and a selection can span several.
      const byFinding = new Map<string, string[]>();
      for (const row of rows) {
        if (onlyEmpty && current[row.id]) continue;
        const findingId = findingIdByRowId[row.id];
        if (!isPersistedFinding(findingId)) continue;
        byFinding.set(findingId, [...(byFinding.get(findingId) ?? []), row.id]);
      }

      if (byFinding.size === 0) {
        return {
          filled: {} as Record<string, string>,
          ids: {} as Record<string, number>,
          skips: {} as Record<string, string>,
          model: null as string | null,
          reasons: ['nothing_to_plan'],
        };
      }

      const filled: Record<string, string> = {};
      // The proposal id is what makes a draft WRITABLE. Without it a row can only be edited
      // locally: the apply endpoint identifies the resource and field from the stored proposal,
      // never from this client, so a row with no id has nothing the server would accept.
      const ids: Record<string, number> = {};
      /**
       * Why a specific row was left empty, keyed by ref.
       *
       * The server has always returned this — a per-resource reason for every row it could not
       * draft — and this component used to drop it on the floor. The result was the worst possible
       * answer to "why is this box blank": none at all. A merchant selecting five rows and getting
       * four had no way to tell whether the fifth failed, was skipped, or was still loading.
       */
      const skips: Record<string, string> = {};
      const reasons: string[] = [];
      let model: string | null = null;

      // The server drafts a batch per request; every row past the first batch used to come back
      // empty. Rows are sent a batch at a time, one request after another, and progress is shown.
      const batchSize = await fetchAiFixStatus()
        .then((status) => status.maxTargetsPerRequest ?? DEFAULT_BATCH)
        .catch(() => DEFAULT_BATCH);
      const total = [...byFinding.values()].reduce((sum, ids) => sum + ids.length, 0);
      let done = 0;
      setDraftProgress({ done, total });

      for (const [findingId, allIds] of byFinding) {
        for (let start = 0; start < allIds.length; start += batchSize) {
          const resourceIds = allIds.slice(start, start + batchSize);
          try {
            const result = await planAiFixes(findingId, resourceIds);
            model = result.model ?? model;
            // A reason given for a row in THIS request wins over a draft the finding held before.
            for (const skip of result.skipped) {
              const ref = `${skip.resourceType}:${skip.resourceId}`;
              if (resourceIds.includes(ref)) skips[ref] = skip.reason;
            }
            for (const proposal of result.proposals) {
              const ref = `${proposal.resourceType}:${proposal.resourceId}`;
              if (resourceIds.includes(ref) && skips[ref] === undefined) {
                filled[ref] = proposal.proposedValue;
                ids[ref] = proposal.id;
              }
            }
            if (!result.planned && result.unavailableReason) reasons.push(result.unavailableReason);
          } catch {
            reasons.push('unavailable');
          }
          done += resourceIds.length;
          setDraftProgress({ done, total });
        }
      }

      setDraftProgress(null);
      return { filled, ids, skips, model, reasons };
    },
    [rows, findingIdByRowId],
  );

  /**
   * Every one of these was previously collapsed into "AI could not draft these right now", which
   * described an outage regardless of what actually happened. A server with no API key, a
   * sub-pillar the planner does not cover, and a genuine provider failure need three different
   * actions from whoever reads the message — so they now say three different things.
   */
  const noticeFor = (reasons: string[]) => {
    // A template needs no provider, so these three cannot describe it. They stay AI-only rather
    // than being softened into wording that fits both and helps neither.
    if (!fromTemplate) {
      if (reasons.includes('disabled')) {
        return 'AI drafting is turned off. Write the values yourself.';
      }
      if (reasons.includes('not_configured')) {
        return 'AI drafting is not set up. Write the values yourself.';
      }
      if (reasons.includes('nothing_to_plan')) {
        return 'AI drafting does not cover these rows. Write the values yourself.';
      }
    }
    if (reasons.includes('nothing_to_fix') || reasons.includes('not_fixable')) {
      return fromTemplate
        // Per-row reasons sit under each box and say which of these it was; this is the summary.
        ? 'Nothing was filled in. Each row says why.'
        : 'Nothing to draft from. Re-analyze, or write the values yourself.';
    }
    if (reasons.includes('nothing_to_plan')) {
      return 'These rows have no automatic values. Write them yourself.';
    }
    return fromTemplate
      ? 'Your template could not be applied. Nothing was filled in.'
      : 'AI could not draft these. Nothing was filled in.';
  };

  /**
   * Opens EMPTY, in manual mode. Nothing is written for the merchant until they ask.
   *
   * This used to pre-fill every box with the deterministic suggestion and then quietly call the
   * model for whatever was still blank. Both halves were wrong for the same reason: the merchant
   * never chose either. What they saw was a column of values they had not asked for — and for
   * short titles that value was the store name appended to their own title, which reads as a
   * recommendation while being pure boilerplate.
   *
   * Writing a value is now always a deliberate act: type it, or press the fill button.
   */
  useEffect(() => {
    setDrafts(Object.fromEntries(allRows.map((row) => [row.id, ''])));
    setIsGenerating(false);
  }, [allRows]);

  /** The explicit action: draft every selected row from the resources' own content. */
  const redraftWithAi = async () => {
    setFillMode('ai');
    setIsDrafting(true);
    setAiNotice(null);
    const { filled, ids, skips, model, reasons } = await draftWithAi(false, drafts);
    const count = Object.keys(filled).length;
    setAiCount(count);
    setAiModel(model);
    setProposalIds((existing) => ({ ...existing, ...ids }));
    // Replaced wholesale rather than merged: these describe THIS draft attempt, and carrying a
    // stale reason onto a row the model has since filled would be worse than showing nothing.
    setSkipReasons(skips);
    if (count > 0) setDrafts((existing) => ({ ...existing, ...filled }));
    else setAiNotice(noticeFor(reasons));
    setIsDrafting(false);
  };

  /** Back to typing: clears what the model wrote, so "manual" means manual. */
  const switchToManual = () => {
    setFillMode('manual');
    setAiNotice(null);
    setAiCount(0);
    setDrafts(Object.fromEntries(rows.map((row) => [row.id, ''])));
  };

  const reviews = rows.map((row) => {
    const value = drafts[row.id] ?? '';
    return { row, value, error: valueProblem(value, row.current?.value ?? '', bounds) };
  });
  const ready = reviews.filter((item) => !item.error);
  const needsReview = reviews.length - ready.length;

  const updateDraft = (id: string, value: string) => setDrafts((current) => ({ ...current, [id]: value }));

  /**
   * Rows Shopify can actually be asked to save.
   *
   * A row qualifies two ways, and BOTH matter: it was drafted by AI (so a proposal exists), or it
   * belongs to a real finding (so the server can create one from the merchant's own text). Gating
   * on the proposal alone made "write it yourself" a dead end — the value could be typed and
   * validated and then had nowhere to go, which is the opposite of what an editable preview is for.
   */
  const writable = ready.filter(
    ({ row }) => proposalIds[row.id] !== undefined || isPersistedFinding(findingIdByRowId[row.id]),
  );
  const applyErrorCount = Object.keys(applyErrors).length;

  /**
   * Writes the approved values to the merchant's real Shopify store.
   *
   * THIS USED TO BE A LOCAL STATE UPDATE. The button said "Apply N test fixes" and did exactly
   * that: it rewrote the rows on screen and nothing else. The storefront never changed, so the
   * next audit re-measured the same missing descriptions and the score never moved — which is
   * precisely what made the feature look broken.
   *
   * The table is now updated from what the SERVER confirmed, not from what was submitted. A row
   * Shopify rejected keeps its old value and shows the reason, because showing it as fixed would
   * be the same lie in a new place.
   *
   * SENT IN BATCHES, one after another: the server takes only so many in a request. A request that
   * fails stops the run, and what had already been saved stays saved and is reported as such.
   */
  const handleApply = async () => {
    if (writable.length === 0 || isApplying) return;
    setIsApplying(true);
    setApplyNotice(null);
    setApplyIncomplete(false);
    setApplyErrors({});

    // The EDITED text is sent, not the drafted text — the merchant's correction is the point of
    // an editable preview. The server re-checks it against the same bounds either way.
    const sending = writable.map(({ row, value }) => ({
      row,
      value: value.trim(),
      input: (proposalIds[row.id] !== undefined
        ? { proposalId: proposalIds[row.id]!, value: value.trim() }
        // No proposal yet — the server creates one from this text, anchored to the finding's
        // own evidence so the ref cannot point at a resource the audit never saw.
        : { findingId: Number(findingIdByRowId[row.id]), resourceRef: row.id, value: value.trim() }) as ApplyFixInput,
    }));
    const split = sending.length > APPLY_BATCH_SIZE;
    const results: ApplyFixResult[] = [];
    let reaudit: 'queued' | 'already-running' | 'not-needed' | 'failed' = 'not-needed';
    let stopped: string | null = null;
    let answered = 0;

    if (split) setSaveProgress({ done: 0, total: sending.length });
    while (answered < sending.length) {
      const batch = sending.slice(answered, answered + APPLY_BATCH_SIZE);
      try {
        const result = await applyFixes(batch.map((item) => item.input), split ? { reaudit: false } : {});
        results.push(...result.results);
        reaudit = result.reaudit;
        // The re-audit the save queued is followed like any analysis: the banner shows it, and the
        // page reloads its results when it finishes.
        if (result.reauditJobId) followAuditRun(result.reauditJobId);
      } catch (error) {
        stopped = error instanceof ApiError && [400, 403, 409, 429, 502].includes(error.status)
          ? error.message
          : 'Could not save to Shopify. Try again.';
        break;
      }
      answered += batch.length;
      if (split) setSaveProgress({ done: answered, total: sending.length });
    }

    // Matched by REF, not by proposal id: a manual fix has no id until the server creates one, so
    // the id alone could not identify which row an outcome belongs to.
    const byRef = new Map(results.map((entry) => [entry.resourceRef, entry]));
    const failures: Record<string, string> = {};
    const updates: AppliedUpdate[] = [];

    for (const { row, value } of sending) {
      const outcome = byRef.get(row.id);
      if (outcome?.status === 'applied') {
        updates.push({ id: row.id, before: row.current?.value ?? '', after: value, beforeStatus: row.status, status: 'Healthy' });
      } else if (outcome) {
        failures[row.id] = outcome.detail ?? 'Shopify did not accept this change.';
      }
    }
    if (split && updates.length > 0) reaudit = await analyseAfterSaving();

    setApplyErrors(failures);
    if (updates.length > 0) {
      onApply(updates);
      setApplied((earlier) => [...earlier, ...updates]);
      setSavedIds((earlier) => new Set([...earlier, ...updates.map((update) => update.id)]));
    }
    setSaveProgress(null);
    setIsApplying(false);

    // The re-audit is what actually moves the score, so it is stated rather than left implied —
    // a merchant who sees "12 saved" and an unchanged score would reasonably assume a bug.
    const after = reaudit === 'queued'
      ? ' Scores update after the new audit.'
      : reaudit === 'already-running'
        ? ' The running audit will pick these up.'
        : reaudit === 'failed'
          ? ' Press Re-analyze to update the scores.'
          : '';
    setAfterNote(after);
    const refused = sending.length - updates.length - (sending.length - answered);
    // The reasons are carried IN the notice rather than promised somewhere else on screen. Every
    // distinct reason is shown once — twenty rows refused for one missing scope is one sentence,
    // not twenty.
    const why = [...new Set(Object.values(failures))].join(' ');
    const parts = [
      updates.length === 0 ? 'Nothing was saved to Shopify.' : `Saved ${updates.length} change${updates.length === 1 ? '' : 's'} to Shopify.${after}`,
      refused > 0 ? `${refused} could not be saved. ${why}`.trim() : '',
      stopped ?? '',
      // An unanswered request may still have been carried out in part, so it is not called "not saved".
      stopped && answered < sending.length && updates.length > 0 ? `${sending.length - answered} were not confirmed as saved. Press Save to send them again.` : '',
    ];
    const incomplete = updates.length < sending.length;
    setApplyIncomplete(incomplete);
    setApplyNotice(parts.filter(Boolean).join(' '));
  };

  // There is no undo here: swapping values back in this table would leave the storefront changed.
  // The Fix Center's history undoes a save on the store itself.

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center" role="presentation">
      {/* Not closable while saving: closing would hide a run that is still writing to the store. */}
      <button type="button" className="absolute inset-0 cursor-default bg-surface-950/25" onClick={onClose} disabled={isApplying} aria-label="Close bulk fix review" />
      <section role="dialog" aria-modal="true" aria-labelledby="bulk-fix-title" className="relative flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-t-xl bg-surface-0 shadow-2xl sm:rounded-xl">
        <header className="flex items-start justify-between gap-3 border-b border-surface-200 px-4 py-2.5">
          <div>
            {/* The copy here described a sandbox because that is what this screen used to be. It
                now writes to the merchant's live store, so it says so BEFORE the button is
                pressed — "test mode" above a control that edits a real storefront is the most
                expensive kind of wrong wording. */}
            <h2 id="bulk-fix-title" className="text-[14px] font-semibold tracking-[-0.01em] text-surface-950">Review fixes</h2>
            <p className="mt-0.5 text-[11.5px] text-surface-500">Saving writes to your live store.</p>
          </div>
          <Button variant="ghost" onClick={onClose} disabled={isApplying} accessibilityLabel="Close review" icon="x" />
        </header>

        {isGenerating ? (
          <div className="flex min-h-40 flex-col items-center justify-center gap-2 text-[12.5px] text-surface-600">
            <Loader2 size={18} className="animate-spin text-brand-600" />
            Drafting…
          </div>
        ) : applied.length > 0 && !applyIncomplete && !isApplying ? (
          <div className="flex flex-col items-center justify-center gap-2 px-4 py-8 text-center">
            <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-viz-good/10 text-viz-good-ink" aria-hidden="true">
              <CheckCircle2 size={18} />
            </span>
            <h3 className="text-[13px] font-semibold text-surface-950">
              {applied.length} change{applied.length === 1 ? '' : 's'} saved to Shopify
            </h3>
            <p className="max-w-md text-[12px] leading-relaxed text-surface-600">
              Now live on your store.{afterNote} You can undo a change from the Fix Center history.
            </p>
            <div className="mt-1 flex flex-wrap justify-center gap-1.5">
              <Button variant="ghost" to="/fix-center?tab=history">Open fix history</Button>
              <Button variant="primary" onClick={onClose}>Done</Button>
            </div>
          </div>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-2.5 border-b border-surface-200 px-4 py-2 text-[11.5px]">
              <span className="font-semibold text-surface-800">{rows.length} to fix</span>
              {applied.length > 0 && <span className="font-semibold text-success-700">{applied.length} saved</span>}
              {leftOutCount > 0 && (
                <span className="text-surface-500" title="Rows the latest analysis found nothing wrong with have nothing to fix.">
                  {leftOutCount} healthy {leftOutCount === 1 ? 'row' : 'rows'} left out
                </span>
              )}
              <span className="text-success-700">{ready.length} ready</span>
              {needsReview > 0 && <span className="text-warning-700">{needsReview} need review</span>}
              {aiCount > 0 && (
                <span className="inline-flex items-center gap-1 text-brand-700">
                  <Sparkles size={11} aria-hidden="true" />
                  {aiCount} {words.filled}
                  {/* Named only when a model actually wrote them. A template value has no model,
                      and inventing one here would credit a vendor that was never called. */}
                  {!fromTemplate && aiModel ? ` · ${aiModel}` : ''}
                </span>
              )}

              {/* ── Two ways to fill these boxes, and the merchant picks ────
                  Manual is the default and writes nothing at all. AI drafts every selected row
                  from the resources' own content. Neither happens on its own: a value the
                  merchant did not ask for is not a recommendation, it is a surprise. */}
              <div className="ml-auto flex items-center gap-1.5">
                <div className="inline-flex gap-0.5 rounded-lg border border-surface-200/70 bg-surface-50 p-0.5" role="group" aria-label="How to fill the recommendations">
                  <button
                    type="button"
                    onClick={switchToManual}
                    aria-pressed={fillMode === 'manual'}
                    className={`cursor-pointer rounded-md px-2 py-0.5 text-[11.5px] font-medium transition-colors ${
                      fillMode === 'manual' ? 'bg-surface-0 text-surface-950 shadow-[0_1px_2px_var(--c-shadow-md)] ring-1 ring-surface-200' : 'text-surface-600 hover:text-surface-900'
                    }`}
                  >
                    Write manually
                  </button>
                  <button
                    type="button"
                    onClick={() => void redraftWithAi()}
                    aria-pressed={fillMode === 'ai'}
                    disabled={isDrafting}
                    className={`inline-flex cursor-pointer items-center gap-1 rounded-md px-2 py-0.5 text-[11.5px] font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-60 ${
                      fillMode === 'ai' ? 'bg-surface-0 text-brand-700 shadow-[0_1px_2px_var(--c-shadow-md)] ring-1 ring-surface-200' : 'text-surface-600 hover:text-surface-900'
                    }`}
                  >
                    {isDrafting
                      ? <Loader2 size={11} className="animate-spin motion-reduce:animate-none" aria-hidden="true" />
                      : <Sparkles size={11} aria-hidden="true" />}
                    {isDrafting
                      ? (draftProgress && draftProgress.total > 0 ? `${words.busy.replace('…', '')} ${draftProgress.done} of ${draftProgress.total}…` : words.busy)
                      : words.action}
                  </button>
                </div>

                {fillMode === 'ai' && aiCount > 0 && !isDrafting && (
                  <button
                    type="button"
                    onClick={() => void redraftWithAi()}
                    className="cursor-pointer rounded px-1.5 py-0.5 text-[11px] font-medium text-surface-500 transition-colors hover:text-brand-700"
                  >
                    {words.again}
                  </button>
                )}
              </div>
            </div>

            {/* Stated, not implied. An empty box with no explanation reads as a broken feature. */}
            {aiNotice && (
              <p className="flex items-start gap-1.5 border-b border-warning-100 bg-warning-50 px-4 py-2 text-[11.5px] leading-[1.45] text-warning-700">
                <AlertCircle size={12} className="mt-0.5 flex-shrink-0" aria-hidden="true" />
                {aiNotice}
              </p>
            )}
            <div className="overflow-y-auto px-4 py-2.5">
              <div className="space-y-2">
                {reviews.map(({ row, value, error }) => (
                  <article key={row.id} className="rounded-lg border border-surface-200 p-2.5">
                    <div className="flex flex-col gap-2.5 lg:flex-row lg:items-start">
                      <div className="min-w-0 flex-1">
                        {/* WHICH RESOURCE THIS BOX WILL CHANGE, said plainly and first.
                            It used to be a lone truncated URL. On meta descriptions that was the
                            ONLY identifier, because `current.value` there is the description —
                            which is empty on a store that has set none, so every row read
                            "No current value" under an unreadable URL. The name answers "what am
                            I editing?"; the path separates two products named alike. Both fall
                            back to the URL so an audit taken before these cells existed still
                            identifies its rows. */}
                        <p className="truncate text-[12px] font-semibold text-surface-900" title={String(row.cells.name ?? '')}>
                          {String(row.cells.name ?? row.cells.url ?? '')}
                        </p>
                        <p className="truncate font-mono text-[10.5px] text-surface-500" title={String(row.cells.url ?? '')}>
                          {String(row.cells.path ?? row.cells.url ?? '')}
                        </p>
                        <p className={`mt-1.5 ${fieldLabel}`}>Current value</p>
                        <p className="mt-0.5 text-[12px] leading-[1.5] text-surface-700">{row.current?.value || 'No current value'}</p>
                      </div>
                      <div className="min-w-0 flex-1">
                        <TextAreaField id={`bulk-fix-${row.id}`} label="Recommended value" rows={2} value={value} onChange={(next) => updateDraft(row.id, next)} />
                        <div className="mt-0.5 flex items-center justify-between gap-2 text-[10.5px]">
                          <span className={error ? 'text-warning-700' : 'text-success-700'}>{error ?? 'Ready to apply'}</span>
                          <span className="tabular-nums text-surface-400">{bounds ? `${value.length}/${bounds.maxLength}` : `${value.length} characters`}</span>
                        </div>
                        {/* WHY THIS ROW IS BLANK, on the row itself. "Recommendation is empty"
                            describes the box; it does not answer the only question the merchant
                            has, which is why the model filled four of five. The server sends a
                            per-resource reason and this is where it belongs — beside the empty box,
                            not buried in a banner about the batch. Shown only while the row is
                            still empty, so it disappears the moment they type. */}
                        {!value && skipReasons[row.id] && (
                          <p className="mt-1 text-[10.5px] leading-[1.4] text-surface-500">{skipReasons[row.id]}</p>
                        )}
                        {applyErrors[row.id] && (
                          <p className="mt-1 text-[10.5px] leading-[1.4] text-critical-700">{applyErrors[row.id]}</p>
                        )}
                      </div>
                    </div>
                  </article>
                ))}
              </div>
            </div>
            <footer className="flex flex-col-reverse gap-2 border-t border-surface-200 px-4 py-2.5 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex flex-col items-end gap-1.5 sm:ml-auto">
                {/* Says plainly what the button does. It used to read "Apply N test fixes" while
                    only rewriting the table — the wording was accurate and the behaviour was the
                    problem. Both are fixed: this writes to Shopify, and it says so. */}
                {applyNotice && (
                  <p role="status" className={`text-[11px] leading-[1.4] ${applyIncomplete || applyErrorCount > 0 ? 'text-critical-700' : 'text-success-700'}`}>
                    {applyNotice}
                  </p>
                )}
                {saveProgress && (
                  <div className="w-full sm:w-72">
                    <p className="text-right text-[11px] tabular-nums text-surface-600">Saving {saveProgress.done} of {saveProgress.total}. Keep this page open.</p>
                    <progress className="mt-0.5 h-1.5 w-full accent-brand-600" max={saveProgress.total} value={saveProgress.done} aria-label="Items saved to Shopify" />
                  </div>
                )}
                {writable.length > APPLY_BATCH_SIZE * APPLY_REQUESTS_PER_WINDOW && (
                  <p className="text-[11px] leading-[1.4] text-surface-500">
                    Up to {(APPLY_BATCH_SIZE * APPLY_REQUESTS_PER_WINDOW).toLocaleString()} can be saved every 15 minutes. Save the rest afterwards.
                  </p>
                )}
                {ready.length > writable.length && (
                  <p className="text-[11px] leading-[1.4] text-surface-500">
                    {ready.length - writable.length} row{ready.length - writable.length === 1 ? '' : 's'} can't be saved
                    here. Update {ready.length - writable.length === 1 ? 'it' : 'them'} in Shopify admin.
                  </p>
                )}
                <div className="flex justify-end gap-1.5">
                  <Button variant="secondary" onClick={onClose} disabled={isApplying}>{applied.length > 0 ? 'Close' : 'Cancel'}</Button>
                  <Button variant="primary" onClick={() => void handleApply()} disabled={writable.length === 0 || isApplying}>
                    {isApplying ? 'Saving to Shopify…' : `Save ${writable.length} to Shopify`}
                  </Button>
                </div>
              </div>
            </footer>
          </>
        )}
      </section>
    </div>
  );
}