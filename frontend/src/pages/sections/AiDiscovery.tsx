import { useMemo, useState } from 'react';
import { SRC } from '../../state/sources';
import { Mentions, AnswerQuality, FeedStatus, BrandFacts } from './AiExtras';
import { Questions } from './AiQuestions';
import { Crawlers } from './AiCrawlers';
import { ResourceCell } from '../../components/ResourceThumb';
import { useParams } from 'react-router-dom';
import { useStore } from '../../state/store';
import { pillarScore } from '../../state/scoring';
import { findings, truthFacts, type TruthFact } from '../../state/selectors';
import { Card, StatTile, Tabs, TabPanel, Pill, Meter, Ring, KV, Page, Crumb, PageSub, Notice, type Tone } from '../../components/viz';
import { Loading } from '../../components/ui';
import { LineChart } from '../../components/charts';
import { useTableState, DataTable, PageInfo, FilterBar } from '../../components/table';
import { useSectionTab } from '../../components/nav';
import { SECTION_TABS } from '../../routes';
import { AreaCard, AreaPanel, FindingsList, PillarSummary, ReanalyzeButton } from './shared';
import { useToast } from '../../host/Toast';
import { fmtDate, fmtDateTime, fmtNum } from '../../fixtures/util';

const QUESTIONS = ['Where can I buy an oak dining table for a small apartment?', 'Which Northline Home sofas have removable covers?', 'What is the best cotton throw blanket under $150?', 'Where can I find a furniture shop in Brooklyn?', 'Does Northline Home deliver to Canada?', 'Which walnut bookshelf is sturdiest for heavy books?', 'Are Northline Home sofas made in the USA?', 'What ceramic table lamp works with a dimmer?'];
const ready = (p: { description: string; gtin?: string; category: string }) => !!p.description && !!p.gtin && !!p.category;

function Overview() {
  const { state, isLive } = useStore(); const ps = pillarScore('ai', state); const all = findings(state, { pillar: 'ai' });
  const ga4 = state.connections.find((c) => c.id === 'ga4'); const last28 = state.traffic.slice(-28); const aiVisits = last28.reduce((a, d) => a + d.aiReferral, 0);
  const promptArea = ps.areas.find((a) => a.area.id === 'prompt-tracking'); const agentReady = state.products.filter(ready).length; const ai = state.aiSettings;
  const files = [ai.llmsPublished, ai.agentsPublished, ai.indexNowPublished].filter(Boolean).length;
  // "0 of 3" is a claim about the storefront: when the files could not be read, there is no number to show.
  const filesUnread = isLive && (!ai.agentFiles || ai.agentFiles.some((f) => /llms\.txt|agents\.md/.test(f.path) && (f.state === 'unreadable' || f.state === 'password')));
  const facts = useMemo(() => (isLive ? [] : truthFacts(state)), [state.products, state.truthResolutions, isLive]); const verified = facts.filter((f) => f.status === 'verified').length;
  const readiness = state.productReadiness.live; const referrals = ai.aiReferrals;
  return (
    <>
      <PillarSummary pillar="ai" />
      <div className="rv-tiles">
        <StatTile icon="chat" tone="accent" label="AI mention rate" value={promptArea?.score ?? null} unit={promptArea?.score != null ? '%' : undefined} spark={state.prompts[0]?.trend.map((t) => t.mentionRate)} sub={state.prompts.length ? `${state.prompts.length} tracked questions` : 'No questions tracked'} href="/ai/visibility" />
        {isLive
          ? <StatTile icon="wand" tone="success" label="AI referral visits (28 d)" value={referrals ? referrals.sessions : null} sub={referrals ? 'Google Analytics 4 · a minimum, not a full count' : ga4?.status === 'connected' ? 'Google Analytics did not answer' : 'Connect Google Analytics'} href="/integrations/ga4" />
          : <StatTile icon="wand" tone="success" label="AI referral visits (28 d)" value={ga4?.status === 'connected' ? aiVisits : null} spark={ga4?.status === 'connected' ? last28.map((d) => d.aiReferral) : undefined} sub={ga4?.status === 'connected' ? 'Google Analytics 4' : 'Connect Google Analytics'} href="/integrations/ga4" />}
        {isLive
          ? <StatTile icon="product" tone="info" label="Agent-ready products" value={readiness ? readiness.healthy : null} sub={readiness ? `of ${readiness.analyzed} checked` : 'Not checked yet. Press Check my products.'} href="/ai/products" />
          : <StatTile icon="product" tone="info" label="Agent-ready products" value={agentReady} sub={`of ${state.products.length} · description, GTIN and category`} href="/ai/products" />}
        <StatTile icon="file" tone={files === 3 ? 'success' : 'warning'} label="Discovery files live" value={filesUnread ? null : `${files}/3`} sub={filesUnread ? 'Your storefront files could not be read' : 'llms.txt, agents.md, IndexNow key'} href="/ai/crawlers" />
        {isLive
          ? <StatTile icon="check-circle" tone="neutral" label="Verified product facts" value={null} sub="Not measured for a connected store yet" href="/ai/products" />
          : <StatTile icon="check-circle" tone="success" label="Verified product facts" value={Math.round((verified / (facts.length || 1)) * 100)} unit="%" sub={`${fmtNum(verified)} of ${fmtNum(facts.length)}`} href="/ai/products" />}
      </div>
      <div className="rv-grid rv-g3">{ps.areas.map((a) => <AreaCard key={a.area.id} a={a} />)}</div>
      <div className="rv-grid rv-split-even">
        <Card source={SRC.ga4} title="AI referral traffic" subtitle="Visits that arrived from an AI assistant, from your own Google Analytics property">
          {isLive ? (referrals ? <div className="rv-col" style={{ gap: 8 }}><span className="rv-big">{fmtNum(referrals.sessions)}</span><span className="rv-muted">sessions from AI assistants in the last {referrals.days} days, as Google Analytics counted them. Assistants that answer without a link, or open pages in an app, are not counted, so the real number is higher.</span></div> : <div className="rv-empty">{ga4?.status === 'connected' ? 'Google Analytics did not return AI referral data.' : 'Connect Google Analytics to see which assistants send you traffic.'}<div style={{ marginTop: 12 }}><s-button href="/integrations/ga4">Open integrations</s-button></div></div>) : ga4?.status === 'connected' ? <LineChart area title="AI referral visits per day" xLabel="Day" yLabel="Visits" height={220} series={[{ name: 'AI referral visits', points: last28.map((d) => ({ x: d.date, y: d.aiReferral })) }]} summary={`${fmtNum(aiVisits)} visits from assistants in 28 days.`} /> : <div className="rv-empty">Connect Google Analytics to see which assistants send you traffic.<div style={{ marginTop: 12 }}><s-button href="/integrations/ga4">Open integrations</s-button></div></div>}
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
function LiveCatalog() {
  const { state, dispatch } = useStore(); const r = state.productReadiness.live;
  const tone = (pct: number): Tone => (pct >= 90 ? 'success' : pct >= 70 ? 'warning' : 'critical');
  return (
    <AreaPanel areaId="catalog-feed" views={false} alsoFindings={['agentic-attributes']} collapseSettings>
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

function Catalog() {
  const { isLive } = useStore();
  return isLive ? <LiveCatalog /> : <DemoCatalog />;
}

function DemoCatalog() {
  const { state, dispatch } = useStore(); const toast = useToast(); const P = state.products; const n = P.length || 1;
  const rows: [string, number][] = [['Has a description an assistant can quote', P.filter((p) => p.description).length], ['Has a barcode (GTIN)', P.filter((p) => p.gtin).length], ['Has a product category', P.filter((p) => p.category).length], ['Has material and dimensions as fields', P.filter((p) => p.metafields['specs.material'] && p.metafields['specs.dimensions']).length], ['Ready on all three agent checks', P.filter(ready).length]];
  const conflicts = truthFacts(state).filter((f) => f.status === 'conflict').length;
  return (
    <AreaPanel areaId="catalog-feed" views={false} alsoFindings={['agentic-attributes']} collapseSettings altTable={{ title: 'Products', ownLabel: 'Missing data', label: 'Conflicting facts', count: conflicts, subtitle: 'Facts that a product states differently in its attributes, metafields and description. Choose which source is right; assistants repeat whichever version they read first.', content: <FactsTable /> }}>
      <div className="rv-grid rv-split-even">
        <Card source={SRC.shopify} title="Catalog readiness" subtitle="Which products an assistant can find, match and act on" actions={<s-button variant="primary" onClick={() => { dispatch({ type: 'CHECK_PRODUCT_READINESS' }); toast(`Checked ${P.length} products against the three agent checks`); }}>Check my products</s-button>}>
          <div className="rv-meters">{rows.map(([label, v]) => { const pct = Math.round((v / n) * 100); return <Meter key={label} label={label} value={v} max={n} tone={pct >= 90 ? 'success' : pct >= 70 ? 'warning' : 'critical'} suffix={`${v}/${P.length} · ${pct}%`} />; })}</div>
          <p className="rv-muted" style={{ margin: '12px 0 0', fontSize: 12 }}>{state.productReadiness.checkedAt ? `Checked ${fmtDateTime(state.productReadiness.checkedAt)} against the live catalogue.` : 'Read from the last audit. Press Check my products to read the live catalogue now.'}</p>
        </Card>
        <FeedStatus />
      </div>
    </AreaPanel>
  );
}

/** AI visibility: do assistants name the store for the questions shoppers ask, who they name instead, and which questions the site answers. */
function Visibility() {
  const { state, dispatch, isLive } = useStore(); const toast = useToast();
  const [q, setQ] = useState(''); const [brand, setBrand] = useState<string | null>(null);
  const pt = state.aiSettings.promptTracking; const assistants = state.aiSettings.assistants; const maxQ = pt?.maxQueries ?? 25; const minSamples = pt?.minSamples ?? 5;
  const askers = assistants ? assistants.filter((a) => a.configured && a.selected) : null;
  const skipped = (assistants ?? []).filter((a) => !a.configured).map((a) => a.label);
  const noneSetUp = isLive && !!assistants && !assistants.some((a) => a.configured);
  const canAsk = !isLive || askers === null || askers.length > 0;
  const brandName = brand ?? (isLive ? state.onboarding.setup.brandName || state.store.name : state.store.name);
  const left = QUESTIONS.filter((x) => !state.prompts.some((p) => p.question === x));
  const question = q.trim(); const duplicate = state.prompts.some((p) => p.question.trim().toLowerCase() === question.toLowerCase());
  const track = () => { dispatch({ type: 'PROMPT_ADD', question, brand: brandName.trim() || state.store.name }); setQ(''); toast('Question tracked'); };
  return (
    <>
      {isLive && assistants && (
        <Notice tone={noneSetUp ? 'warning' : askers && askers.length === 0 ? 'warning' : 'info'} heading={noneSetUp ? 'No AI assistant is set up' : askers && askers.length === 0 ? 'No assistant is chosen for checks' : 'Assistants that will be asked'}>
          <s-paragraph>{noneSetUp ? 'This server has no assistant connected, so a tracked question cannot be asked and no mention rate can be measured. Questions you add are saved and will be asked once an assistant is set up.' : askers && askers.length === 0 ? 'Assistants are set up but none is chosen, so nothing will be asked.' : `${askers!.map((a) => a.label).join(', ')} ${askers!.length === 1 ? 'is' : 'are'} set up and will be asked.${skipped.length ? ` ${skipped.join(', ')} ${skipped.length === 1 ? 'is' : 'are'} not set up and will be skipped.` : ''}`}</s-paragraph>
        </Notice>
      )}
      <Card source={SRC.ai} title="Prompt tracking" subtitle="Ask assistants the questions your shoppers ask and record whether they name your store. Results are a mention rate across several answers; one answer is not a ranking." actions={<Pill tone={state.prompts.length ? 'success' : 'warning'}>{state.prompts.length} of {maxQ} tracked</Pill>}>
        <div className="rv-col" style={{ gap: 14 }}>
          <div className="rv-grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 220px), 1fr))', alignItems: 'end' }}>
            {isLive
              ? <s-text-field label="A question your shoppers ask" placeholder="For example: Where can I buy a linen duvet cover?" value={q} onInput={(e) => setQ(e.currentTarget.value)} />
              : <s-select label="A question your shoppers ask" value={q} onChange={(e) => setQ(e.currentTarget.value)}><s-option value="">Choose a question…</s-option>{left.map((x) => <s-option key={x} value={x}>{x}</s-option>)}</s-select>}
            {isLive
              ? <s-text-field label="Brand name to look for" value={brandName} onInput={(e) => setBrand(e.currentTarget.value)} />
              : <s-select label="Brand name to look for" value={brand || state.store.name} onChange={(e) => setBrand(e.currentTarget.value)}><s-option value="Northline Home">Northline Home</s-option><s-option value="Northline">Northline</s-option></s-select>}
            <div><s-button variant="primary" disabled={!question || (isLive && (question.length < 8 || duplicate || state.prompts.length >= maxQ))} onClick={track}>Track question</s-button></div>
          </div>
          {isLive && question && (question.length < 8 || duplicate) && <span className="rv-muted" style={{ fontSize: 12 }}>{duplicate ? 'This question is already tracked.' : 'Write the question the way a shopper would ask it.'}</span>}
          {state.prompts.length > 0 && <div className="rv-grid rv-g3">{state.prompts.map((p) => { const r = p.runs >= minSamples && p.trend.length ? p.trend[p.trend.length - 1].mentionRate : null; return (
            <div key={p.id} className="rv-tile-card">
              <div className="rv-tile-m"><Ring value={r} size={62} stroke={7} label="Mention rate" tone={r === null ? 'neutral' : r >= 50 ? 'success' : r >= 25 ? 'warning' : 'critical'}>{r === null ? '—' : `${r}%`}</Ring><div className="rv-col" style={{ flex: 1 }}><s-link href={`/ai/prompts/${p.id}`}>{p.question}</s-link><span className="rv-muted" style={{ fontSize: 12 }}>{p.brand}{isLive ? '' : ` · ${p.frequency.toLowerCase()}`} · {p.runs >= minSamples ? `${p.runs} checks` : p.runs === 0 ? 'Not asked yet' : `${minSamples - p.runs} more checks needed`}</span></div></div>
              <div className="rv-row"><s-button variant="tertiary" disabled={!canAsk} onClick={() => { dispatch({ type: 'PROMPT_RUN', id: p.id }); toast('Asked four providers'); }}>Ask now</s-button><s-button variant="tertiary" tone="critical" onClick={() => { dispatch({ type: 'PROMPT_REMOVE', id: p.id }); toast('Stopped tracking'); }}>Remove</s-button></div>
            </div>); })}</div>}
          <span className="rv-muted" style={{ fontSize: 12 }}>{isLive ? `Each check asks the assistants listed above and counts toward your AI allowance. A rate is reported once a question has been asked ${minSamples} times.` : 'Each check asks four providers and counts toward the prompt allowance. A rate is reported once a question has been asked 5 times.'} Rankvora will not invent questions.</span>
        </div>
      </Card>
      <AnswerQuality />
      <Card source={SRC.ai} title="Visibility findings" subtitle="Prompt tracking checks"><FindingsList items={findings(state, { subArea: 'prompt-tracking' })} /></Card>
    </>
  );
}

/** Product facts that disagree between sources. Rendered inside the Products card on the Product data tab. */
function FactsTable() {
  const { state, dispatch } = useStore(); const toast = useToast();
  const facts = useMemo(() => truthFacts(state), [state.products, state.truthResolutions]);
  const [view, setView] = useState<TruthFact['status']>('conflict');
  const n = (s: TruthFact['status']) => facts.filter((f) => f.status === s).length;
  const rows = useMemo(() => facts.filter((f) => f.status === view), [facts, view]);
  const t = useTableState<TruthFact>(rows, { pageSize: 10, getId: (f) => f.key, match: (f, fl, q) => (!q || f.productTitle.toLowerCase().includes(q)) && (!fl.fact || fl.fact === 'all' || f.fact === fl.fact) });
  const factNames = [...new Set(facts.map((f) => f.fact))];
  return (
    <>
        <DataTable<TruthFact>
          columns={[
            { key: 'product', title: 'Product', listSlot: 'primary', text: (f) => f.productTitle, render: (f) => <ResourceCell type="product" id={f.productId}><s-link href={`/content/products/${f.productId}`}>{f.productTitle}</s-link></ResourceCell> },
            { key: 'fact', title: 'Fact', listSlot: 'kicker', render: (f) => f.fact },
            { key: 'sources', title: 'What each source says', listSlot: 'secondary', render: (f) => f.sources.length ? <span className="rv-col" style={{ gap: 2 }}>{f.sources.map((s) => <span key={s.source} className="rv-source"><b>{s.source}</b><span>{s.value}</span>{f.resolved === s.source && <Pill tone="success">Source of truth</Pill>}</span>)}</span> : <s-text color="subdued">Not stated anywhere</s-text> },
            { key: 'action', title: 'Resolve', listSlot: 'labeled', render: (f) => f.status === 'conflict' ? <span className="rv-row" style={{ gap: 6 }}>{f.sources.map((s) => <s-button key={s.source} variant="tertiary" onClick={() => { dispatch({ type: 'TRUTH_RESOLVE', key: f.key, source: s.source }); toast(`${f.fact} for ${f.productTitle}: ${s.source} is the source of truth`); }}>Use {s.source.toLowerCase()}</s-button>)}</span> : f.status === 'missing' ? <s-link href={`/content/products/${f.productId}`}>Add on product</s-link> : <s-text color="subdued">{f.resolved ? 'Resolved by you' : 'Sources agree'}</s-text> },
          ]}
          rows={t.pageRows} getId={(f) => f.key} page={t.page} pageCount={t.pageCount} onPage={t.setPage} allRows={t.filtered} noun="facts" exportName="product-facts"
          bulkActions={view === 'conflict' ? ['Attribute', 'Metafield', 'Description'].map((src) => ({ label: `Use ${src.toLowerCase()}`, onAction: (ids: string[], clear: () => void) => { const hit = rows.filter((f) => ids.includes(f.key) && f.sources.some((x) => x.source === src)); hit.forEach((f) => dispatch({ type: 'TRUTH_RESOLVE', key: f.key, source: src })); toast(hit.length ? `${hit.length} fact${hit.length === 1 ? '' : 's'} resolved: ${src.toLowerCase()} is the source of truth` : `None of the selected facts has a ${src.toLowerCase()} value.`); if (hit.length) clear(); } })) : []}
          emptyHeading={view === 'conflict' ? 'No conflicts' : 'Nothing here'} emptyBody={view === 'conflict' ? 'Every fact that is stated in two places says the same thing.' : 'Adjust the filters to see more.'}
          filters={<s-stack direction="block" gap="small"><FilterBar><s-search-field label="Search products" labelAccessibilityVisibility="exclusive" placeholder="Search products" value={t.query} onInput={(e) => t.setQuery(e.currentTarget.value)} /><s-select label="Status" labelAccessibilityVisibility="exclusive" value={view} onChange={(e) => { setView(e.currentTarget.value as TruthFact['status']); t.setPage(0); }}><s-option value="conflict">Conflicts {n('conflict')}</s-option><s-option value="missing">Missing {n('missing')}</s-option><s-option value="verified">Verified {n('verified')}</s-option></s-select><s-select label="Fact" labelAccessibilityVisibility="exclusive" value={t.filters.fact ?? 'all'} onChange={(e) => t.setFilter('fact', e.currentTarget.value)}><s-option value="all">All facts</s-option>{factNames.map((f) => <s-option key={f} value={f}>{f}</s-option>)}</s-select></FilterBar><PageInfo page={t.page} pageCount={t.pageCount} total={t.filtered.length} pageSize={t.pageSize} noun="facts" /></s-stack>}
        />
    </>
  );
}

export function AiDiscovery() {
  const { state, isLive } = useStore(); const [tab, setTab] = useSectionTab('ai');
  // A connected store lists no fact conflicts (they are not measured), so the tab carries no badge for them.
  const conflicts = useMemo(() => (isLive ? 0 : truthFacts(state).filter((f) => f.status === 'conflict').length), [state.products, state.truthResolutions, isLive]);
  if (state.flags.loadingDemo) return <Page heading="AI Discovery"><Loading label="Loading AI discovery audit" variant="ai" /></Page>;
  // Brand mentions has no check yet for a connected store, so its tab is not offered there.
  const offered = SECTION_TABS.ai.filter((t) => t.id !== 'mentions' || state.subAreas.some((a) => a.id === 'brand-mentions'));
  const shown = offered.some((t) => t.id === tab) ? tab : 'overview';
  const tabs = offered.map((t) => ({ id: t.id, label: t.label, count: t.id === 'products' ? conflicts || undefined : t.id === 'visibility' ? state.prompts.length : t.id === 'questions' ? state.qa.length : undefined, tone: (t.id === 'products' && conflicts ? 'critical' : undefined) as Tone | undefined }));
  return (
    <Page heading="AI Discovery" description="Whether assistants and shopping agents can find your store, read it correctly and act on your products." actions={<ReanalyzeButton />}>
      <Tabs tabs={tabs} active={shown} onChange={setTab} label="AI Discovery" />
      <TabPanel id={shown}>{shown === 'visibility' ? <Visibility /> : shown === 'questions' ? <Questions /> : shown === 'mentions' ? <><Mentions /><BrandFacts /></> : shown === 'products' ? <Catalog /> : shown === 'crawlers' ? <Crawlers /> : <Overview />}</TabPanel>
    </Page>
  );
}

export function PromptDetail() {
  const { id } = useParams(); const { state, dispatch, isLive } = useStore(); const toast = useToast();
  const askers = state.aiSettings.assistants?.filter((a) => a.configured && a.selected); const canAsk = !isLive || !askers || askers.length > 0;
  const p = state.prompts.find((x) => x.id === id);
  if (!p) return <Page heading="Question not found"><Crumb href="/ai/visibility">AI discovery</Crumb><Card><div className="rv-empty">This question is no longer tracked.</div></Card></Page>;
  const latest = p.observations.slice(0, 4); const rate = p.trend.length ? p.trend[p.trend.length - 1].mentionRate : null;
  const comps = new Map<string, number>(); p.observations.forEach((o) => o.competitors.forEach((c) => comps.set(c, (comps.get(c) ?? 0) + 1)));
  const top = [...comps.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5);
  return (
    <Page heading={p.question}>
      <Crumb href="/ai">AI Discovery</Crumb><Crumb href="/ai/visibility">AI discovery</Crumb>
      <PageSub>{`${p.brand} · ${p.market} · asked ${p.runs} time${p.runs === 1 ? '' : 's'}${isLive ? '' : ` · ${p.frequency.toLowerCase()}`}`}</PageSub>
      <s-button slot="primary-action" variant="primary" disabled={!canAsk} onClick={() => { dispatch({ type: 'PROMPT_RUN', id: p.id }); toast('Asked four providers'); }}>Ask now</s-button>
      <div className="rv-tiles">
        <StatTile icon="target" tone="accent" label="Mention rate" value={rate} unit={rate !== null ? '%' : undefined} spark={p.trend.map((t) => t.mentionRate)} />
        <StatTile icon="chat" tone="info" label="Answers recorded" value={p.observations.length} />
        {!isLive && <StatTile icon="link" tone="success" label="Answers citing your store" value={p.observations.filter((o) => o.citedUrls.some((u) => u.includes(state.store.domain))).length} />}
        <StatTile icon="person" tone="warning" label="Competitors named" value={comps.size} />
      </div>
      <div className="rv-grid rv-split">
        <Card source={SRC.ai} title="Mention rate per check">{p.trend.length > 1 ? <LineChart area title="Mention rate per check" unit="%" yMin={0} yMax={100} xLabel="Check" yLabel="Mention rate" height={220} series={[{ name: 'Mention rate', points: p.trend.map((t) => ({ x: t.date, y: t.mentionRate })) }]} summary={`Latest mention rate ${rate}%.`} /> : <div className="rv-empty">A trend appears after two checks.</div>}</Card>
        <Card source={SRC.ai} title="Competitors named most" subtitle="Across every recorded answer"><div className="rv-meters">{top.map(([c, v]) => <Meter key={c} label={c} value={v} max={p.observations.length || 1} tone="warning" suffix={`${v} answers`} />)}{top.length === 0 && <span className="rv-muted">No competitors named yet.</span>}</div></Card>
      </div>
      <Card source={SRC.ai} title="Latest sample answers" subtitle={isLive ? 'Answers recorded from the assistants that were asked' : 'API samples from four providers'}>
        <div className="rv-grid rv-g2">{latest.map((o) => <div key={o.id} className="rv-tile-card"><div className="rv-tile-h"><b>{o.provider} · {o.model}</b><Pill tone={o.brandMentioned ? 'success' : 'neutral'}>{o.brandMentioned ? 'Brand mentioned' : 'Not mentioned'}</Pill></div><span>“{o.excerpt}”</span><KV items={isLive ? [['Competitors named', o.competitors.join(', ') || 'none'], ['Sampled', `${o.surface} · ${fmtDate(o.date)}`]] : [['Products', o.productsRecommended.join(', ') || 'none'], ['Cited', o.citedUrls.join(', ') || 'none'], ['Competitors', o.competitors.join(', ') || 'none'], ['Sampled', `${o.surface} · ${fmtDate(o.date)}`]]} /></div>)}{latest.length === 0 && <div className="rv-empty">No answers recorded yet.</div>}</div>
      </Card>
    </Page>
  );
}
