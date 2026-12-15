import { useMemo, useState } from 'react';
import { SRC } from '../../state/sources';
import { useStore } from '../../state/store';
import { findings, resourceHref } from '../../state/selectors';
import { resourceOf, aiAnswerFor } from '../../state/generators';
import { Card, Tabs } from '../../components/viz';
import { ListTable } from '../../components/table';
import { ResourceCell } from '../../components/ResourceThumb';
import { Dialog } from '../../components/Dialog';
import { FindingsList } from './shared';
import { useToast } from '../../host/Toast';
import type { QaItem, ResourceType } from '../../state/types';

type Kind = QaItem['resourceType'];
const KINDS: [Exclude<Kind, ''>, string, string][] = [['product', 'Products', 'Product'], ['collection', 'Collections', 'Collection'], ['page', 'Pages', 'Page'], ['article', 'Articles', 'Blog post']];
const statusOf = (q: QaItem): ['critical' | 'warning' | 'success', string] => (!q.answer ? ['critical', 'Needs an answer'] : q.onPage ? ['success', 'Live on page'] : ['warning', q.resourceId ? 'Not on the page' : 'No page yet']);
interface Form { id?: string; question: string; answer: string; resourceType: Kind; resourceId: string; onPage: boolean; source?: QaItem['source'] }
const blank = (kind: Kind): Form => ({ question: '', answer: '', resourceType: kind, resourceId: '', onPage: true });

/**
 * Questions & answers: every customer question, the answer Rankvora holds for it and the page it sits on.
 * Add or edit in one dialog; "Show on the page" publishes it as a question-and-answer block with FAQ markup.
 */
export function Questions() {
  const { isLive } = useStore();
  return isLive ? <LiveQuestions /> : <DemoQuestions />;
}

/** A connected store has no stored questions and answers yet: nothing to list, and no control that would only be refused. */
function LiveQuestions() {
  const { state } = useStore();
  return (
    <>
      <Card source="Your store" title="Questions & answers" subtitle="The questions your customers ask, the answer for each and the page it is shown on.">
        <div className="rv-empty">Saving questions and answers is not connected to your Shopify store yet, so this list is empty and cannot be edited. Rankvora does not invent questions or answers for you. To measure whether assistants name your store for a real shopper question, add it under AI visibility.<div style={{ marginTop: 12 }}><s-button href="/ai/visibility">Open AI visibility</s-button></div></div>
      </Card>
      <Card source={SRC.audit} title="Answer findings" subtitle="Unanswered questions, missing FAQ markup and buried answers"><FindingsList items={findings(state, { subArea: 'answerable-qa' })} /></Card>
    </>
  );
}

function DemoQuestions() {
  const { state, dispatch } = useStore(); const toast = useToast();
  const [kind, setKind] = useState<'all' | Exclude<Kind, ''>>('all'); const [form, setForm] = useState<Form | null>(null); const [error, setError] = useState(''); const [remove, setRemove] = useState<string[] | null>(null);
  // What needs work comes first: no answer, then answered but not on a page, then live.
  const rank = (q: QaItem) => (!q.answer ? 0 : q.onPage ? 2 : 1);
  const rows = useMemo(() => (kind === 'all' ? state.qa : state.qa.filter((q) => q.resourceType === kind)).map((q, i) => ({ q, i })).sort((a, b) => rank(a.q) - rank(b.q) || a.i - b.i).map((x) => x.q), [state.qa, kind]);
  const count = (k: string) => (k === 'all' ? state.qa.length : state.qa.filter((q) => q.resourceType === k).length);
  const rate = (question: string) => { const p = state.prompts.find((x) => x.question === question); return !p ? 'Not tracked' : p.runs >= 5 && p.trend.length ? `${p.trend[p.trend.length - 1].mentionRate}%` : 'Measuring'; };
  // Pages offered for the chosen type. Products are many, so the list is the first 60 by name plus the one already chosen.
  const options = (type: Kind, current: string): [string, string][] => { const list: [string, string][] = type === 'product' ? [...state.products].sort((a, b) => a.title.localeCompare(b.title)).slice(0, 60).map((p) => [p.id, p.title]) : type === 'collection' ? state.collections.map((c) => [c.id, c.title]) : type === 'page' ? state.pages.map((p) => [p.id, p.title]) : type === 'article' ? state.articles.filter((a) => a.status === 'published').map((a) => [a.id, a.title]) : []; if (current && !list.some(([id]) => id === current)) { const r = resourceOf(state, current); if (r) list.unshift([current, r.title]); } return list; };
  const edit = (q: QaItem) => { setError(''); setForm({ id: q.id, question: q.question, answer: q.answer, resourceType: q.resourceType, resourceId: q.resourceId, onPage: q.onPage || !q.answer, source: q.source }); };
  const set = (patch: Partial<Form>) => { setForm((f) => (f ? { ...f, ...patch } : f)); setError(''); };
  const save = () => {
    if (!form) return; const question = form.question.trim();
    if (question.length < 8) { setError('Write the question the way a customer would ask it.'); return; }
    if (state.qa.some((q) => q.id !== form.id && q.question.toLowerCase() === question.toLowerCase())) { setError('This question is already on the list.'); return; }
    if (form.onPage && form.answer.trim() && !form.resourceId) { setError('Choose the page to show it on, or switch off “Show on the page”.'); return; }
    dispatch({ type: 'QA_SAVE', item: { ...form, question, resourceId: form.resourceType ? form.resourceId : '' } });
    toast(form.id ? 'Question saved' : form.onPage && form.answer.trim() ? 'Question added and shown on the page' : 'Question added'); setForm(null);
  };
  const words = form ? (form.answer.trim() ? form.answer.trim().split(/\s+/).length : 0) : 0;
  return (
    <>
      <Card source={'Google Search Console queries, your store content and questions you add'} title="Questions & answers" subtitle="The questions your customers ask, the answer for each and the page it is shown on. Assistants quote pages that answer the question directly." actions={<s-button variant="primary" icon="plus" onClick={() => { setError(''); setForm(blank(kind === 'all' ? '' : kind)); }}>Add question</s-button>} flush>
        <div style={{ padding: '0 14px 4px' }}><Tabs inCard label="Questions by page type" active={kind} onChange={(id) => setKind(id as typeof kind)} tabs={[{ id: 'all', label: 'All', count: count('all') }, ...KINDS.map(([id, label]) => ({ id, label, count: count(id) }))]} /></div>
        <ListTable<QaItem> key={kind} rows={rows} getId={(q) => q.id} noun="questions" exportName="questions-and-answers" pageSize={8} search={(q) => `${q.question} ${q.answer}`} placeholder="Search questions and answers"
          emptyHeading={kind === 'all' ? 'No questions yet' : `No questions for ${KINDS.find((k) => k[0] === kind)![1].toLowerCase()} yet`} emptyBody="Add the first one with Add question."
          bulkActions={[
            { label: 'Show on page', onAction: (ids, clear) => { const ok = state.qa.filter((q) => ids.includes(q.id) && q.answer && q.resourceId).length; dispatch({ type: 'QA_SHOW', ids, onPage: true }); toast(ok ? `${ok} shown on ${ok === 1 ? 'its page' : 'their pages'}` : 'A question needs an answer and a page before it can be shown.'); clear(); } },
            { label: 'Hide from page', onAction: (ids, clear) => { dispatch({ type: 'QA_SHOW', ids, onPage: false }); toast('Hidden from the page. The answers are kept here.'); clear(); } },
            { label: 'Write answers with AI', icon: 'wand', onAction: (ids, clear) => { const n = state.qa.filter((q) => ids.includes(q.id) && !q.answer).length; dispatch({ type: 'QA_AI', ids }); toast(n ? 'AI wrote an answer wherever your store states the facts. Check them, then show them on the page.' : 'The selected questions already have an answer.'); clear(); } },
            { label: 'Track with assistants', onAction: (ids, clear) => { const fresh = state.qa.filter((q) => ids.includes(q.id) && !state.prompts.some((p) => p.question === q.question)); fresh.forEach((q) => dispatch({ type: 'PROMPT_ADD', question: q.question, brand: state.store.name })); toast(fresh.length ? `${fresh.length} question${fresh.length === 1 ? '' : 's'} now tracked in AI visibility` : 'Already tracked'); clear(); } },
            { label: 'Delete', tone: 'critical', onAction: (ids, clear) => { setRemove(ids); clear(); } },
          ]}
          columns={[
            { key: 'q', title: 'Question and answer', listSlot: 'primary', text: (q) => q.question, render: (q) => <span className="rv-col rv-qa-cell" style={{ gap: 2 }}><span className="rv-strong">{q.question}</span><span className="rv-muted" style={{ fontSize: 12.5 }}>{q.answer ? (q.answer.length > 96 ? `${q.answer.slice(0, 95)}…` : q.answer) : 'No answer yet'}</span></span> },
            { key: 'page', title: 'Page', listSlot: 'secondary', text: (q) => resourceOf(state, q.resourceId)?.title ?? 'No page', render: (q) => { const r = q.resourceId ? resourceOf(state, q.resourceId) : null; return r ? <ResourceCell type={r.type} id={q.resourceId} sub={KINDS.find((k) => k[0] === r.type)?.[2]}><s-link href={resourceHref(r.type as ResourceType, q.resourceId)}>{r.title}</s-link></ResourceCell> : <s-text color="subdued">No page yet</s-text>; } },
            { key: 'status', title: 'Status', listSlot: 'inline', text: (q) => statusOf(q)[1], render: (q) => { const [tone, label] = statusOf(q); return <s-badge tone={tone}>{label}</s-badge>; } },
            { key: 'rate', title: 'Assistants mention you', listSlot: 'labeled', text: (q) => rate(q.question), render: (q) => rate(q.question) },
            { key: 'action', title: 'Action', listSlot: 'inline', text: () => 'Edit', render: (q) => <s-button onClick={() => edit(q)} accessibilityLabel={`Edit ${q.question}`}>{q.answer ? 'Edit' : 'Add answer'}</s-button> },
          ]} />
      </Card>
      <Card source={SRC.audit} title="Answer findings" subtitle="Unanswered questions, missing FAQ markup and buried answers"><FindingsList items={findings(state, { subArea: 'answerable-qa' })} /></Card>

      <Dialog open={form !== null} onClose={() => setForm(null)} wide heading={form?.id ? 'Edit question' : 'Add question'} footer={<>
        {form?.id && <span className="rv-dialog-note"><s-button variant="tertiary" tone="critical" onClick={() => { setRemove([form.id!]); setForm(null); }}>Delete</s-button></span>}
        <s-button onClick={() => setForm(null)}>Cancel</s-button><s-button variant="primary" onClick={save}>Save</s-button>
      </>}>
        {form && (<>
          {error && <div className="ob-error" role="alert">{error}</div>}
          <s-text-field label="Question" placeholder="For example: Do you deliver to Canada?" value={form.question} details="Write it the way a customer would type or say it." onInput={(e) => set({ question: e.currentTarget.value })} />
          <div className="rv-grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 220px), 1fr))', alignItems: 'start' }}>
            <s-select label="Belongs to" value={form.resourceType || 'none'} onChange={(e) => { const v = e.currentTarget.value; set({ resourceType: (v === 'none' ? '' : v) as Kind, resourceId: '' }); }}><s-option value="none">No page yet</s-option>{KINDS.map(([id, , one]) => <s-option key={id} value={id}>{one}</s-option>)}</s-select>
            {form.resourceType && <s-select key={form.resourceType} label={KINDS.find((k) => k[0] === form.resourceType)![2]} value={form.resourceId || 'none'} onChange={(e) => set({ resourceId: e.currentTarget.value === 'none' ? '' : e.currentTarget.value })}><s-option value="none">Choose…</s-option>{options(form.resourceType, form.resourceId).map(([id, title]) => <s-option key={id} value={id}>{title}</s-option>)}</s-select>}
          </div>
          <div className="rv-field">
            <label className="rv-col" style={{ gap: 4 }}><span style={{ fontSize: 13 }}>Answer</span><textarea className="rv-input" rows={4} value={form.answer} placeholder="Start with the direct answer, then one supporting fact." onChange={(e) => set({ answer: e.target.value })} /></label>
            <div className="rv-field-foot"><span className="rv-muted" style={{ fontSize: 12 }}>{words} word{words === 1 ? '' : 's'}. 20 to 60 is the easiest length for an assistant to quote.</span><s-button variant="tertiary" icon="wand" disabled={form.question.trim().length < 8} onClick={() => { const text = aiAnswerFor(state, form.question, form.resourceType, form.resourceId); if (text) set({ answer: text, source: 'ai' }); else setError('Nothing on this page or your policy pages answers this question yet. Write the answer yourself.'); }}>Write with AI</s-button></div>
            <span className="rv-muted" style={{ fontSize: 12 }}>AI answers are assembled from this page and your policy pages. Sample text in this preview; no AI service is called.</span>
          </div>
          <s-switch label="Show on the page as a question and answer" details="Rankvora adds it to the page’s questions block with FAQ markup, so search engines and assistants read it as a question and its answer." checked={form.onPage} onChange={(e) => set({ onPage: e.currentTarget.checked })} />
        </>)}
      </Dialog>
      <Dialog open={remove !== null} onClose={() => setRemove(null)} heading={`Delete ${remove?.length ?? 0} question${remove?.length === 1 ? '' : 's'}?`} footer={<><s-button onClick={() => setRemove(null)}>Cancel</s-button><s-button variant="primary" tone="critical" onClick={() => { dispatch({ type: 'QA_DELETE', ids: remove ?? [] }); toast('Deleted'); setRemove(null); }}>Delete</s-button></>}>
        <p style={{ margin: 0 }}>The question and its answer are removed here and from the page they were shown on. This cannot be undone.</p>
      </Dialog>
    </>
  );
}
