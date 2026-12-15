import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useStore } from '../state/store';
import { Dialog } from './Dialog';
import { Notice, Pill } from './viz';
import { describeFailure } from '../state/backendSync';
import { applyFixesInBatches, fetchAiFixProposals, planAiFixes, type AiFixProposal, type ApplyAllResult, type ApplyFixInput } from '../data/findings.repository';
import { fetchFixTargetInfo, revertFix, type FixTargetInfo } from '../data/fixCenter.repository';
import { FIELD_LENGTHS, titleFieldBounds, valueProblem, type LengthBounds } from '../data/fixBounds';
import { applyHeadline, isOpenDraft, planProblem, reauditNote, resourceLabel, RESOURCE_WORD, rowOutcome, undoMessage } from './liveFixText';
import type { FixItem } from './FixDialog';
import type { DemoState } from '../state/types';

/** One finding a fix is run on, with the words the dialog needs for it. */
interface Target { findingId: number; subPillar: string; generator: 'ai' | 'template' | null; fieldLabel: string; issueTitle: string }

/** A draft the merchant is reviewing: whether it is included, and the exact text they will confirm. */
interface Row { proposal: AiFixProposal; target: Target; include: boolean; value: string }

type UndoState = { kind: 'working' } | { kind: 'done'; text: string } | { kind: 'error'; text: string };
type Phase = 'loading' | 'ready' | 'drafting' | 'saving' | 'saved';

export function targetsFor(state: Pick<DemoState, 'issueTypes' | 'results'>, items: FixItem[]): Target[] {
  const out = new Map<number, Target>();
  for (const item of items) {
    const issue = state.issueTypes.find((i) => i.id === item.issueId);
    const fix = state.results.find((r) => r.issueId === item.issueId)?.liveFix;
    if (!issue || !fix) continue;
    for (const findingId of fix.findingIds) {
      if (!out.has(findingId)) out.set(findingId, { findingId, subPillar: fix.subPillar, generator: fix.generator, fieldLabel: fix.fieldLabel, issueTitle: issue.title });
    }
  }
  return [...out.values()];
}

const boundsFor = (subPillar: string, suffixLength: number): LengthBounds | undefined => {
  const base = FIELD_LENGTHS[subPillar];
  return base && subPillar === 'title-tags' ? titleFieldBounds(base.minLength, base.maxLength, suffixLength) : base;
};

/**
 * The Fix dialog of a connected store. Nothing here is simulated: drafts come from the server (an AI request only when
 * the merchant asks for one), the merchant reviews and edits them, the save sends exactly the text they confirmed, and
 * every line of the result, and of an undo, is what the server answered for that item.
 */
export function LiveFixDialog({ items, onClose }: { items: FixItem[]; onClose: () => void }) {
  const { state, refreshLive } = useStore();
  const targets = useMemo(() => targetsFor(state, items), []); // eslint-disable-line react-hooks/exhaustive-deps -- fixed for the life of the dialog
  const [phase, setPhase] = useState<Phase>('loading');
  const [rows, setRows] = useState<Row[]>([]);
  const [info, setInfo] = useState<Map<string, FixTargetInfo>>(new Map());
  const [editing, setEditing] = useState<number | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [notes, setNotes] = useState<string[]>([]);
  const [saved, setSaved] = useState<{ result: ApplyAllResult; rows: Row[] } | null>(null);
  const [undo, setUndo] = useState<Record<number, UndoState>>({});
  const changed = useRef(false);

  const names = useMemo(() => new Map([...info.values()].flatMap((i) => [...i.names])), [info]);
  const suffixOf = (subPillar: string) => info.get(subPillar)?.titleSuffixLength ?? 0;

  const toRow = (proposal: AiFixProposal, target: Target): Row => ({ proposal, target, include: true, value: proposal.proposedValue });

  useEffect(() => {
    let alive = true;
    const subPillars = [...new Set(targets.map((t) => t.subPillar))];
    (async () => {
      const [drafts, infos] = await Promise.all([
        Promise.allSettled(targets.map((t) => fetchAiFixProposals(String(t.findingId)))),
        Promise.allSettled(subPillars.map((sp) => fetchFixTargetInfo(sp))),
      ]);
      if (!alive) return;
      const loaded: Row[] = [];
      let unread = 0;
      drafts.forEach((d, i) => {
        if (d.status === 'fulfilled') loaded.push(...d.value.filter(isOpenDraft).map((p) => toRow(p, targets[i])));
        else unread += 1;
      });
      setInfo(new Map(infos.flatMap((r, i): Array<[string, FixTargetInfo]> => (r.status === 'fulfilled' ? [[subPillars[i], r.value]] : []))));
      setRows(loaded);
      if (targets.length === 0) setProblem('Rankvora AI cannot write this check to your store, so there is nothing to fix here. Open the issue to see what to change by hand.');
      else if (unread === targets.length) setProblem('Your saved drafts could not be read from the server. You can still write new ones.');
      else if (unread > 0) setNotes(['Some saved drafts could not be read from the server.']);
      setPhase('ready');
    })();
    return () => { alive = false; };
  }, [targets]);

  /** Asks the server to draft for each finding. The AI request is made only here, when the merchant presses the button. */
  const draft = async () => {
    setPhase('drafting'); setProblem(null); setNotes([]); setEditing(null);
    let next = rows;
    const messages: string[] = [];
    let failure: string | null = null;
    for (const target of targets) {
      try {
        const result = await planAiFixes(String(target.findingId));
        const why = planProblem(result);
        if (why) { failure = failure ?? why; continue; }
        // The server returns every draft it now holds for the finding, so they replace this finding's earlier ones.
        next = [...next.filter((r) => r.target.findingId !== target.findingId), ...result.proposals.filter(isOpenDraft).map((p) => toRow(p, target))];
        for (const s of result.skipped) messages.push(`${RESOURCE_WORD[s.resourceType] ?? s.resourceType} ${s.resourceId}: ${s.reason}`);
      } catch (error) {
        failure = failure ?? describeFailure(error);
      }
    }
    setRows(next); setNotes(messages); setProblem(failure);
    setPhase('ready');
  };

  const included = rows.filter((r) => r.include);
  const problems = new Map(rows.map((r) => [r.proposal.id, r.include ? valueProblem(r.value, r.proposal.currentValue, boundsFor(r.target.subPillar, suffixOf(r.target.subPillar))) : null]));
  const ready = included.length > 0 && included.every((r) => !problems.get(r.proposal.id));

  const save = async () => {
    if (!ready) return;
    const confirmed = included;
    const fixes: ApplyFixInput[] = confirmed.map((r) => ({ proposalId: r.proposal.id, value: r.value.trim() }));
    setPhase('saving'); setProblem(null); setEditing(null);
    try {
      const result = await applyFixesInBatches(fixes);
      if (result.applied > 0) changed.current = true;
      setSaved({ result, rows: confirmed });
      setPhase('saved');
    } catch (error) {
      setProblem(`${describeFailure(error)} Rankvora could not confirm that anything was saved. Open History to see what, if anything, was.`);
      changed.current = true; // the server may have written before it failed; the app re-reads either way
      setPhase('ready');
    }
  };

  const undoOne = async (proposalId: number) => {
    setUndo((u) => ({ ...u, [proposalId]: { kind: 'working' } }));
    try {
      const r = await revertFix(proposalId);
      changed.current = true;
      setUndo((u) => ({ ...u, [proposalId]: { kind: 'done', text: [undoMessage(r), reauditNote(r.reaudit)].filter(Boolean).join(' ') } }));
    } catch (error) {
      setUndo((u) => ({ ...u, [proposalId]: { kind: 'error', text: `Not undone: ${describeFailure(error)}` } }));
    }
  };
  const appliedIds = saved ? saved.result.results.filter((r) => r.status === 'applied').map((r) => r.proposalId) : [];
  const undoable = appliedIds.filter((id) => !undo[id] || undo[id].kind === 'error');
  const undoAll = async () => { for (const id of undoable) await undoOne(id); };
  const undoing = Object.values(undo).some((u) => u.kind === 'working');

  const close = () => { if (phase === 'drafting' || phase === 'saving' || undoing) return; if (changed.current) refreshLive(); onClose(); };
  const titles = [...new Set(targets.map((t) => t.issueTitle))];
  const heading = titles.length === 1 ? titles[0] : titles.length ? `Fix ${titles.length} issues` : 'Fix';
  const ai = targets.some((t) => t.generator === 'ai');
  const fieldLabel = targets[0]?.fieldLabel.toLowerCase() ?? 'value';
  const busy = phase === 'drafting' || phase === 'saving';

  const footer = phase === 'saved'
    ? <><span className="rv-muted rv-dialog-note">{reauditNote(saved?.result.reaudit ?? 'not-needed') ?? ''}</span><s-button variant="primary" disabled={undoing} onClick={close}>Done</s-button></>
    : <>
      <span className="rv-muted rv-dialog-note">{phase === 'saving' ? 'Saving to your Shopify store…' : phase === 'drafting' ? (ai ? 'Asking the AI to write drafts…' : 'Building drafts from your template…') : rows.length ? 'Saving writes the values you see here to your Shopify store. You can undo right after.' : 'Nothing is saved until you review the drafts and press Save.'}</span>
      <s-button disabled={busy} onClick={close}>Cancel</s-button>
      <s-button variant="primary" disabled={!ready || busy} onClick={() => void save()}>{included.length ? `Save ${included.length} change${included.length === 1 ? '' : 's'}` : 'Nothing selected'}</s-button>
    </>;

  return (
    <Dialog open onClose={close} heading={heading} wide footer={footer}>
      {phase === 'loading' && <div className="rv-ai-step run" role="status"><span className="rv-ai-spin" aria-hidden="true" /><span>Reading your saved drafts…</span></div>}
      {problem && <Notice tone="critical" heading="Nothing was changed by this step"><s-paragraph>{problem}</s-paragraph></Notice>}
      {notes.length > 0 && <Notice tone="info" heading="Some items were not drafted"><s-unordered-list>{notes.slice(0, 8).map((n) => <s-list-item key={n}>{n}</s-list-item>)}</s-unordered-list>{notes.length > 8 && <s-paragraph>and {notes.length - 8} more.</s-paragraph>}</Notice>}

      {phase !== 'loading' && phase !== 'saved' && targets.length > 0 && (rows.length === 0 || phase === 'drafting') && (
        <div className={`rv-ai-step${phase === 'drafting' ? ' run' : ''}`} role="status">
          {phase === 'drafting'
            ? <><span className="rv-ai-spin" aria-hidden="true" /><b>{ai ? 'The AI is writing drafts…' : 'Building drafts from your template…'}</b></>
            : <><span className="rv-col" style={{ gap: 2, flex: 1 }}><b>No drafts yet</b><span className="rv-muted">{ai ? `Press the button and the AI writes a new ${fieldLabel} for the items this issue flagged. This sends one AI request. You review every draft before anything is saved.` : `Press the button and Rankvora AI builds the ${fieldLabel} for the items this issue flagged from your own template. You review every draft before anything is saved.`}</span></span><s-button variant="primary" icon="wand" onClick={() => void draft()}>{ai ? 'Write drafts with AI' : 'Build drafts'}</s-button></>}
        </div>
      )}

      {phase !== 'loading' && phase !== 'saved' && rows.length > 0 && (
        <div className="rv-col" style={{ gap: 8 }}>
          <div className="rv-row rv-between"><span className="rv-strong">What will change</span><span className="rv-row" style={{ gap: 10 }}><span className="rv-muted">{included.length} of {rows.length} selected</span>{phase === 'ready' && <button type="button" className="rv-linkbtn" onClick={() => void draft()}>{ai ? 'Write new drafts with AI (replaces these)' : 'Rebuild from my template (replaces these)'}</button>}</span></div>
          <ul className="rv-changes">
            {rows.map((r) => {
              const id = r.proposal.id; const bounds = boundsFor(r.target.subPillar, suffixOf(r.target.subPillar)); const bad = problems.get(id); const isEditing = editing === id;
              return (
                <li key={id} className={r.include ? '' : 'off'}>
                  <div className="rv-change-h">
                    <input type="checkbox" checked={r.include} disabled={busy} aria-label={`Include ${resourceLabel(r.proposal, names)}`} onChange={() => setRows((all) => all.map((x) => (x.proposal.id === id ? { ...x, include: !x.include } : x)))} />
                    <span className="rv-col rv-res" style={{ gap: 1 }}><span className="rv-strong">{resourceLabel(r.proposal, names)}</span><span className="rv-muted" style={{ fontSize: 12 }}>{r.target.fieldLabel}{r.proposal.status === 'failed' && r.proposal.statusDetail ? ` · last attempt failed: ${r.proposal.statusDetail}` : ''}</span></span>
                    {r.include && !busy && <s-button variant="tertiary" onClick={() => setEditing(isEditing ? null : id)} accessibilityLabel={`${isEditing ? 'Done editing' : 'Edit'} ${resourceLabel(r.proposal, names)}`}>{isEditing ? 'Done' : 'Edit'}</s-button>}
                  </div>
                  {r.include && (
                    <div className="rv-change">
                      <span className="rv-muted">Now</span><span className={r.proposal.currentValue ? 'rv-was' : 'rv-muted'}>{r.proposal.currentValue || 'Empty'}</span>
                      <span className="rv-muted">New</span>
                      {isEditing
                        ? <span className="rv-col" style={{ gap: 4 }}><textarea className="rv-input" rows={3} aria-label={`New ${r.target.fieldLabel} for ${resourceLabel(r.proposal, names)}`} value={r.value} onChange={(e) => setRows((all) => all.map((x) => (x.proposal.id === id ? { ...x, value: e.target.value } : x)))} /><span className="rv-row" style={{ gap: 6 }}><Pill tone={bad ? 'critical' : 'success'}>{r.value.trim().length}{bounds ? `/${bounds.maxLength}` : ''}</Pill>{bad && <span className="rv-muted">{bad}</span>}</span></span>
                        : <span>{r.value}{' '}{r.value !== r.proposal.proposedValue && <Pill tone="info">Edited</Pill>}{bad && <> <Pill tone="critical">{bad}</Pill></>}</span>}
                      {r.proposal.reason && <><span className="rv-muted">Why</span><span className="rv-muted">{r.proposal.reason}{r.proposal.model ? ` Written by ${r.proposal.model}.` : ''}</span></>}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {phase === 'saved' && saved && (() => {
        const head = applyHeadline(saved.result);
        const byProposal = new Map(saved.result.results.map((r) => [r.proposalId, r]));
        return (
          <div className="rv-col" style={{ gap: 12 }}>
            <Notice tone={head.tone} heading={head.text}>
              {saved.result.stoppedBecause && <s-paragraph>The rest was not sent: {saved.result.stoppedBecause}</s-paragraph>}
              {saved.result.applied > 0 && <s-paragraph>You can undo each saved change below. <Link to="/content/history" onClick={close}>See History</Link></s-paragraph>}
            </Notice>
            <ul className="rv-changes">
              {saved.rows.map((r) => {
                const outcome = rowOutcome(byProposal.get(r.proposal.id)); const u = undo[r.proposal.id];
                return (
                  <li key={r.proposal.id}>
                    <div className="rv-change-h">
                      <span className="rv-col rv-res" style={{ gap: 1 }}><span className="rv-strong">{resourceLabel(r.proposal, names)}</span><span className="rv-muted" style={{ fontSize: 12 }}>{r.target.fieldLabel}</span></span>
                      <Pill tone={outcome.tone}>{outcome.tone === 'success' ? 'Saved' : outcome.tone === 'critical' ? 'Not saved' : 'Skipped'}</Pill>
                      {outcome.tone === 'success' && (!u || u.kind === 'error') && <s-button variant="tertiary" onClick={() => void undoOne(r.proposal.id)} accessibilityLabel={`Undo ${resourceLabel(r.proposal, names)}`}>Undo</s-button>}
                      {u?.kind === 'working' && <s-spinner accessibilityLabel="Undoing" size="base" />}
                    </div>
                    <div className="rv-change">
                      <span className="rv-muted">Result</span><span>{u?.kind === 'done' ? u.text : u?.kind === 'error' ? u.text : outcome.text}</span>
                      {outcome.tone === 'success' && <><span className="rv-muted">Now</span><span>{r.value.trim()}</span></>}
                    </div>
                  </li>
                );
              })}
            </ul>
            {undoable.length > 1 && <div><s-button disabled={undoing} onClick={() => void undoAll()}>Undo all {undoable.length} saved changes</s-button></div>}
          </div>
        );
      })()}
    </Dialog>
  );
}
