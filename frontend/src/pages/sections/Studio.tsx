import { useEffect, useRef, useState } from 'react';
import { SRC } from '../../state/sources';
import { ResourceCell } from '../../components/ResourceThumb';
import { ListTable } from '../../components/table';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useStore } from '../../state/store';
import { articleDraftFor } from '../../state/generators';
import { clusterFor } from '../../fixtures/extras';
import { Page, Card, StatTile, Tabs, TabPanel, Pill, Bar, Steps, Stepper, WizardArt, Embedded, KV } from '../../components/viz';
import { savedScore } from '../../state/seoScore';
import { ScoreBadge } from '../catalog/inventories';
import { PublishBadge } from '../../components/ui';
import { useSectionTab } from '../../components/nav';
import { SECTION_TABS } from '../../routes';
import { ArticleCalendar } from '../catalog/articles';
import { useToast } from '../../host/Toast';
import { NotConnectedNotice } from '../../components/NotConnected';
import { fmtDate, fmtNum, fmtRelative } from '../../fixtures/util';
import type { ArticleTopic, StudioAutomation } from '../../state/types';

const topicLabel: Record<ArticleTopic, string> = { 'product-guide': 'Product guide', 'collection-guide': 'Collection buying guide', 'product-care': 'Product care', comparison: 'Comparison', 'policy-explanation': 'Policy explanation' };
const FIXTURE_NOTE = 'Topics and drafts are assembled from prewritten fixture content and store facts. No AI service is called in this preview.';

function Planner() {
  const { state, dispatch } = useStore(); const toast = useToast(); const navigate = useNavigate();
  const [keyword, setKeyword] = useState(''); const [selected, setSelected] = useState<string | null>(null); const [error, setError] = useState('');
  const plan = state.plans.find((p) => p.id === selected) ?? state.plans[0];
  const suggestions = [...new Set([...state.onboarding.setup.targetKeywords, ...state.queries.map((q) => q.query)])].filter((k) => !state.plans.some((p) => p.keyword === k) && k !== 'northline home').slice(0, 5);
  const create = (k: string) => { const v = k.trim().toLowerCase(); if (v.length < 3) { setError('Enter a seed keyword of at least 3 characters.'); return; } if (state.plans.some((p) => p.keyword === v)) { setError('A plan for this keyword already exists.'); return; } dispatch({ type: 'PLAN_CREATE', keyword: v }); setKeyword(''); setError(''); setSelected(null); toast(`Content plan built for “${v}”`); };
  return (
    <>
      <Card tint>
        <div className="rv-grid rv-split-even" style={{ alignItems: 'start' }}>
          <div className="rv-col" style={{ gap: 12 }}>
            <h2 className="rv-h3" style={{ fontSize: 18 }}>Build a content plan</h2>
            <p className="rv-muted" style={{ margin: 0 }}>Enter a seed keyword. Rankvora groups related questions into a topic cluster, with the intent and difficulty of each topic, ready to turn into blog posts.</p>
            <s-text-field label="Seed keyword" placeholder="Enter a seed keyword" value={keyword} error={error || undefined} onInput={(e) => { setKeyword(e.currentTarget.value); setError(''); }} />
            <div className="rv-row"><s-button variant="primary" icon="wand" onClick={() => create(keyword)}>Build plan</s-button><span className="rv-muted" style={{ fontSize: 12 }}>{state.plans.length} plan{state.plans.length === 1 ? '' : 's'} saved</span></div>
          </div>
          <div className="rv-col" style={{ gap: 6 }}>
            <span className="rv-strong">Suggested for {state.store.name}</span>
            <div className="rv-suggest">{suggestions.map((k) => <button key={k} type="button" aria-pressed={keyword === k} onClick={() => { setKeyword(k); setError(''); }}><s-icon type="search" size="small" />{k}</button>)}{suggestions.length === 0 && <span className="rv-muted">Every suggested keyword already has a plan.</span>}</div>
            <span className="rv-muted" style={{ fontSize: 12 }}>From your target keywords and the queries Search Console already shows the store for.</span>
          </div>
        </div>
      </Card>
      <Card source={SRC.keywords} title="My content plans" subtitle="Saved in this workspace">
          <ul className="rv-list">{state.plans.map((p) => { const done = p.topics.filter((t) => t.articleId).length; return <li key={p.id}><span className="rv-col" style={{ gap: 2 }}><span className="rv-row" style={{ gap: 6 }}><span className="rv-strong">{p.keyword}</span>{p.sample && <Pill tone="accent">Sample</Pill>}{plan?.id === p.id && <Pill tone="info">Showing</Pill>}</span><span className="rv-muted" style={{ fontSize: 12 }}>{p.topics.length} topics · {done} drafted · {fmtDate(p.createdAt)}</span></span><span className="rv-row" style={{ gap: 4 }}><s-button variant="tertiary" onClick={() => setSelected(p.id)}>View</s-button>{!p.sample && <s-button variant="tertiary" tone="critical" onClick={() => { dispatch({ type: 'PLAN_REMOVE', id: p.id }); toast('Plan removed'); }}>Remove</s-button>}</span></li>; })}{state.plans.length === 0 && <li><span className="rv-muted">No plans yet. Build the first one above.</span></li>}</ul>
      </Card>
      <Card source={SRC.keywords} title={plan ? `Topic cluster: ${plan.keyword}` : 'Topic cluster'} subtitle={plan ? `${plan.topics.length} topics · built ${fmtRelative(plan.createdAt)}` : 'Build a plan to see its topics'} flush>
          {plan ? (
            <s-table variant="auto"><s-table-header-row><s-table-header listSlot="primary">Topic</s-table-header><s-table-header listSlot="kicker">Intent</s-table-header><s-table-header format="numeric">Monthly searches</s-table-header><s-table-header listSlot="labeled">Difficulty</s-table-header><s-table-header listSlot="inline">Action</s-table-header></s-table-header-row>
              <s-table-body>{plan.topics.map((t, i) => <s-table-row key={t.title}><s-table-cell><s-stack direction="block" gap="small-400"><s-text>{t.title}</s-text><s-text color="subdued">{topicLabel[t.topic]}</s-text></s-stack></s-table-cell><s-table-cell>{t.intent}</s-table-cell><s-table-cell>{fmtNum(t.volume)}</s-table-cell><s-table-cell><span className="rv-row" style={{ gap: 8, flexWrap: 'nowrap', minWidth: 120 }}><span style={{ width: 70, display: 'inline-block' }}><Bar value={t.difficulty} tone={t.difficulty > 45 ? 'critical' : t.difficulty > 30 ? 'warning' : 'success'} size="thin" label={`Difficulty ${t.difficulty} of 100`} /></span>{t.difficulty}</span></s-table-cell><s-table-cell>{t.articleId && state.articles.some((a) => a.id === t.articleId) ? <s-link href={`/studio/articles/${t.articleId}`}>Open draft</s-link> : <s-button variant="tertiary" onClick={() => navigate(`/studio/generator?plan=${plan.id}&t=${i}`)}>Write post</s-button>}</s-table-cell></s-table-row>)}</s-table-body></s-table>
          ) : <div className="rv-empty">No plan yet.</div>}
          {plan && <p className="rv-muted" style={{ margin: 0, padding: '10px 16px 14px', fontSize: 12 }}>Search volume and difficulty are demo estimates, not measurements. {FIXTURE_NOTE}</p>}
      </Card>
      <Card title="How it works"><Steps items={[{ title: 'Input a seed keyword', text: 'Start from a product, a material or a question your shoppers ask.', art: 'input' }, { title: 'Get a topic cluster', text: 'Related topics grouped by intent, with a difficulty estimate for each.', art: 'cluster' }, { title: 'Write, edit and publish', text: 'Each post is drafted from store facts. You edit it, then publish or schedule it.', art: 'verify' }]} /></Card>
    </>
  );
}

const WIZARD = [{ name: 'Analyze search data', hint: 'Find what shoppers already search for around the keyword.' }, { name: 'Set blog topic', hint: 'Pick the title and the type of post.' }, { name: 'Edit outline', hint: 'Keep or drop sections before writing.' }, { name: 'Generate blog post', hint: 'Sections are written from product and policy facts.' }];
const PHASES = ['Reading product specifications', 'Checking shipping and returns pages', 'Writing sections', 'Validating facts against the catalogue'];

function Generator() {
  const { state, dispatch } = useStore(); const toast = useToast(); const navigate = useNavigate(); const [params] = useSearchParams();
  const fromPlan = state.plans.find((p) => p.id === params.get('plan')); const fromIdx = Number(params.get('t') ?? -1);
  const keywords = [...new Set([...state.plans.map((p) => p.keyword), ...state.onboarding.setup.targetKeywords])];
  const [step, setStep] = useState(fromPlan && fromIdx >= 0 ? 1 : 0);
  const [keyword, setKeyword] = useState(fromPlan?.keyword ?? keywords[0] ?? 'oak dining table');
  const [analysis, setAnalysis] = useState<'idle' | 'running' | 'done'>(fromPlan ? 'done' : 'idle'); const [aProg, setAProg] = useState(0);
  const allTopics = state.plans.find((p) => p.keyword === keyword)?.topics ?? clusterFor(keyword);
  const topics = allTopics.filter((t) => !state.articles.some((a) => a.title === t.title));
  const [title, setTitle] = useState(fromPlan && fromIdx >= 0 ? fromPlan.topics[fromIdx]?.title ?? '' : '');
  const chosen = allTopics.find((t) => t.title === title);
  const [dropped, setDropped] = useState<string[]>([]); const [length, setLength] = useState('standard');
  const [gen, setGen] = useState<'idle' | 'running' | 'done'>('idle'); const [gProg, setGProg] = useState(0); const [doneId, setDoneId] = useState<string | null>(null); const finished = useRef(false);
  const [error, setError] = useState('');
  const outline = chosen ? articleDraftFor(chosen.title, chosen.topic).outline : [];
  const related = state.queries.filter((q) => keyword.split(' ').some((w) => w.length > 3 && q.query.includes(w)));

  useEffect(() => { if (analysis !== 'running') return; const id = window.setInterval(() => setAProg((p) => Math.min(100, p + 9)), 110); return () => window.clearInterval(id); }, [analysis]);
  useEffect(() => { if (analysis === 'running' && aProg >= 100) setAnalysis('done'); }, [analysis, aProg]);
  useEffect(() => { if (gen !== 'running') return; const id = window.setInterval(() => setGProg((p) => Math.min(100, p + 3)), 100); return () => window.clearInterval(id); }, [gen]);
  const finalize = (): string | null => {
    if (!chosen || finished.current) return null; finished.current = true;
    const id = `a_gen_${Date.now().toString(36)}`; const plan = state.plans.find((p) => p.keyword === keyword);
    dispatch({ type: 'ARTICLE_PLAN', title: chosen.title, topic: chosen.topic, id }); dispatch({ type: 'ARTICLE_PREPARE', id });
    if (dropped.length) dispatch({ type: 'ARTICLE_SET_OUTLINE', id, outline: outline.filter((h) => !dropped.includes(h)) });
    if (plan) dispatch({ type: 'PLAN_LINK', planId: plan.id, title: chosen.title, articleId: id });
    return id;
  };
  useEffect(() => { if (gen === 'running' && gProg >= 100) { const id = finalize(); if (id) { setDoneId(id); setGen('done'); toast('Draft ready for review'); } } });
  const startGen = () => { finished.current = false; setGProg(0); setDoneId(null); setGen('running'); setStep(3); };
  const reset = () => { setStep(0); setTitle(''); setDropped([]); setGen('idle'); setGProg(0); setDoneId(null); setAnalysis('idle'); setAProg(0); finished.current = false; };
  const phase = PHASES[Math.min(PHASES.length - 1, Math.floor(gProg / 26))];

  return (
    <>
      <Card>
        <div className="rv-wizard">
          <Stepper steps={WIZARD} current={step} done={gen === 'done'} />
          <div className="rv-wizard-main">
            {step === 0 && (<>
              <div><h2 className="rv-h3" style={{ fontSize: 18 }}>Analyze search data</h2><p className="rv-muted" style={{ margin: '4px 0 0' }}>Choose the keyword this post should serve. Rankvora reads the queries your store already appears for.</p></div>
              <div style={{ maxWidth: 380 }}><s-select label="Keyword" value={keyword} onChange={(e) => { setKeyword(e.currentTarget.value); setAnalysis('idle'); setAProg(0); setTitle(''); }}>{keywords.map((k) => <s-option key={k} value={k}>{k}</s-option>)}</s-select></div>
              {analysis === 'idle' && <div className="rv-row"><s-button variant="primary" icon="search" onClick={() => { setAProg(0); setAnalysis('running'); }}>Analyze</s-button></div>}
              {analysis === 'running' && <div className="rv-col" style={{ gap: 10 }}><span className="rv-pill-status"><s-spinner accessibilityLabel="Analyzing" size="base" />Reading Search Console queries for “{keyword}”</span><Bar value={aProg} tone="accent" size="thick" label={`Analysis ${aProg}% complete`} /></div>}
              {analysis === 'done' && (<>
                <div className="rv-tiles"><StatTile icon="search" tone="info" label="Related queries" value={related.length} /><StatTile icon="view" tone="accent" label="Impressions (28 d)" value={related.reduce((a, q) => a + q.impressions, 0)} /><StatTile icon="target" tone="success" label="Best position" value={related.length ? Math.min(...related.map((q) => q.position)) : null} /></div>
                <ul className="rv-list">{related.slice(0, 4).map((q) => <li key={q.query}><span>{q.query}</span><span className="rv-muted">position {q.position} · {fmtNum(q.impressions)} impressions</span></li>)}{related.length === 0 && <li><span className="rv-muted">No existing queries match this keyword yet. The post can still be written from store facts.</span></li>}</ul>
                <div className="rv-row"><s-button variant="primary" onClick={() => setStep(1)}>Continue</s-button></div>
              </>)}
            </>)}
            {step === 1 && (<>
              <div><h2 className="rv-h3" style={{ fontSize: 18 }}>Set blog topic</h2><p className="rv-muted" style={{ margin: '4px 0 0' }}>Titles come from the “{keyword}” cluster. Titles that already exist as articles are left out.</p></div>
              <s-choice-list label="Title" name="gen-title" values={title ? [title] : []} error={error || undefined} onChange={(e) => { setTitle(e.currentTarget.values[0] ?? ''); setDropped([]); setError(''); }}>{topics.map((t) => <s-choice key={t.title} value={t.title}>{t.title}<s-text slot="details">{topicLabel[t.topic]} · {t.intent} intent · difficulty {t.difficulty}</s-text></s-choice>)}</s-choice-list>
              {topics.length === 0 && <div className="rv-banner-soft">Every topic in this cluster already has an article. Pick another keyword.</div>}
              <div className="rv-row"><s-button onClick={() => setStep(0)}>Back</s-button><s-button variant="primary" onClick={() => { if (!chosen) { setError('Choose a title.'); return; } setStep(2); }}>Continue</s-button></div>
            </>)}
            {step === 2 && chosen && (<>
              <div><h2 className="rv-h3" style={{ fontSize: 18 }}>Edit outline</h2><p className="rv-muted" style={{ margin: '4px 0 0' }}>{chosen.title}</p></div>
              <div className="rv-col" style={{ gap: 8 }}>{outline.map((h, i) => <s-checkbox key={h} label={`${i + 1}. ${h}`} checked={!dropped.includes(h)} onChange={(e) => { const on = e.currentTarget.checked; setDropped((d) => (on ? d.filter((x) => x !== h) : [...d.filter((x) => x !== h), h])); }} />)}</div>
              <div className="rv-grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 200px), 260px))' }}>
                <s-select label="Length" value={length} onChange={(e) => setLength(e.currentTarget.value)}><s-option value="short">Short (about 600 words)</s-option><s-option value="standard">Standard (about 900 words)</s-option><s-option value="long">Long (about 1,400 words)</s-option></s-select>
                <s-select label="Tone" value={state.onboarding.setup.tone || 'clear'} disabled><s-option value="clear">Clear and direct</s-option><s-option value="friendly">Friendly</s-option><s-option value="expert">Expert and factual</s-option><s-option value="premium">Premium and restrained</s-option><s-option value="match-existing">Match existing content</s-option></s-select>
              </div>
              <span className="rv-muted" style={{ fontSize: 12 }}>Tone comes from Onboarding › Priorities. {outline.length - dropped.length} of {outline.length} sections kept.</span>
              <div className="rv-row"><s-button onClick={() => setStep(1)}>Back</s-button><s-button variant="primary" icon="wand" disabled={outline.length - dropped.length < 2} onClick={startGen}>Generate blog post</s-button></div>
            </>)}
            {step === 3 && chosen && (<>
              <div><h2 className="rv-h3" style={{ fontSize: 18 }}>{gen === 'done' ? 'Draft ready' : 'Generating blog post'}</h2><p className="rv-muted" style={{ margin: '4px 0 0' }}>{chosen.title}</p></div>
              <div className="rv-wizard-art"><WizardArt /></div>
              {gen === 'running' && (<>
                <div className="rv-row" style={{ justifyContent: 'center' }}><span className="rv-pill-status" role="status"><s-spinner accessibilityLabel="Generating" size="base" />{phase}…</span></div>
                <Bar value={gProg} tone="accent" size="thick" label={`Generation ${gProg}% complete`} />
                <p className="rv-muted" style={{ margin: 0, textAlign: 'center' }}>This usually takes a few seconds here. You can keep working while it finishes.</p>
                <div className="rv-row" style={{ justifyContent: 'center' }}><s-button onClick={() => { setGen('idle'); setGProg(0); setStep(2); }}>Cancel</s-button><s-button variant="primary" onClick={() => { const id = finalize(); if (id) { toast('Still writing in the background. The draft appears under Articles.'); navigate('/studio/articles'); } }}>Run in background</s-button></div>
              </>)}
              {gen === 'done' && doneId && (<>
                <div className="rv-row" style={{ justifyContent: 'center' }}><Pill tone="success">Draft saved · not published</Pill></div>
                <KV items={[['Sections', String(outline.length - dropped.length)], ['Sources', 'Product specifications, shipping, returns and care pages'], ['Next step', 'Edit the draft, check its score, then publish or pick a date']]} />
                <div className="rv-row" style={{ justifyContent: 'center' }}><s-button onClick={reset}>Generate another</s-button><s-button variant="primary" href={`/studio/articles/${doneId}`}>Edit and publish</s-button></div>
              </>)}
            </>)}
          </div>
        </div>
      </Card>
      <div className="rv-banner-soft">{FIXTURE_NOTE} A draft is never published until you publish it or give it a date.</div>
    </>
  );
}

const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

/** All articles in one table, with the two ways of working explained at the top. */
function Articles() {
  const { state, dispatch } = useStore(); const toast = useToast(); const auto = state.studio.on;
  const rows = state.articles; const upcoming = rows.filter((a) => a.auto && a.status !== 'published').length;
  const score = (id: string) => savedScore(state, 'article', id)?.overall ?? 0;
  return (
    <>
      <div className="rv-modes">
        <div className="rv-mode">
          <div className="rv-row rv-between"><span className="rv-h3">Manual</span><Pill>You decide</Pill></div>
          <span className="rv-muted">You pick the keyword, AI writes the article, you edit it and choose the publish date.</span>
          <ol><li>Find a keyword and its topics</li><li>Generate the article</li><li>Edit, check the score and publish or schedule</li></ol>
          <div className="rv-row"><s-button variant="primary" icon="search" href="/studio/planner">Find keywords</s-button><s-button icon="wand" href="/studio/generator">Write an article</s-button></div>
        </div>
        <div className={`rv-mode${auto ? ' on' : ''}`}>
          <div className="rv-row rv-between"><span className="rv-h3">Automation</span><Pill tone={auto ? 'success' : 'neutral'}>{auto ? 'On' : 'Off'}</Pill></div>
          <span className="rv-muted">AI does everything: finds the keywords, writes the articles and picks the publish dates.</span>
          <ol><li>AI picks keywords from your store and tracked list</li><li>AI writes and scores each article</li><li>{state.studio.publish === 'auto' ? 'Articles publish on your chosen days' : 'Articles wait as dated drafts for your review'}</li></ol>
          <div className="rv-row"><s-button variant={auto ? undefined : 'primary'} icon="settings" href="/studio/automation">{auto ? 'Automation settings' : 'Set up automation'}</s-button>{auto && <span className="rv-muted">{state.studio.days.length} a week · {upcoming} in the queue</span>}</div>
        </div>
      </div>
      <Card source={'Your Shopify blog and drafts in Rankvora'} title="Articles" subtitle={`${rows.length} articles · ${rows.filter((a) => a.status === 'published').length} published · ${rows.filter((a) => a.status === 'scheduled').length} scheduled`} flush>
        <ListTable rows={rows} getId={(a) => a.id} noun="articles" exportName="articles" pageSize={10} search={(a) => `${a.title} ${a.keyword ?? ''}`} placeholder="Search articles or keywords" emptyHeading="No articles yet" emptyBody="Write one manually or switch automation on."
          bulkActions={[
            { label: 'Publish now', onAction: (ids, clear) => { const ok = rows.filter((a) => ids.includes(a.id) && a.body && a.status !== 'published').map((a) => a.id); if (!ok.length) { toast('Only written, unpublished articles can be published.'); return; } dispatch({ type: 'ARTICLE_PUBLISH', ids: ok }); toast(`${ok.length} article${ok.length === 1 ? '' : 's'} published`); clear(); } },
            { label: 'Move to draft', onAction: (ids, clear) => { dispatch({ type: 'ARTICLE_TO_DRAFT', ids }); toast('Moved back to drafts'); clear(); } },
            { label: 'Write with AI', icon: 'wand', onAction: (ids, clear) => { const planned = rows.filter((a) => ids.includes(a.id) && !a.body); planned.forEach((a) => dispatch({ type: 'ARTICLE_PREPARE', id: a.id })); toast(planned.length ? `${planned.length} article${planned.length === 1 ? '' : 's'} written` : 'The selected articles are already written.'); clear(); } },
          ]}
          columns={[
            { key: 'title', title: 'Article', listSlot: 'primary', text: (a) => a.title, render: (a) => <ResourceCell type="article" id={a.id} sub={a.keyword ? `Keyword: ${a.keyword}` : topicLabel[a.topic]}><s-link href={`/studio/articles/${a.id}`}>{a.title}</s-link></ResourceCell> },
            { key: 'source', title: 'Written by', listSlot: 'kicker', text: (a) => (a.auto ? 'Automation' : 'Manual'), render: (a) => <s-badge tone={a.auto ? 'info' : 'neutral'}>{a.auto ? 'Automation' : 'Manual'}</s-badge> },
            { key: 'score', title: 'Page score', listSlot: 'labeled', text: (a) => (a.body ? String(score(a.id)) : ''), render: (a) => <ScoreBadge value={a.body ? score(a.id) : null} /> },
            { key: 'date', title: 'Publish date', listSlot: 'labeled', render: (a) => (a.publishedAt ? fmtDate(a.publishedAt) : a.scheduledFor ? fmtDate(a.scheduledFor) : 'No date') },
            { key: 'status', title: 'Status', listSlot: 'inline', text: (a) => a.status, render: (a) => <PublishBadge status={a.status} /> },
            { key: 'edit', title: 'Action', listSlot: 'inline', render: (a) => <s-link href={`/studio/articles/${a.id}`}>{a.body ? 'Edit' : 'Open'}</s-link> },
          ]} />
      </Card>
    </>
  );
}

/** Automation: one switch and a handful of choices. Nothing is saved until Save. */
function Automation() {
  const { state, dispatch } = useStore(); const toast = useToast();
  const saved = state.studio; const [d, setD] = useState<StudioAutomation>(saved); const key = JSON.stringify(saved);
  useEffect(() => setD(JSON.parse(key)), [key]);
  const dirty = JSON.stringify(d) !== key; const set = (patch: Partial<StudioAutomation>) => setD((x) => ({ ...x, ...patch }));
  const queue = state.articles.filter((a) => a.auto && a.status !== 'published').sort((a, b) => (a.scheduledFor ?? '').localeCompare(b.scheduledFor ?? ''));
  const save = () => { if (d.on && !d.days.length) { toast('Choose at least one publishing day.', { error: true }); return; } dispatch({ type: 'STUDIO_SAVE', settings: d }); toast(d.on ? 'Automation saved. AI planned the next four weeks.' : 'Automation switched off. Existing drafts are kept.'); };
  return (
    <>
      <Card tint>
        <div className="rv-feature-h">
          <span className={`rv-chip ${d.on ? 'success' : 'neutral'}`}><s-icon type="wand" size="small" /></span>
          <div className="rv-feature-t"><span className="rv-row" style={{ gap: 8 }}><span className="rv-h3">Write and publish articles automatically</span><Pill tone={d.on ? 'success' : 'neutral'}>{d.on ? 'On' : 'Off'}</Pill></span><span className="rv-muted">AI finds the keywords, writes each article from your store’s own facts, scores it and gives it a publish date. You can still edit or stop any article.</span></div>
          <s-switch label={`Automation: ${d.on ? 'on' : 'off'}`} labelAccessibilityVisibility="exclusive" checked={d.on} onChange={(e) => set({ on: e.currentTarget.checked })} />
        </div>
      </Card>
      <Card title="How automation works for you">
        <div className="rv-col" style={{ gap: 18 }}>
          <div className="rv-col" style={{ gap: 8 }}><span className="rv-strong">Publish on</span><div className="ob-checks" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(120px, 1fr))' }}>{DAYS.map((day) => <label key={day} className={d.days.includes(day) ? 'on' : ''}><input type="checkbox" checked={d.days.includes(day)} onChange={() => set({ days: d.days.includes(day) ? d.days.filter((x) => x !== day) : DAYS.filter((x) => x === day || d.days.includes(x)) })} /><span><b>{day}</b></span></label>)}</div><span className="rv-muted">{d.days.length ? `${d.days.length} article${d.days.length === 1 ? '' : 's'} a week, about ${d.days.length * 4} a month.` : 'Choose at least one day.'}</span></div>
          <div className="rv-optset"><div className="rv-opt-grid">
            <s-select label="Keywords come from" value={d.keywordSource} onChange={(e) => set({ keywordSource: e.currentTarget.value as StudioAutomation['keywordSource'] })}><s-option value="both">My tracked keywords, then AI ideas</s-option><s-option value="tracked">My tracked keywords only</s-option><s-option value="ai">AI ideas from my store content</s-option></s-select>
            <s-select label="Before publishing" value={d.publish} onChange={(e) => set({ publish: e.currentTarget.value as StudioAutomation['publish'] })}><s-option value="review">Keep as a draft until I publish it</s-option><s-option value="auto">Publish automatically on the date</s-option></s-select>
            <s-select label="Article length" value={d.length} onChange={(e) => set({ length: e.currentTarget.value as StudioAutomation['length'] })}><s-option value="short">Short, about 600 words</s-option><s-option value="standard">Standard, about 1,200 words</s-option><s-option value="long">Long, about 1,800 words</s-option></s-select>
            <s-select label="Tone of voice" value={d.tone} onChange={(e) => set({ tone: e.currentTarget.value as StudioAutomation['tone'] })}><s-option value="match">Match my existing articles</s-option><s-option value="friendly">Friendly and simple</s-option><s-option value="expert">Expert and detailed</s-option></s-select>
          </div><ul className="rv-toggles">
            <li><s-switch label="Link to my products and collections" details="Each article links to the products it mentions." checked={d.internalLinks} onChange={(e) => set({ internalLinks: e.currentTarget.checked })} /></li>
            <li><s-switch label="Add a cover image with alt text" details="Uses an image from the products the article mentions." checked={d.images} onChange={(e) => set({ images: e.currentTarget.checked })} /></li>
          </ul></div>
        </div>
      </Card>
      <Card source={'Articles planned by Rankvora automation'} title="Coming up" subtitle={queue.length ? `${queue.length} article${queue.length === 1 ? '' : 's'} planned by AI` : saved.on ? 'Nothing planned yet' : 'Switch automation on and save to see the plan'} flush>
        {queue.length ? <ListTable rows={queue} getId={(a) => a.id} noun="articles" exportName="automation-queue" pageSize={8} search={(a) => `${a.title} ${a.keyword ?? ''}`} placeholder="Search planned articles"
          bulkActions={[{ label: 'Publish now', onAction: (ids, clear) => { dispatch({ type: 'ARTICLE_PUBLISH', ids }); toast(`${ids.length} published`); clear(); } }, { label: 'Remove date', onAction: (ids, clear) => { ids.forEach((id) => dispatch({ type: 'ARTICLE_UNSCHEDULE', id })); toast('Dates removed. The articles stay as drafts.'); clear(); } }]}
          columns={[
            { key: 'date', title: 'Publish date', listSlot: 'kicker', text: (a) => a.scheduledFor ?? '', render: (a) => (a.scheduledFor ? fmtDate(a.scheduledFor) : 'No date') },
            { key: 'title', title: 'Article', listSlot: 'primary', text: (a) => a.title, render: (a) => <s-link href={`/studio/articles/${a.id}`}>{a.title}</s-link> },
            { key: 'keyword', title: 'Keyword', listSlot: 'secondary', render: (a) => a.keyword ?? '—' },
            { key: 'score', title: 'Page score', listSlot: 'labeled', render: (a) => <ScoreBadge value={savedScore(state, 'article', a.id)?.overall ?? null} /> },
            { key: 'status', title: 'Status', listSlot: 'inline', text: (a) => a.status, render: (a) => (a.status === 'scheduled' ? <s-badge tone="info">Will publish</s-badge> : <s-badge tone="warning">Waiting for you</s-badge>) },
          ]} /> : <div className="rv-empty" style={{ padding: '28px 16px' }}>{saved.on ? 'Every keyword already has an article. Track more keywords or allow AI ideas.' : 'AI plans four weeks ahead: one article for each publishing day.'}</div>}
      </Card>
      <div className="rv-banner-soft">{FIXTURE_NOTE}</div>
      <div className={`rv-savebar${dirty ? ' dirty' : ''}`} role="group" aria-label="Save automation"><span className="rv-muted">{dirty ? 'You have unsaved changes.' : 'All changes saved.'}</span><span className="rv-row"><s-button disabled={!dirty} onClick={() => setD(saved)}>Discard</s-button><s-button variant="primary" disabled={!dirty} onClick={save}>Save</s-button></span></div>
    </>
  );
}

export function Studio() {
  const { state } = useStore(); const [tab, setTab] = useSectionTab('studio');
  const tabs = SECTION_TABS.studio.map((t) => ({ id: t.id, label: t.label, count: t.id === 'articles' ? state.articles.length : t.id === 'automation' ? (state.studio.on ? 'On' : 'Off') : undefined, tone: t.id === 'automation' && state.studio.on ? ('success' as const) : undefined }));
  return (
    <Page heading="AI Content Studio" description="Publish blog articles around your keywords, regularly. Write them yourself with AI, or let automation find the keywords, write and schedule.">
      <NotConnectedNotice>The planner, article writer, calendar and automation here are not connected to your store yet: the article text is not written by an AI service, and nothing is saved or published to your Shopify blog. Use this page to look around only.</NotConnectedNotice>
      <Tabs tabs={tabs} active={tab} onChange={setTab} label="AI Content Studio" />
      <TabPanel id={tab}>{tab === 'planner' ? <Planner /> : tab === 'generator' ? <Generator /> : tab === 'automation' ? <Automation /> : tab === 'calendar' ? <Embedded><ArticleCalendar /></Embedded> : <Articles />}</TabPanel>
    </Page>
  );
}
