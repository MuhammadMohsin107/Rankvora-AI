import { useState } from 'react';
import { SRC } from '../../state/sources';
import { Mentions, AnswerQuality, FeedStatus, BrandFacts } from './AiExtras';
import { Questions } from './AiQuestions';
import { Crawlers } from './AiCrawlers';
import { useParams } from 'react-router-dom';
import { useStore } from '../../state/store';
import { pillarScore } from '../../state/scoring';
import { findings } from '../../state/selectors';
import { Card, StatTile, Tabs, TabPanel, Pill, Meter, Ring, KV, Page, Crumb, PageSub, Notice, type Tone } from '../../components/viz';
import { LineChart } from '../../components/charts';
import { useSectionTab } from '../../components/nav';
import { SECTION_TABS } from '../../routes';
import { AreaCard, AreaPanel, FindingsList, PillarSummary, ReanalyzeButton } from './shared';
import { fmtDate, fmtDateTime, fmtNum } from '../../lib/format';

function Overview() {
  const { state } = useStore(); const ps = pillarScore('ai', state); const all = findings(state, { pillar: 'ai' });
  const ga4 = state.connections.find((c) => c.id === 'ga4');
  const promptArea = ps.areas.find((a) => a.area.id === 'prompt-tracking'); const ai = state.aiSettings;
  const files = [ai.llmsPublished, ai.agentsPublished, ai.indexNowPublished].filter(Boolean).length;
  // "0 of 3" is a claim about the storefront: when the files could not be read, there is no number to show.
  const filesUnread = !ai.agentFiles || ai.agentFiles.some((f) => /llms\.txt|agents\.md/.test(f.path) && (f.state === 'unreadable' || f.state === 'password'));
  const readiness = state.productReadiness.live; const referrals = ai.aiReferrals;
  return (
    <>
      <PillarSummary pillar="ai" />
      <div className="rv-tiles">
        <StatTile icon="chat" tone="accent" label="AI mention rate" value={promptArea?.score ?? null} unit={promptArea?.score != null ? '%' : undefined} spark={state.prompts[0]?.trend.map((t) => t.mentionRate)} sub={state.prompts.length ? `${state.prompts.length} tracked questions` : 'No questions tracked'} href="/ai/visibility" />
        <StatTile icon="wand" tone="success" label="AI referral visits (28 d)" value={referrals ? referrals.sessions : null} sub={referrals ? 'Google Analytics 4 · a minimum, not a full count' : ga4?.status === 'connected' ? 'Google Analytics did not answer' : 'Connect Google Analytics'} href="/integrations/ga4" />
        <StatTile icon="product" tone="info" label="Agent-ready products" value={readiness ? readiness.healthy : null} sub={readiness ? `of ${readiness.analyzed} checked` : 'Not checked yet. Press Check my products.'} href="/ai/products" />
        <StatTile icon="file" tone={files === 3 ? 'success' : 'warning'} label="Discovery files live" value={filesUnread ? null : `${files}/3`} sub={filesUnread ? 'Your storefront files could not be read' : 'llms.txt, agents.md, IndexNow key'} href="/ai/crawlers" />
        <StatTile icon="check-circle" tone="neutral" label="Verified product facts" value={null} sub="Not measured for a connected store yet" href="/ai/products" />
      </div>
      <div className="rv-grid rv-g3">{ps.areas.map((a) => <AreaCard key={a.area.id} a={a} />)}</div>
      <div className="rv-grid rv-split-even">
        <Card source={SRC.ga4} title="AI referral traffic" subtitle="Visits that arrived from an AI assistant, from your own Google Analytics property">
          {referrals ? <div className="rv-col" style={{ gap: 8 }}><span className="rv-big">{fmtNum(referrals.sessions)}</span><span className="rv-muted">sessions from AI assistants in the last {referrals.days} days, as Google Analytics counted them. Assistants that answer without a link, or open pages in an app, are not counted, so the real number is higher.</span></div> : <div className="rv-empty">{ga4?.status === 'connected' ? 'Google Analytics did not return AI referral data.' : 'Connect Google Analytics to see which assistants send you traffic.'}<div style={{ marginTop: 12 }}><s-button href="/integrations/ga4">Open integrations</s-button></div></div>}
        </Card>
        <Card source={SRC.ai} title="Assistant mentions over time" subtitle="How often assistants named the store across every recorded answer">
          {promptArea?.score != null ? <LineChart title="Mention rate over time" unit="%" yMin={0} yMax={100} xLabel="Check" yLabel="Mention rate" height={220} series={state.prompts.filter((p) => p.trend.length).map((p) => ({ name: p.question.slice(0, 40), points: p.trend.map((t) => ({ x: t.date, y: t.mentionRate })) }))} summary={`Average mention rate ${promptArea.score}% across ${state.prompts.length} questions.`} /> : <div className="rv-empty">No shopper questions are tracked yet. Rankvora will not invent any: a made-up question measures a guess, not your visibility.<div style={{ marginTop: 12 }}><s-button href="/ai/visibility">Add questions</s-button></div></div>}
        </Card>
      </div>
      <Card source={SRC.audit} title="AI discovery findings" subtitle="What stops an assistant from finding, matching or acting on your products"><FindingsList items={all} /></Card>
    </>
  );
}

/** What the server really read from the catalogue, or an honest "not checked yet". */
function Catalog() {
  const { state, dispatch } = useStore(); const r = state.productReadiness.live;
  const tone = (pct: number): Tone => (pct >= 90 ? 'success' : pct >= 70 ? 'warning' : 'critical');
  return (
    <AreaPanel areaId="catalog-feed" alsoFindings={['agentic-attributes']}>
      <div className="rv-grid rv-split-even">
        <Card source={SRC.shopify} title="Catalog readiness" subtitle="Which products an assistant can find, match and act on" actions={<s-button variant="primary" onClick={() => dispatch({ type: 'CHECK_PRODUCT_READINESS' })}>Check my products</s-button>}>
          {!r ? <div className="rv-empty">Not measured yet. Press Check my products to read your catalogue from Shopify now. Rankvora shows no readiness figure until it has.</div> : (
            <>
              <div className="rv-meters">
                <Meter label="Ready" value={r.healthy} max={r.analyzed || 1} tone={tone(Math.round((r.healthy / (r.analyzed || 1)) * 100))} suffix={`${r.healthy}/${r.analyzed} · ${Math.round((r.healthy / (r.analyzed || 1)) * 100)}%`} />
                {r.signals.map((sg) => { const n = sg.healthy + sg.needsWork + sg.critical; return <Meter key={sg.label} label={sg.label} value={sg.healthy} max={n || 1} tone={tone(Math.round((sg.healthy / (n || 1)) * 100))} suffix={n ? `${sg.healthy}/${n} · ${Math.round((sg.healthy / n) * 100)}%` : 'Not measured'} />; })}
              </div>
              <p className="rv-muted" style={{ margin: '12px 0 0', fontSize: 12 }}>Checked {fmtDateTime(r.checkedAt)}: {r.analyzed} {r.analyzed === 1 ? 'product' : 'products'}{r.available !== null ? ` of ${r.available}` : ''} read from Shopify{r.truncated ? ', so the rest were not read' : ''}{r.unpublished ? `; ${r.unpublished} unpublished left out` : ''}.</p>
              {r.worst.length > 0 && <ul className="rv-list" style={{ marginTop: 10 }}>{r.worst.map((w) => <li key={w.title} style={{ alignItems: 'flex-start' }}><span className="rv-col" style={{ gap: 2 }}><span className="rv-strong">{w.title}</span><span className="rv-muted" style={{ fontSize: 12 }}>{w.issue || 'Needs work'}</span></span><Pill tone={w.status === 'Critical' ? 'critical' : 'warning'}>{w.status}</Pill></li>)}</ul>}
            </>
          )}
        </Card>
        <FeedStatus />
      </div>
      <Notice tone="info" heading="Conflicting product facts"><s-paragraph>Whether a product states a fact differently in its attributes, metafields and description is not measured for a connected store yet, so no conflicts are listed and nothing can be resolved here.</s-paragraph></Notice>
    </AreaPanel>
  );
}

/** AI visibility: do assistants name the store for the questions shoppers ask, who they name instead, and which questions the site answers. */
function Visibility() {
  const { state, dispatch } = useStore();
  const [q, setQ] = useState(''); const [brand, setBrand] = useState<string | null>(null);
  const pt = state.aiSettings.promptTracking; const assistants = state.aiSettings.assistants; const maxQ = pt?.maxQueries ?? null; const minSamples = pt?.minSamples ?? 5;
  const askers = assistants ? assistants.filter((a) => a.configured && a.selected) : null;
  const skipped = (assistants ?? []).filter((a) => !a.configured).map((a) => a.label);
  const noneSetUp = !!assistants && !assistants.some((a) => a.configured);
  const canAsk = askers === null || askers.length > 0;
  const brandName = brand ?? (state.onboarding.setup.brandName || state.store.name);
  const question = q.trim(); const duplicate = state.prompts.some((p) => p.question.trim().toLowerCase() === question.toLowerCase());
  const track = () => { dispatch({ type: 'PROMPT_ADD', question, brand: brandName.trim() || state.store.name }); setQ(''); };
  return (
    <>
      {assistants && (
        <Notice tone={noneSetUp ? 'warning' : askers && askers.length === 0 ? 'warning' : 'info'} heading={noneSetUp ? 'No AI assistant is set up' : askers && askers.length === 0 ? 'No assistant is chosen for checks' : 'Assistants that will be asked'}>
          <s-paragraph>{noneSetUp ? 'This server has no assistant connected, so a tracked question cannot be asked and no mention rate can be measured. Questions you add are saved and will be asked once an assistant is set up.' : askers && askers.length === 0 ? 'Assistants are set up but none is chosen, so nothing will be asked.' : `${askers!.map((a) => a.label).join(', ')} ${askers!.length === 1 ? 'is' : 'are'} set up and will be asked.${skipped.length ? ` ${skipped.join(', ')} ${skipped.length === 1 ? 'is' : 'are'} not set up and will be skipped.` : ''}`}</s-paragraph>
        </Notice>
      )}
      <Card source={SRC.ai} title="Prompt tracking" subtitle="Ask assistants the questions your shoppers ask and record whether they name your store. Results are a mention rate across several answers; one answer is not a ranking." actions={<Pill tone={state.prompts.length ? 'success' : 'warning'}>{maxQ === null ? `${state.prompts.length} tracked` : `${state.prompts.length} of ${maxQ} tracked`}</Pill>}>
        <div className="rv-col" style={{ gap: 14 }}>
          <div className="rv-grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 220px), 1fr))', alignItems: 'end' }}>
            <s-text-field label="A question your shoppers ask" placeholder="For example: Where can I buy a linen duvet cover?" value={q} onInput={(e) => setQ(e.currentTarget.value)} />
            <s-text-field label="Brand name to look for" value={brandName} onInput={(e) => setBrand(e.currentTarget.value)} />
            <div><s-button variant="primary" disabled={!question || question.length < 8 || duplicate || (maxQ !== null && state.prompts.length >= maxQ)} onClick={track}>Track question</s-button></div>
          </div>
          {question && (question.length < 8 || duplicate) && <span className="rv-muted" style={{ fontSize: 12 }}>{duplicate ? 'This question is already tracked.' : 'Write the question the way a shopper would ask it.'}</span>}
          {state.prompts.length > 0 && <div className="rv-grid rv-g3">{state.prompts.map((p) => { const r = p.runs >= minSamples && p.trend.length ? p.trend[p.trend.length - 1].mentionRate : null; return (
            <div key={p.id} className="rv-tile-card">
              <div className="rv-tile-m"><Ring value={r} size={62} stroke={7} label="Mention rate" tone={r === null ? 'neutral' : r >= 50 ? 'success' : r >= 25 ? 'warning' : 'critical'}>{r === null ? '—' : `${r}%`}</Ring><div className="rv-col" style={{ flex: 1 }}><s-link href={`/ai/prompts/${p.id}`}>{p.question}</s-link><span className="rv-muted" style={{ fontSize: 12 }}>{p.brand} · {p.runs >= minSamples ? `${p.runs} checks` : p.runs === 0 ? 'Not asked yet' : `${minSamples - p.runs} more checks needed`}</span></div></div>
              <div className="rv-row"><s-button variant="tertiary" disabled={!canAsk} onClick={() => dispatch({ type: 'PROMPT_RUN', id: p.id })}>Ask now</s-button><s-button variant="tertiary" tone="critical" onClick={() => dispatch({ type: 'PROMPT_REMOVE', id: p.id })}>Remove</s-button></div>
            </div>); })}</div>}
          <span className="rv-muted" style={{ fontSize: 12 }}>Each check asks the assistants listed above and counts toward your AI allowance. A rate is reported once a question has been asked {minSamples} times. Rankvora will not invent questions.</span>
        </div>
      </Card>
      <AnswerQuality />
      <Card source={SRC.ai} title="Visibility findings" subtitle="Prompt tracking checks"><FindingsList items={findings(state, { subArea: 'prompt-tracking' })} /></Card>
    </>
  );
}

export function AiDiscovery() {
  const { state } = useStore(); const [tab, setTab] = useSectionTab('ai');
  // Brand mentions has no check yet for a connected store, so its tab is not offered there.
  const offered = SECTION_TABS.ai.filter((t) => t.id !== 'mentions' || state.subAreas.some((a) => a.id === 'brand-mentions'));
  const shown = offered.some((t) => t.id === tab) ? tab : 'overview';
  const tabs = offered.map((t) => ({ id: t.id, label: t.label, count: t.id === 'visibility' ? state.prompts.length : undefined }));
  return (
    <Page heading="AI Discovery" description="Whether assistants and shopping agents can find your store, read it correctly and act on your products." actions={<ReanalyzeButton />}>
      <Tabs tabs={tabs} active={shown} onChange={setTab} label="AI Discovery" />
      <TabPanel id={shown}>{shown === 'visibility' ? <Visibility /> : shown === 'questions' ? <Questions /> : shown === 'mentions' ? <><Mentions /><BrandFacts /></> : shown === 'products' ? <Catalog /> : shown === 'crawlers' ? <Crawlers /> : <Overview />}</TabPanel>
    </Page>
  );
}

export function PromptDetail() {
  const { id } = useParams(); const { state, dispatch } = useStore();
  const askers = state.aiSettings.assistants?.filter((a) => a.configured && a.selected); const canAsk = !askers || askers.length > 0;
  const p = state.prompts.find((x) => x.id === id);
  if (!p) return <Page heading="Question not found"><Crumb href="/ai/visibility">AI discovery</Crumb><Card><div className="rv-empty">This question is no longer tracked.</div></Card></Page>;
  const latest = p.observations.slice(0, 4); const rate = p.trend.length ? p.trend[p.trend.length - 1].mentionRate : null;
  const comps = new Map<string, number>(); p.observations.forEach((o) => o.competitors.forEach((c) => comps.set(c, (comps.get(c) ?? 0) + 1)));
  const top = [...comps.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5);
  return (
    <Page heading={p.question}>
      <Crumb href="/ai">AI Discovery</Crumb><Crumb href="/ai/visibility">AI discovery</Crumb>
      <PageSub>{`${p.brand} · asked ${p.runs} time${p.runs === 1 ? '' : 's'}`}</PageSub>
      <s-button slot="primary-action" variant="primary" disabled={!canAsk} onClick={() => dispatch({ type: 'PROMPT_RUN', id: p.id })}>Ask now</s-button>
      <div className="rv-tiles">
        <StatTile icon="target" tone="accent" label="Mention rate" value={rate} unit={rate !== null ? '%' : undefined} spark={p.trend.map((t) => t.mentionRate)} />
        <StatTile icon="chat" tone="info" label="Answers recorded" value={p.observations.length} />
        <StatTile icon="person" tone="warning" label="Competitors named" value={comps.size} />
      </div>
      <div className="rv-grid rv-split">
        <Card source={SRC.ai} title="Mention rate per check">{p.trend.length > 1 ? <LineChart area title="Mention rate per check" unit="%" yMin={0} yMax={100} xLabel="Check" yLabel="Mention rate" height={220} series={[{ name: 'Mention rate', points: p.trend.map((t) => ({ x: t.date, y: t.mentionRate })) }]} summary={`Latest mention rate ${rate}%.`} /> : <div className="rv-empty">A trend appears after two checks.</div>}</Card>
        <Card source={SRC.ai} title="Competitors named most" subtitle="Across every recorded answer"><div className="rv-meters">{top.map(([c, v]) => <Meter key={c} label={c} value={v} max={p.observations.length || 1} tone="warning" suffix={`${v} answers`} />)}{top.length === 0 && <span className="rv-muted">No competitors named yet.</span>}</div></Card>
      </div>
      <Card source={SRC.ai} title="Latest sample answers" subtitle="Answers recorded from the assistants that were asked">
        <div className="rv-grid rv-g2">{latest.map((o) => <div key={o.id} className="rv-tile-card"><div className="rv-tile-h"><b>{o.provider} · {o.model}</b><Pill tone={o.brandMentioned ? 'success' : 'neutral'}>{o.brandMentioned ? 'Brand mentioned' : 'Not mentioned'}</Pill></div><span>“{o.excerpt}”</span><KV items={[['Competitors named', o.competitors.join(', ') || 'none'], ['Sampled', `Asked by API · ${fmtDate(o.date)}`]]} /></div>)}{latest.length === 0 && <div className="rv-empty">No answers recorded yet.</div>}</div>
      </Card>
    </Page>
  );
}
