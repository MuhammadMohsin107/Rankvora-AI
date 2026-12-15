import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useStore } from '../state/store';
import { buildChangeLines, fixText } from '../state/generators';
import { areaConfig, featureState, AI_AREAS } from '../state/rules';
import { areaHref } from '../routes';
import { useToast } from '../host/Toast';
import { Dialog } from './Dialog';
import { LiveFixDialog } from './LiveFixDialog';
import { ResourceThumb } from './ResourceThumb';
import { Pill } from './viz';
import { uid } from '../fixtures/util';
import type { ChangeLine } from '../state/types';

export interface FixItem { issueId: string; resourceIds?: string[] }
const limitOf = (field: string) => (field === 'seoTitle' ? 60 : field === 'seoDescription' ? 160 : field === 'imageAlt' ? 125 : 0);
const aiAreaOf = (field: string) => (field === 'seoTitle' ? 'title-tags' : field === 'seoDescription' ? 'meta-descriptions' : null);
const keyOf = (l: ChangeLine) => `${l.resourceId}:${l.field}`;
const SHOWN = 50;

/**
 * The one confirmation step before a fix is saved. It lists every item with its value now and its new value, lets the
 * merchant untick or edit any of them, and, where AI is offered, makes the rewrite an explicit step that has to be
 * run before anything can be saved. The toast that follows offers Undo.
 */
export function FixDialog({ items, onClose }: { items: FixItem[] | null; onClose: () => void }) {
  const { isLive } = useStore();
  if (!items) return null;
  const key = items.map((i) => i.issueId + (i.resourceIds?.join(',') ?? 'all')).join('|');
  // A connected store never runs the demo's simulated rewrite: drafts, saving and undo all go to the server.
  return isLive ? <LiveFixDialog key={key} items={items} onClose={onClose} /> : <FixDialogBody key={key} items={items} onClose={onClose} />;
}

function FixDialogBody({ items, onClose }: { items: FixItem[]; onClose: () => void }) {
  const { state, dispatch } = useStore(); const toast = useToast(); const navigate = useNavigate();
  const issues = items.map((it) => ({ it, issue: state.issueTypes.find((x) => x.id === it.issueId), result: state.results.find((x) => x.issueId === it.issueId) })).filter((x) => x.issue && x.result);
  // New values from the merchant's own settings. Lines are fixed for the life of the dialog.
  const prepared = useMemo(() => issues.map((x) => ({ issueId: x.issue!.id, ...buildChangeLines(state, x.issue!, x.result!, x.it.resourceIds, 'rule') })), [items]); // eslint-disable-line react-hooks/exhaustive-deps
  const lines = useMemo(() => prepared.flatMap((p) => p.lines), [prepared]);
  const aiLines = lines.filter((l) => aiAreaOf(l.field)); const aiArea = aiLines.length ? issues.map((x) => x.issue!.subArea).find((a) => AI_AREAS.includes(a)) ?? aiAreaOf(aiLines[0].field)! : null;
  const feature = aiArea ? areaConfig(aiArea).features.find((f) => f.resource === aiLines[0]?.resourceType) : undefined;
  const savedAi = !!(aiArea && feature && featureState(state, aiArea, feature).options.source === 'ai');
  const [source, setSource] = useState<'rule' | 'ai'>(savedAi ? 'ai' : 'rule');
  const [skip, setSkip] = useState<Set<string>>(new Set()); const [edits, setEdits] = useState<Record<string, string>>({}); const [editing, setEditing] = useState<string | null>(null);
  // AI rewrite: nothing is written until the merchant runs it; then lines fill in one after another.
  const [ai, setAi] = useState<Record<string, string>>({}); const [run, setRun] = useState<{ queue: string[]; variant: number } | null>(null); const [variant, setVariant] = useState(0);
  const pending = source === 'ai' ? aiLines.filter((l) => !skip.has(keyOf(l)) && ai[keyOf(l)] === undefined) : [];
  const running = run !== null; const written = aiLines.filter((l) => ai[keyOf(l)] !== undefined).length;
  useEffect(() => {
    if (!run) return; if (!run.queue.length) { setRun(null); return; }
    const step = Math.max(1, Math.ceil(aiLines.length / 14));
    const id = window.setTimeout(() => {
      const batch = run.queue.slice(0, step); const add: Record<string, string> = {};
      batch.forEach((k) => { const l = aiLines.find((x) => keyOf(x) === k); if (l) add[k] = fixText(state, aiAreaOf(l.field)!, l.resourceType, l.resourceId, 'ai', run.variant) ?? l.after; });
      setAi((a) => ({ ...a, ...add })); setRun({ queue: run.queue.slice(step), variant: run.variant });
    }, 260);
    return () => window.clearTimeout(id);
  }, [run]); // eslint-disable-line react-hooks/exhaustive-deps
  const startAi = (again: boolean) => { const v = again ? variant + 1 : variant; if (again) { setVariant(v); setAi({}); setEdits((e) => Object.fromEntries(Object.entries(e).filter(([k]) => !aiLines.some((l) => keyOf(l) === k)))); } setRun({ queue: aiLines.filter((l) => !skip.has(keyOf(l))).map(keyOf), variant: v }); };
  const valueOf = (l: ChangeLine): string | null => { const k = keyOf(l); if (edits[k] !== undefined) return edits[k]; if (source === 'ai' && aiAreaOf(l.field)) return ai[k] ?? null; return l.after; };
  const kept = lines.filter((l) => !skip.has(keyOf(l))); const n = kept.length; const single = lines.length === 1;
  const ready = n > 0 && !running && pending.length === 0 && kept.every((l) => (valueOf(l) ?? '').trim());
  const fieldWord = aiLines[0]?.field === 'seoTitle' ? 'meta title' : 'meta description'; const template = aiArea && feature ? featureState(state, aiArea, feature).template.join(' ') : '';
  const heading = prepared.length === 1 && prepared[0].title ? prepared[0].title : `Fix ${lines.length} item${lines.length === 1 ? '' : 's'}`;
  const toggle = (k: string) => setSkip((s0) => { const s1 = new Set(s0); if (s1.has(k)) s1.delete(k); else s1.add(k); return s1; });
  const save = () => {
    if (!ready) return; const ref = uid('fix'); const overrides: Record<string, string> = {}; kept.forEach((l) => { overrides[keyOf(l)] = (valueOf(l) ?? l.after).trim(); });
    // Pages can be unticked one by one; store-level lines (redirect lists) always go together.
    const next = prepared.map((p) => ({ issueId: p.issueId, resourceIds: [...new Set(p.lines.filter((l) => !skip.has(keyOf(l))).map((l) => l.resourceId))], any: p.lines.some((l) => !skip.has(keyOf(l))) })).filter((p) => p.any).map(({ issueId, resourceIds }) => ({ issueId, resourceIds }));
    dispatch({ type: 'FIX_NOW', items: next, source: source === 'ai' && aiLines.length ? 'ai' : 'rule', overrides, ref });
    toast(`${n} change${n === 1 ? '' : 's'} saved to your store`, { action: { label: 'Undo', onAction: () => { dispatch({ type: 'UNDO_REF', ref }); toast('Change undone. Previous values restored.'); } } });
    onClose();
  };
  const changeTemplate = () => { onClose(); navigate(`${areaHref(aiArea!)}?view=settings`); };
  return (
    <Dialog open onClose={onClose} heading={heading} wide footer={<>
      <span className="rv-muted rv-dialog-note">{running ? `AI is writing: ${written} of ${aiLines.length - aiLines.filter((l) => skip.has(keyOf(l))).length} done.` : pending.length ? 'Run the AI rewrite first. Nothing is saved until you press Save.' : 'Saving writes these values to your Shopify store straight away. You can undo right after.'}</span>
      <s-button onClick={onClose}>Cancel</s-button>
      <s-button variant="primary" disabled={!ready} onClick={save}>{n ? `Save ${n} change${n === 1 ? '' : 's'}` : 'Nothing selected'}</s-button>
    </>}>
      {aiArea && (
        <fieldset className="rv-choice">
          <legend>How should the new text be written?</legend>
          <label className={source === 'rule' ? 'on' : ''}><input type="radio" name="fix-source" checked={source === 'rule'} disabled={running} onChange={() => { setSource('rule'); setEditing(null); }} /><span><b>Use my settings</b><span className="rv-muted">{template ? <>Written from your template: {template}. </> : 'Written from the template saved in Settings. '}<button type="button" className="rv-linkbtn" onClick={changeTemplate}>Change template</button></span></span></label>
          <label className={source === 'ai' ? 'on' : ''}><input type="radio" name="fix-source" checked={source === 'ai'} disabled={running} onChange={() => { setSource('ai'); setEditing(null); }} /><span><b>Rewrite with AI</b><span className="rv-muted">AI writes a different {fieldWord} for each page from that page’s own details, within your length limit.</span></span></label>
        </fieldset>
      )}
      {source === 'ai' && aiLines.length > 0 && (
        <div className={`rv-ai-step${running ? ' run' : pending.length ? '' : ' done'}`} role="status">
          {running ? (<><span className="rv-ai-spin" aria-hidden="true" /><span className="rv-col" style={{ gap: 6, flex: 1 }}><b>AI is writing {written + 1 > aiLines.length ? aiLines.length : written + 1} of {aiLines.length}…</b><span className="rv-ai-bar" aria-hidden="true"><i style={{ width: `${Math.round((written / aiLines.length) * 100)}%` }} /></span></span></>)
            : pending.length ? (<><span className="rv-col" style={{ gap: 2, flex: 1 }}><b>Nothing has been rewritten yet</b><span className="rv-muted">Press the button and AI writes {pending.length === 1 ? `a new ${fieldWord}` : `${pending.length} new ${fieldWord}s`}. You check {pending.length === 1 ? 'it' : 'them'} before anything is saved.</span></span><s-button variant="primary" icon="wand" onClick={() => startAi(false)}>Rewrite {pending.length} with AI</s-button></>)
            : (<><span className="rv-col" style={{ gap: 2, flex: 1 }}><b>AI wrote {written} new {fieldWord}{written === 1 ? '' : 's'}</b><span className="rv-muted">Check them below. Edit any line, untick what you do not want, then save. Sample text in this preview; no AI service is called.</span></span><s-button icon="refresh" onClick={() => startAi(true)}>Rewrite again</s-button></>)}
        </div>
      )}
      {lines.length === 0 ? <div className="rv-empty">Nothing here can be changed automatically. Open the issue to see what to change by hand.</div> : (
        <div className="rv-col" style={{ gap: 8 }}>
          <div className="rv-row rv-between"><span className="rv-strong">What will change</span>{!single && <span className="rv-row" style={{ gap: 10 }}><span className="rv-muted">{n} of {lines.length} selected</span><button type="button" className="rv-linkbtn" onClick={() => setSkip(n === lines.length ? new Set(lines.filter((l) => l.resourceType !== 'store').map(keyOf)) : new Set())}>{n === lines.length ? 'Untick all' : 'Tick all'}</button></span>}</div>
          <ul className="rv-changes">
            {lines.slice(0, SHOWN).map((l) => { const k = keyOf(l); const lim = limitOf(l.field); const on = !skip.has(k); const value = valueOf(l); const isEditing = editing === k || (single && lim > 0 && value !== null); const canEdit = lim > 0 && value !== null && on && !running; const lockable = l.resourceType !== 'store';
              return (
                <li key={k} className={on ? '' : 'off'}>
                  <div className="rv-change-h">
                    {!single && <input type="checkbox" checked={on} disabled={!lockable || running} aria-label={`Include ${l.resourceTitle}`} onChange={() => toggle(k)} />}
                    <span className="rv-res">{['product', 'collection', 'article'].includes(l.resourceType) && <ResourceThumb type={l.resourceType} id={l.resourceId} />}<span className="rv-col" style={{ gap: 1 }}><span className="rv-strong">{l.resourceTitle}</span><span className="rv-muted" style={{ fontSize: 12 }}>{l.fieldLabel ?? l.field}</span></span></span>
                    {!single && canEdit && <s-button variant="tertiary" onClick={() => setEditing(isEditing ? null : k)} accessibilityLabel={`${isEditing ? 'Done editing' : 'Edit'} ${l.resourceTitle}`}>{isEditing ? 'Done' : 'Edit'}</s-button>}
                  </div>
                  {on && (
                    <div className="rv-change">
                      <span className="rv-muted">Now</span><span className={l.before ? 'rv-was' : 'rv-muted'}>{l.before || 'Empty'}</span>
                      <span className="rv-muted">New</span>
                      {value === null ? <span className="rv-muted rv-ai-wait">{running ? <><span className="rv-ai-spin sm" aria-hidden="true" />Writing…</> : 'Waiting for the AI rewrite'}</span>
                        : isEditing ? <span className="rv-col" style={{ gap: 4 }}><textarea className="rv-input" rows={l.field === 'seoDescription' ? 3 : 2} aria-label={`New ${l.fieldLabel ?? 'value'} for ${l.resourceTitle}`} value={value} onChange={(e) => setEdits((x) => ({ ...x, [k]: e.target.value }))} /><span><Pill tone={value.length > lim || !value.trim() ? 'critical' : 'success'}>{value.length}/{lim}</Pill></span></span>
                        : <span>{value}{lim ? <> <Pill tone={value.length > lim ? 'critical' : 'success'}>{value.length}/{lim}</Pill></> : null}{edits[k] !== undefined && <> <Pill tone="info">Edited</Pill></>}</span>}
                    </div>
                  )}
                </li>
              ); })}
          </ul>
          {lines.length > SHOWN && <span className="rv-muted">and {lines.length - SHOWN} more, written the same way.</span>}
        </div>
      )}
    </Dialog>
  );
}
