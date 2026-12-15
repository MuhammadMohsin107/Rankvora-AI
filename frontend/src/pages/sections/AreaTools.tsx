import { useEffect, useMemo, useState } from 'react';
import { useStore } from '../../state/store';
import { areaConfig, areaMode, featureState, featureDefault, renderTemplate, SEPARATORS, type FeatureDef, type FeatureValue } from '../../state/rules';
import { tokenValues, aiTextFor } from '../../state/generators';
import { areaEligible } from '../../state/selectors';
import { Card, Pill, Notice } from '../../components/viz';
import { Dialog } from '../../components/Dialog';
import { OptionFields } from '../../components/OptionFields';
import { useToast } from '../../host/Toast';
import { NotConnectedNotice } from '../../components/NotConnected';
import { uid } from '../../fixtures/util';

type Draft = Record<string, FeatureValue>;
const NONE = 'Nothing yet';

/** One setting: switch, its rule (template or AI) and every option, all visible without an extra click. */
function Feature({ areaId, f, value, onChange, fixes }: { areaId: string; f: FeatureDef; value: FeatureValue; onChange: (patch: Partial<FeatureValue>) => void; fixes?: string[] }) {
  const { state } = useStore(); const toast = useToast();
  const sampleId = f.resource === 'product' ? state.products[0]?.id : f.resource === 'collection' ? state.collections[0]?.id : f.resource === 'article' ? state.articles.find((a) => a.status === 'published')?.id : f.resource === 'page' ? state.pages[0]?.id : undefined;
  const values = f.resource && sampleId ? tokenValues(state, f.resource, sampleId) : {};
  const limit = Number(value.options.max ?? f.limit ?? 0) || f.limit; const ai = value.options.source === 'ai';
  const field = areaId === 'title-tags' ? 'seoTitle' : 'seoDescription';
  const preview = !f.tokens ? '' : ai && f.resource && sampleId ? aiTextFor(state, field, f.resource, sampleId, limit ?? 160) ?? '' : renderTemplate(value.template, values, limit);
  const setOption = (id: string, v: string | boolean) => onChange({ options: { ...value.options, [id]: v } });
  return (
    <div className="rv-feature">
      <div className="rv-feature-h">
        <span className={`rv-chip ${value.on ? 'success' : 'neutral'}`}><s-icon type={f.icon as 'product'} size="small" /></span>
        <div className="rv-feature-t">
          <span className="rv-row" style={{ gap: 8 }}><span className="rv-strong" style={{ fontSize: 14 }}>{f.title}</span><Pill tone={value.on ? 'success' : 'neutral'}>{value.on ? 'On' : 'Off'}</Pill>{f.found && f.found !== NONE && value.on && <Pill tone="info">Replaces existing copy</Pill>}</span>
          <span className="rv-muted">{f.description}</span>
          {f.where && <span className="rv-meta"><span>Added to: <b>{f.where}</b></span><span>On your store now: <b>{value.on ? 'Rankvora' : f.found}</b></span></span>}
          {fixes && fixes.length > 0 && <span className="rv-muted">Fixes: {fixes.join('; ')}.</span>}
        </div>
        <s-switch label={`${f.title}: ${value.on ? 'on' : 'off'}`} labelAccessibilityVisibility="exclusive" checked={value.on} onChange={(e) => onChange({ on: e.currentTarget.checked })} />
      </div>
      {f.tokens && (
        <div className="rv-tpl">
          {ai ? <div className="rv-muted">AI writes a different line for each {f.resource === 'article' ? 'blog post' : f.resource}, from that page’s own details, in your brand voice and within the maximum length.</div> : (
            <div className="rv-tpl-box" role="group" aria-label={`${f.title} template`}>
              {value.template.map((part, i) => <span key={`${part}-${i}`} className={`rv-token${part.startsWith('{{') ? '' : ' sep'}`}>{part}<button type="button" aria-label={`Remove ${part}`} onClick={() => onChange({ template: value.template.filter((_, k) => k !== i) })}>×</button></span>)}
              {value.template.length === 0 && <span className="rv-muted">Add a variable to build the template.</span>}
              <span className="rv-tpl-add"><s-select label="Add to template" labelAccessibilityVisibility="exclusive" value="add" onChange={(e) => { const v = e.currentTarget.value; if (v && v !== 'add' && (v.startsWith('{{') || SEPARATORS.includes(v))) onChange({ template: [...value.template, v] }); e.currentTarget.value = 'add'; }}><s-option value="add">Add variable…</s-option>{f.tokens.map((t) => <s-option key={t} value={t}>{t}</s-option>)}{SEPARATORS.map((t) => <s-option key={t} value={t}>Separator “{t}”</s-option>)}</s-select></span>
            </div>
          )}
          <div className="rv-row" style={{ gap: 8, alignItems: 'baseline' }}><span className="rv-muted" style={{ fontSize: 12 }}>{ai ? 'Sample' : 'Preview'}</span><span style={{ minWidth: 0, overflowWrap: 'anywhere' }}>{preview || <span className="rv-muted">Nothing to show yet</span>}</span>{preview && limit ? <Pill tone={preview.length > limit ? 'critical' : 'success'}>{preview.length}/{limit}</Pill> : null}</div>
        </div>
      )}
      {f.options && <OptionFields defs={f.options} values={value.options} onChange={setOption} />}
      {f.example && <details className="rv-code"><summary>Show the code Rankvora adds</summary><pre className="rv-pre" tabIndex={0} aria-label={`${f.title} sample output`}>{f.example}</pre></details>}
      {f.action && <div className="rv-row"><s-button variant="tertiary" onClick={() => toast(f.action!.toast)}>{f.action.label}</s-button></div>}
    </div>
  );
}

/**
 * Settings for one area. Nothing is saved until Save is pressed. When a rule that was switched on covers pages that
 * are flagged right now, Save asks once how many it may fix, then writes them.
 */
export function AreaSettingsView({ areaId, inline }: { areaId: string; inline?: boolean }) {
  const { state, dispatch, isLive } = useStore(); const toast = useToast();
  const area = state.subAreas.find((a) => a.id === areaId)!; const cfg = useMemo(() => areaConfig(areaId, area.name), [areaId, area.name]); const mode = areaMode(areaId);
  const fixable = state.issueTypes.filter((i) => i.subArea === areaId && i.supportedAction !== 'none');
  // "Fix automatically" only makes sense where there is something Rankvora can change.
  const features = useMemo(() => cfg.features.filter((f) => !(f.id === 'auto' && f.prepares && fixable.length === 0)), [cfg, fixable.length]);
  const saved = useMemo<Draft>(() => Object.fromEntries(features.map((f) => [f.id, featureState(state, areaId, f)])), [state.areaSettings, areaId, features]); // eslint-disable-line react-hooks/exhaustive-deps
  const [draft, setDraft] = useState<Draft>(saved); const [confirm, setConfirm] = useState(false);
  // Keyed on the saved values themselves, so the draft resets after a save and never on a plain re-render.
  const savedKey = JSON.stringify(saved);
  useEffect(() => setDraft(JSON.parse(savedKey)), [savedKey]);
  const dirty = JSON.stringify(draft) !== savedKey;
  const patch = (id: string, p: Partial<FeatureValue>) => setDraft((d) => ({ ...d, [id]: { ...d[id], ...p } }));
  const willFix = useMemo(() => areaEligible({ ...state, areaSettings: { ...state.areaSettings, [areaId]: { features: draft } } }, areaId), [state, draft, areaId]);
  // A page flagged by two checks is fixed once, so it is counted once.
  const n = willFix.every((e) => e.ids) ? new Set(willFix.flatMap((e) => e.ids!)).size : willFix.reduce((a, e) => a + e.count, 0);
  const commit = (apply: boolean) => {
    const ref = uid('fix'); dispatch({ type: 'AREA_SAVE', areaId, features: draft, apply, ref }); setConfirm(false);
    if (apply && n) toast(`Settings saved. ${n} change${n === 1 ? '' : 's'} saved to your store.`, { action: { label: 'Undo changes', onAction: () => { dispatch({ type: 'UNDO_REF', ref }); toast('Changes undone. Your settings are still saved.'); } } });
    else toast('Settings saved');
  };
  const save = () => { if (n > 0) setConfirm(true); else commit(false); };
  const groups = [...new Set(features.map((f) => f.group ?? ''))];
  const list = (items: FeatureDef[]) => <div className="rv-features">{items.map((f) => <Feature key={f.id} areaId={areaId} f={f} value={draft[f.id] ?? featureDefault(f)} onChange={(p) => patch(f.id, p)} fixes={f.id === 'auto' ? fixable.map((i) => i.title.toLowerCase()) : undefined} />)}</div>;
  const onCount = features.filter((f) => (draft[f.id] ?? featureDefault(f)).on).length;
  return (
    <>
      <NotConnectedNotice>These settings and the rules that fix pages automatically are not connected to your store yet, so changes made here are not saved and nothing is applied to your store.</NotConnectedNotice>
      {mode === 'settings' && <Notice tone="info" heading="Rankvora manages this for your storefront"><s-paragraph>Every type you switch on is added to your storefront by Rankvora. If your theme or another app already adds the same type, Rankvora’s copy takes its place, so each page carries one clean version and you manage all of it here.</s-paragraph></Notice>}
      {groups.map((g) => <Card key={g || 'all'} title={g || (inline ? 'Settings' : `${area.name} settings`)} subtitle={g ? undefined : cfg.intro}>{list(features.filter((f) => (f.group ?? '') === g))}</Card>)}
      <div className={`rv-savebar${dirty ? ' dirty' : ''}`} role="group" aria-label="Save settings">
        <span className="rv-muted">{dirty ? 'You have unsaved changes.' : `All changes saved. ${onCount} of ${features.length} on.`}</span>
        <span className="rv-row">
          <s-button variant="tertiary" onClick={() => setDraft(Object.fromEntries(features.map((f) => [f.id, featureDefault(f)])))}>Restore defaults</s-button>
          <s-button disabled={!dirty} onClick={() => setDraft(saved)}>Discard</s-button>
          <s-button variant="primary" disabled={!dirty || isLive} onClick={save}>Save</s-button>
        </span>
      </div>
      {!inline && <Card title="Frequently asked questions"><div className="rv-faq">{cfg.faq.map(([q, a]) => <details key={q}><summary>{q}<s-icon type="chevron-down" size="small" /></summary><div>{a}</div></details>)}</div></Card>}
      <Dialog open={confirm} onClose={() => setConfirm(false)} heading={`Save and fix ${n} item${n === 1 ? '' : 's'}?`} footer={<>
        <s-button onClick={() => setConfirm(false)}>Cancel</s-button>
        <s-button onClick={() => commit(false)}>Save settings only</s-button>
        <s-button variant="primary" onClick={() => commit(true)}>Save and fix {n}</s-button>
      </>}>
        <p style={{ margin: 0 }}>The rules you switched on cover pages that are flagged right now:</p>
        <ul className="rv-list">{willFix.map((e) => { const issue = state.issueTypes.find((i) => i.id === e.issueId); return <li key={e.issueId}><span>{issue?.title}</span><Pill>{e.count}</Pill></li>; })}</ul>
        <p style={{ margin: 0 }} className="rv-muted">“Save and fix” writes the new values to your Shopify store straight away, and you can undo right after. {state.permissions.mode === 'autopilot' ? 'In Autopilot, these rules also run after every audit.' : 'In Audit only mode, rules run when you save or fix; nothing else changes by itself.'}</p>
      </Dialog>
    </>
  );
}
