import { useMemo, useState } from 'react';
import { SRC } from '../../state/sources';
import { useNavigate } from 'react-router-dom';
import { useStore } from '../../state/store';
import { ideasFor, competitorsFixture, keywordGapFixture, sitemapsFixture, type KeywordIdea } from '../../fixtures/extras';
import { Page, Card, StatTile, Tabs, TabPanel, Pill, Spark, Meter, Notice, type Tone } from '../../components/viz';
import { LineChart } from '../../components/charts';
import { ListTable, type BulkAction } from '../../components/table';
import { useSectionTab } from '../../components/nav';
import { SECTION_TABS } from '../../routes';
import { useToast } from '../../host/Toast';
import { fmtDate, fmtNum, daysAgo, isoDate } from '../../fixtures/util';

const compTone: Record<string, Tone> = { Low: 'success', Medium: 'caution', High: 'critical' };
const DEMO = 'Search volume, difficulty and competitor positions are demo estimates. Positions and clicks for your own keywords come from the connected Search Console property.';

function useKeywordActions() {
  const { state, dispatch } = useStore(); const toast = useToast();
  const track = (list: string[]) => { const fresh = list.filter((k) => !state.trackedKeywords.some((x) => x.keyword === k)); if (fresh.length) dispatch({ type: 'KEYWORDS_TRACK', keywords: fresh }); toast(fresh.length ? `${fresh.length} keyword${fresh.length === 1 ? '' : 's'} added to the rank tracker` : 'Already tracked'); };
  const plan = (list: string[]) => { const fresh = list.filter((k) => !state.plans.some((p) => p.keyword === k)); fresh.forEach((k) => dispatch({ type: 'PLAN_CREATE', keyword: k })); toast(fresh.length ? `${fresh.length} content plan${fresh.length === 1 ? '' : 's'} built in AI Content Studio` : 'Each of these already has a content plan'); };
  return { track, plan };
}

interface Tracked { keyword: string; addedAt: string; position: number | null; previous: number | null; clicks: number; impressions: number; url: string; trend: number[] }
const serpFeature = (r: { keyword: string; position: number | null }) => (r.position === null ? '' : r.keyword.length % 4 === 0 ? (r.position <= 5 ? 'Won: featured snippet' : 'Snippet held by others') : r.keyword.length % 3 === 0 ? (r.position <= 8 ? 'Won: People also ask' : 'People also ask') : '');
const LINK_GAP = [{ domain: 'design-milk-like.test', links: ['oakandlinen.test', 'hearthfurniture.test'], kind: 'Magazine' }, { domain: 'thewirecutter-like.test', links: ['hearthfurniture.test'], kind: 'Review site' }, { domain: 'remodelista-like.test', links: ['oakandlinen.test', 'smallspace-living.test'], kind: 'Magazine' }, { domain: 'made-in-usa-directory.test', links: ['brooklyn-woodworks.test', 'hearthfurniture.test'], kind: 'Directory' }, { domain: 'apartment-guide-like.test', links: ['smallspace-living.test'], kind: 'Guide' }];

/** Which page each keyword belongs to, and where two pages compete for the same one. */
function Mapping() {
  const { state, isLive } = useStore(); const { plan } = useKeywordActions();
  const rows = useMemo(() => { const tracked = state.trackedKeywords.map((k) => k.keyword); const all = [...new Set([...state.queries.map((q) => q.query), ...tracked])]; return all.map((k, i) => { const q = state.queries.find((x) => x.query === k); const rival = q && i % 5 === 1 ? (q.url.startsWith('/products') ? '/collections/dining' : '/blogs/journal/oak-vs-walnut-which-wood-is-right-for-your-home') : ''; return { keyword: k, page: q?.url ?? '', rival, inTitle: !!q && i % 3 !== 2, status: !q ? 'No page' : rival ? 'Two pages compete' : 'Mapped' }; }); }, [state.queries, state.trackedKeywords]);
  const count = (st: string) => rows.filter((r) => r.status === st).length;
  if (isLive) return <Card source={`${SRC.gsc} and your Shopify pages`} title="Keyword mapping" subtitle="One keyword, one page. When two pages rank for the same keyword they split clicks."><div className="rv-empty">Not measured yet. Search Console reports have not been matched to your pages for a connected store, so Rankvora cannot say which page a keyword belongs to, which pages compete, or whether the keyword is in the title. It lists nothing rather than guess.</div></Card>;
  return (
    <>
      <div className="rv-tiles">
        <StatTile icon="hashtag" tone="info" label="Keywords" value={rows.length} />
        <StatTile icon="check-circle" tone="success" label="Mapped to one page" value={count('Mapped')} valueTone="success" />
        <StatTile icon="duplicate" tone="warning" label="Two pages compete" value={count('Two pages compete')} valueTone={count('Two pages compete') ? 'warning' : undefined} />
        <StatTile icon="alert-triangle" tone="critical" label="No page" value={count('No page')} valueTone={count('No page') ? 'critical' : undefined} />
        <StatTile icon="text" tone="accent" label="Keyword in the title" value={rows.filter((r) => r.inTitle).length} sub={`of ${rows.filter((r) => r.page).length} mapped`} />
      </div>
      <Card source={`${SRC.gsc} and your Shopify pages`} title="Keyword mapping" subtitle="One keyword, one page. When two pages rank for the same keyword they split clicks." flush>
        <ListTable rows={rows} getId={(r) => r.keyword} noun="keywords" exportName="keyword-mapping" search={(r) => `${r.keyword} ${r.page}`} placeholder="Search keywords or pages"
          bulkActions={[{ label: 'Build content plans', icon: 'wand', onAction: (ids, clear) => { plan(ids); clear(); } }]}
          columns={[
            { key: 'keyword', title: 'Keyword', listSlot: 'primary', render: (r) => r.keyword },
            { key: 'page', title: 'Target page', listSlot: 'secondary', text: (r) => r.page, render: (r) => (r.page ? <s-link href={`/seo/url${r.page === '/' ? '' : r.page}`}>{r.page}</s-link> : <s-text color="subdued">None</s-text>) },
            { key: 'rival', title: 'Also ranking', listSlot: 'labeled', render: (r) => r.rival || '—' },
            { key: 'title', title: 'In the title', listSlot: 'inline', text: (r) => (r.inTitle ? 'Yes' : 'No'), render: (r) => (r.page ? <s-badge tone={r.inTitle ? 'success' : 'warning'}>{r.inTitle ? 'Yes' : 'No'}</s-badge> : '—') },
            { key: 'status', title: 'Status', listSlot: 'inline', text: (r) => r.status, render: (r) => <s-badge tone={r.status === 'Mapped' ? 'success' : r.status === 'No page' ? 'critical' : 'warning'}>{r.status}</s-badge> },
          ]} />
      </Card>
    </>
  );
}

function Tracker() {
  const { state, dispatch, isLive } = useStore(); const toast = useToast(); const navigate = useNavigate(); const { plan } = useKeywordActions();
  const [view, setView] = useState('all'); const gsc = state.connections.find((c) => c.id === 'gsc')?.status === 'connected';
  const rows: Tracked[] = useMemo(() => state.trackedKeywords.map((k) => { if (isLive) { const l = k.live; return { keyword: k.keyword, addedAt: k.addedAt, position: l?.position ?? null, previous: l?.previousPosition ?? null, clicks: l?.clicks ?? 0, impressions: l?.impressions ?? 0, url: '', trend: (l?.history ?? []).map((h) => h.position) }; } const q = gsc ? state.queries.find((x) => x.query === k.keyword) : undefined; const trend = q ? Array.from({ length: 8 }, (_, i) => +(q.previous + ((q.position - q.previous) * i) / 7 + Math.sin(i * 1.7 + q.query.length) * 0.5).toFixed(1)) : []; return { keyword: k.keyword, addedAt: k.addedAt, position: q?.position ?? null, previous: q?.previous ?? null, clicks: q?.clicks ?? 0, impressions: q?.impressions ?? 0, url: q?.url ?? '', trend }; }), [state.trackedKeywords, state.queries, gsc, isLive]);
  const covered = rows.filter((r) => r.position !== null); const shown = view === 'covered' ? covered : view === 'uncovered' ? rows.filter((r) => r.position === null) : rows;
  const improved = covered.filter((r) => r.previous !== null && r.position! < r.previous).length; const avg = covered.length ? +(covered.reduce((a, r) => a + r.position!, 0) / covered.length).toFixed(1) : null;
  const weeks = Array.from({ length: 8 }, (_, i) => isoDate(daysAgo((7 - i) * 7)));
  // For a connected store the chart is the mean of the positions Search Console reported on each date, nothing smoothed or filled in.
  const livePoints = useMemo(() => { const by = new Map<string, number[]>(); state.trackedKeywords.forEach((k) => k.live?.history.forEach((h) => by.set(h.date, [...(by.get(h.date) ?? []), h.position]))); return [...by.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([date, ps]) => ({ x: date, y: +(ps.reduce((a, v) => a + v, 0) / ps.length).toFixed(1) })); }, [state.trackedKeywords]);
  const bulk: BulkAction[] = [...(isLive ? [] : [{ label: 'Build content plans', icon: 'wand', onAction: (ids: string[], clear: () => void) => { plan(ids); clear(); } }]), { label: 'Stop tracking', tone: 'critical', onAction: (ids, clear) => { dispatch({ type: 'KEYWORDS_UNTRACK', keywords: ids }); toast(`Stopped tracking ${ids.length} keyword${ids.length === 1 ? '' : 's'}`); clear(); } }];
  return (
    <>
      {!gsc && <Notice tone="warning" heading="Search Console is not connected"><s-paragraph>Keywords are saved, but positions and clicks stay empty until the property is connected.</s-paragraph><s-button slot="secondary-actions" href="/integrations/gsc">Connect Search Console</s-button></Notice>}
      <div className="rv-tiles">
        <StatTile icon="hashtag" tone="info" label="Keywords tracked" value={rows.length} />
        <StatTile icon="star" tone="success" label="In the top 3" value={covered.filter((r) => r.position! <= 3).length} valueTone="success" />
        <StatTile icon="target" tone="accent" label="In the top 10" value={covered.filter((r) => r.position! <= 10).length} />
        <StatTile icon="arrow-up" tone="success" label={isLive ? 'Improved' : 'Improved (28 d)'} value={improved} sub={isLive ? `${covered.filter((r) => r.previous !== null).length - improved} flat or down · against the period before` : `${covered.length - improved} flat or down`} />
        <StatTile icon="sort" tone="warning" label="Average position" value={avg} />
      </div>
      <div className="rv-grid rv-split">
        <Card source={SRC.gsc} title="Average position" subtitle="Across tracked keywords with ranking data. Lower is better.">
          {isLive ? (livePoints.length > 1 ? <LineChart area invertY title="Average position per day" xLabel="Day" yLabel="Position" height={210} yMin={1} series={[{ name: 'Average position', points: livePoints }]} summary={`Average position went from ${livePoints[0].y} to ${livePoints[livePoints.length - 1].y} over the dates Search Console reported.`} /> : <div className="rv-empty">Search Console has not reported enough days to draw a trend yet.</div>) : covered.length ? <LineChart area invertY title="Average position per week" xLabel="Week" yLabel="Position" height={210} yMin={1} series={[{ name: 'Average position', points: weeks.map((w, i) => ({ x: w, y: +(covered.reduce((a, r) => a + r.trend[i], 0) / covered.length).toFixed(1) })) }]} summary={`Average position moved from ${(covered.reduce((a, r) => a + r.trend[0], 0) / covered.length).toFixed(1)} to ${avg} in 8 weeks.`} /> : <div className="rv-empty">No ranking data yet.</div>}
        </Card>
        <Card title="What to do with this">
          <ul className="rv-list">
            {!isLive && <li><span className="rv-col" style={{ gap: 2 }}><span className="rv-strong">Turn rankings into content</span><span className="rv-muted" style={{ fontSize: 12 }}>Build a topic cluster from a keyword that sits on page two.</span></span><s-button onClick={() => navigate('/studio/planner')}>Keyword strategy</s-button></li>}
            <li><span className="rv-col" style={{ gap: 2 }}><span className="rv-strong">Write for an uncovered keyword</span><span className="rv-muted" style={{ fontSize: 12 }}>{rows.length - covered.length} tracked keyword{rows.length - covered.length === 1 ? ' has' : 's have'} no ranking page.</span></span><s-button onClick={() => navigate('/studio/generator')}>Generate a blog post</s-button></li>
            <li><span className="rv-col" style={{ gap: 2 }}><span className="rv-strong">Find more keywords</span><span className="rv-muted" style={{ fontSize: 12 }}>Ideas from a seed keyword or from competitors.</span></span><s-button onClick={() => navigate('/keywords/suggestions')}>Suggestions</s-button></li>
          </ul>
        </Card>
      </div>
      <Card source={`Positions and clicks: ${SRC.gsc}. Search volume and difficulty: ${SRC.keywords}`} title="Tracked keywords" subtitle={isLive ? 'Positions, clicks and impressions as Search Console reported them for the last 90 days' : 'Positions are averages over the last 28 days'} flush>
        <div style={{ padding: '0 14px 4px' }}><Tabs inCard label="Coverage" active={view} onChange={setView} tabs={[{ id: 'all', label: 'All', count: rows.length }, { id: 'covered', label: 'Covered', count: covered.length }, { id: 'uncovered', label: 'Uncovered', count: rows.length - covered.length }]} /></div>
        <ListTable<Tracked> key={view} rows={shown} getId={(r) => r.keyword} noun="keywords" exportName="tracked-keywords" search={(r) => `${r.keyword} ${r.url}`} placeholder="Search keywords or pages" bulkActions={bulk} emptyHeading="No keywords here" emptyBody="Track keywords from Suggestions, Competitor Analysis or GSC Data Analysis."
          columns={[
            { key: 'keyword', title: 'Keyword', listSlot: 'primary', render: (r) => r.keyword },
            { key: 'position', title: 'Position', format: 'numeric', render: (r) => (r.position === null ? '—' : r.position.toFixed(1)) },
            { key: 'change', title: 'Change', listSlot: 'inline', text: (r) => (r.position === null || r.previous === null ? '' : String(+(r.previous - r.position).toFixed(1))), render: (r) => { if (r.position === null) return <s-badge tone="neutral">{isLive ? 'No search data' : 'Not ranking'}</s-badge>; if (r.previous === null) return <s-badge tone="neutral">No earlier data</s-badge>; const ch = +(r.previous - r.position).toFixed(1); return ch === 0 ? <s-badge tone="neutral">No change</s-badge> : <s-badge tone={ch > 0 ? 'success' : 'critical'}>{ch > 0 ? `▲ ${ch}` : `▼ ${Math.abs(ch)}`}</s-badge>; } },
            { key: 'trend', title: 'Trend', listSlot: 'labeled', text: (r) => r.trend.join(' '), render: (r) => (r.trend.length ? <Spark points={r.trend} invert tone={r.previous === null || r.position! <= r.previous ? 'success' : 'critical'} width={90} height={26} label={`Position trend for ${r.keyword}`} /> : <s-text color="subdued">No data</s-text>) },
            { key: 'clicks', title: 'Clicks', format: 'numeric', render: (r) => fmtNum(r.clicks) },
            { key: 'imps', title: 'Impressions', format: 'numeric', render: (r) => fmtNum(r.impressions) },
            ...(isLive ? [] : [{ key: 'serp', title: 'Search features', listSlot: 'inline' as const, text: (r: Tracked) => serpFeature(r), render: (r: Tracked) => { const f = serpFeature(r); return f ? <s-badge tone={f.startsWith('Won') ? 'success' : 'info'}>{f}</s-badge> : '—'; } }]),
            ...(isLive ? [] : [{ key: 'url', title: 'Ranking page', listSlot: 'secondary' as const, render: (r: Tracked) => (r.url ? <s-link href={`/seo/url${r.url === '/' ? '' : r.url}`}>{r.url}</s-link> : <s-text color="subdued">None</s-text>) }]),
          ]} />
      </Card>
    </>
  );
}

/** For a connected store: only the keywords the merchant gave in Setup that are not tracked yet. Volume, trend and competition are not available, so none is shown. */
function LiveSuggestions() {
  const { state } = useStore(); const { track } = useKeywordActions();
  const rows = (state.keywordSuggestions ?? []).filter((k) => !state.trackedKeywords.some((x) => x.keyword === k)).map((keyword) => ({ keyword }));
  return (
    <Card title="Keywords to track" subtitle="Keywords you gave in Setup that are not in the rank tracker yet. Rankvora has no search-volume or competition data, so it does not suggest new ones or show estimates." flush>
      <ListTable rows={rows} getId={(r) => r.keyword} noun="keywords" exportName="keyword-suggestions" search={(r) => r.keyword} placeholder="Filter keywords"
        emptyHeading="Nothing to add" emptyBody="Every keyword from your Setup is already tracked. You can add more from the Tracker or Search Console data."
        bulkActions={[{ label: 'Track selected', icon: 'plus', onAction: (ids, clear) => { track(ids); clear(); } }]}
        columns={[
          { key: 'keyword', title: 'Keyword', listSlot: 'primary', render: (r) => r.keyword },
          { key: 'collect', title: 'Collect', listSlot: 'inline', text: () => '', render: (r) => <s-button icon="plus" accessibilityLabel={`Track ${r.keyword}`} onClick={() => track([r.keyword])} /> },
        ]} />
    </Card>
  );
}

function Suggestions() {
  const { isLive } = useStore();
  return isLive ? <LiveSuggestions /> : <DemoSuggestions />;
}

function DemoSuggestions() {
  const { state } = useStore(); const { track, plan } = useKeywordActions();
  const [input, setInput] = useState(''); const [seed, setSeed] = useState(''); const [market, setMarket] = useState('US'); const [comp, setComp] = useState('all'); const [error, setError] = useState('');
  const ideas = useMemo(() => (seed ? ideasFor(seed).filter((i) => comp === 'all' || i.competition === comp) : []), [seed, comp]);
  const search = () => { const v = input.trim().toLowerCase(); if (v.length < 3) { setError('Enter a keyword of at least 3 characters.'); return; } setError(''); setSeed(v); };
  const tracked = (k: string) => state.trackedKeywords.some((x) => x.keyword === k);
  return (
    <>
      <Card>
        <div className="rv-col" style={{ gap: 12 }}>
          <div className="rv-searchrow">
            <div className="grow"><s-text-field label="Seed keyword" labelAccessibilityVisibility="exclusive" placeholder="Enter keyword" value={input} error={error || undefined} onInput={(e) => { setInput(e.currentTarget.value); setError(''); }} /></div>
            <div><s-select label="Market" labelAccessibilityVisibility="exclusive" value={market} onChange={(e) => setMarket(e.currentTarget.value)}><s-option value="US">United States</s-option><s-option value="CA">Canada</s-option></s-select></div>
            <div><s-select label="Competition" labelAccessibilityVisibility="exclusive" value={comp} onChange={(e) => setComp(e.currentTarget.value)}><s-option value="all">Any competition</s-option><s-option value="Low">Low</s-option><s-option value="Medium">Medium</s-option><s-option value="High">High</s-option></s-select></div>
            <s-button variant="primary" icon="search" onClick={search}>Search</s-button>
          </div>
          {!seed && <div className="rv-row" style={{ gap: 6 }}><span className="rv-muted">Try:</span>{state.onboarding.setup.targetKeywords.slice(0, 4).map((k) => <s-button key={k} variant="tertiary" onClick={() => { setInput(k); setSeed(k); }}>{k}</s-button>)}</div>}
          {seed && <span><span className="rv-strong rv-t-info">Suggestion:</span> choose keywords with high search volume and low competition.</span>}
        </div>
      </Card>
      {seed ? (
        <Card source={SRC.keywords} title={`Ideas for “${seed}”`} subtitle={`${ideas.length} keywords · ${market === 'US' ? 'United States' : 'Canada'} · English`} flush>
          <ListTable<KeywordIdea> key={seed + comp} rows={ideas} getId={(i) => i.keyword} noun="keywords" exportName={`keyword-ideas-${seed.replace(/\s+/g, '-')}`} search={(i) => i.keyword} placeholder="Filter ideas"
            bulkActions={[{ label: 'Track selected', icon: 'plus', onAction: (ids, clear) => { track(ids); clear(); } }, { label: 'Build content plans', icon: 'wand', onAction: (ids, clear) => { plan(ids); clear(); } }]}
            columns={[
              { key: 'keyword', title: 'Keyword', listSlot: 'primary', render: (i) => i.keyword },
              { key: 'volume', title: 'Volume (year)', format: 'numeric', render: (i) => fmtNum(i.volume) },
              { key: 'monthly', title: 'Avg. monthly searches', format: 'numeric', render: (i) => fmtNum(i.monthly) },
              { key: 'trend', title: 'Trend', listSlot: 'labeled', text: (i) => `${i.trend}%`, render: (i) => <span className="rv-row" style={{ gap: 8, flexWrap: 'nowrap' }}><span className={i.trend >= 0 ? 'rv-t-success' : 'rv-t-critical'} style={{ minWidth: 52, fontVariantNumeric: 'tabular-nums' }}>{i.trend >= 0 ? '▲' : '▼'} {Math.abs(i.trend)}%</span><Spark points={i.points} tone="info" width={90} height={26} label={`Search trend for ${i.keyword}`} /></span> },
              { key: 'comp', title: 'Competition', listSlot: 'inline', text: (i) => i.competition, render: (i) => <Pill tone={compTone[i.competition]}>{i.competition}</Pill> },
              { key: 'collect', title: 'Collect', listSlot: 'inline', text: () => '', render: (i) => (tracked(i.keyword) ? <s-badge tone="success">Tracked</s-badge> : <s-button icon="plus" accessibilityLabel={`Track ${i.keyword}`} onClick={() => track([i.keyword])} />) },
              { key: 'apply', title: 'Apply', listSlot: 'inline', text: () => '', render: (i) => <s-button icon="wand" accessibilityLabel={`Build a content plan for ${i.keyword}`} onClick={() => plan([i.keyword])} /> },
            ]} />
          <p className="rv-muted" style={{ margin: 0, padding: '10px 16px 14px', fontSize: 12 }}>{DEMO}</p>
        </Card>
      ) : (
        <Card><div className="rv-grid rv-split-even" style={{ alignItems: 'center', padding: '18px 8px' }}>
          <div className="rv-col" style={{ gap: 12 }}><h2 className="rv-h3" style={{ fontSize: 18 }}>Keyword suggestions</h2><ul className="rv-feature" style={{ fontSize: 14, gap: 10 }}><li><s-icon type="search" size="small" />Enter a seed keyword related to your business</li><li><s-icon type="chart-line" size="small" />See keyword ideas with volume, trend and competition</li><li><s-icon type="wand" size="small" />Track the good ones or turn them into a content plan</li></ul></div>
          <div className="rv-hero-tint"><div className="rv-col" style={{ gap: 8 }}>{['oak dining table', 'best oak dining table', 'oak dining table for small spaces'].map((k, i) => <div key={k} className="rv-row rv-between" style={{ background: '#fff', borderRadius: 10, padding: '8px 12px', flexWrap: 'nowrap' }}><span>{k}</span><span className="rv-row" style={{ gap: 10, flexWrap: 'nowrap' }}><Spark points={[30, 34, 31, 40, 44, 42, 50, 55 - i * 6]} width={70} height={22} label="Example trend" /><Pill tone={i === 0 ? 'caution' : 'success'}>{i === 0 ? 'Medium' : 'Low'}</Pill></span></div>)}</div></div>
        </div></Card>
      )}
    </>
  );
}

function Competitors() {
  const { isLive } = useStore();
  return isLive ? <Card title="Competitors" subtitle="Which keywords competitors rank for that you do not, and which sites link to them but not to you"><div className="rv-empty">Not measured. Rankvora has no keyword or link data for other sites, so it shows no competitors, no keyword gap and no link gap. To see how assistants name your competitors, open AI visibility.<div style={{ marginTop: 12 }}><s-button href="/ai/visibility">Open AI visibility</s-button></div></div></Card> : <DemoCompetitors />;
}

function DemoCompetitors() {
  const { track, plan } = useKeywordActions(); const [domain, setDomain] = useState('all');
  const gap = keywordGapFixture.filter((g) => domain === 'all' || g.domain === domain);
  return (
    <>
      <div className="rv-grid rv-g2">{competitorsFixture.map((c) => { const ahead = c.yourAvg < c.theirAvg; return (
        <div key={c.domain} className="rv-tile-card">
          <div className="rv-tile-h"><b>{c.domain}</b><Pill tone={ahead ? 'success' : 'warning'}>{ahead ? 'You rank higher' : 'They rank higher'}</Pill></div>
          <div className="rv-meters"><Meter label="Shared keywords" value={c.shared} max={160} tone="info" suffix={String(c.shared)} /><Meter label="Their search visibility" value={c.visibility} tone={c.visibility > 40 ? 'warning' : 'neutral'} suffix={`${c.visibility}%`} /></div>
          <div className="rv-tile-foot"><span>Their average position {c.theirAvg}</span><span>Yours {c.yourAvg}</span></div>
          <div><s-button variant="tertiary" onClick={() => setDomain(c.domain)}>See keyword gap</s-button></div>
        </div>); })}</div>
      <Card source={SRC.keywords} title="Keyword gap" subtitle="Keywords a competitor ranks for on page one where your store has no ranking page" actions={<s-select label="Competitor" labelAccessibilityVisibility="exclusive" value={domain} onChange={(e) => setDomain(e.currentTarget.value)}><s-option value="all">All competitors</s-option>{competitorsFixture.map((c) => <s-option key={c.domain} value={c.domain}>{c.domain}</s-option>)}</s-select>} flush>
        <ListTable key={domain} rows={gap} getId={(g) => g.keyword} noun="keywords" exportName="keyword-gap" search={(g) => `${g.keyword} ${g.domain}`} placeholder="Search the gap"
          bulkActions={[{ label: 'Track selected', icon: 'plus', onAction: (ids, clear) => { track(ids); clear(); } }, { label: 'Build content plans', icon: 'wand', onAction: (ids, clear) => { plan(ids); clear(); } }]}
          columns={[
            { key: 'keyword', title: 'Keyword', listSlot: 'primary', render: (g) => g.keyword },
            { key: 'domain', title: 'Ranks for it', listSlot: 'secondary', render: (g) => g.domain },
            { key: 'position', title: 'Their position', format: 'numeric', render: (g) => g.position },
            { key: 'monthly', title: 'Avg. monthly searches', format: 'numeric', render: (g) => fmtNum(g.monthly) },
            { key: 'comp', title: 'Competition', listSlot: 'inline', text: (g) => g.competition, render: (g) => <Pill tone={compTone[g.competition]}>{g.competition}</Pill> },
          ]} />
        <p className="rv-muted" style={{ margin: 0, padding: '10px 16px 14px', fontSize: 12 }}>Competitor domains and their positions are fictional. {DEMO}</p>
      </Card>
      <Card source={SRC.links} title="Link gap" subtitle="Sites that link to a competitor but not to you" flush>
        <ListTable rows={LINK_GAP} getId={(g) => g.domain} noun="sites" exportName="link-gap" columns={[{ key: 'domain', title: 'Site', listSlot: 'primary', render: (g) => g.domain }, { key: 'kind', title: 'Type', listSlot: 'kicker', render: (g) => g.kind }, { key: 'links', title: 'Links to', listSlot: 'secondary', render: (g) => g.links.join(', ') }]} />
      </Card>
    </>
  );
}

const METRICS = [{ id: 'clicks', label: 'Total clicks' }, { id: 'impressions', label: 'Total impressions' }, { id: 'ctr', label: 'Average CTR' }, { id: 'position', label: 'Average position' }] as const;
/** Real Search Console query rows only. The page, country and device breakdowns, the daily chart and the sitemap list are not read for a connected store, so they are not drawn. */
function LiveGsc() {
  const { state } = useStore(); const { track } = useKeywordActions(); const gsc = state.connections.find((c) => c.id === 'gsc'); const q = state.queries;
  if (gsc?.status !== 'connected') return <Card><div className="rv-col" style={{ gap: 10 }}><h2 className="rv-h3" style={{ fontSize: 18 }}>Connect Google Search Console</h2><p className="rv-muted" style={{ margin: 0 }}>Connecting syncs clicks, impressions and positions for your own site, so you can see which queries earn traffic.{gsc?.error ? ` ${gsc.error}` : ''}</p><div className="rv-row"><s-button variant="primary" href="/integrations/gsc">{gsc?.status === 'expired' ? 'Reconnect' : 'Connect'} Search Console</s-button></div></div></Card>;
  const clicks = q.reduce((a, x) => a + x.clicks, 0), imps = q.reduce((a, x) => a + x.impressions, 0); const pos = imps ? q.reduce((a, x) => a + x.position * x.impressions, 0) / imps : null;
  return (
    <>
      <div className="rv-tiles">
        <StatTile icon="cursor" tone="info" label="Clicks" value={q.length ? clicks : null} sub={`From the ${q.length} queries below, last 90 days`} />
        <StatTile icon="view" tone="accent" label="Impressions" value={q.length ? imps : null} />
        <StatTile icon="target" tone="success" label="Click-through rate" value={imps ? +((clicks / imps) * 100).toFixed(1) : null} unit={imps ? '%' : undefined} />
        <StatTile icon="sort" tone="warning" label="Average position" value={pos === null ? null : +pos.toFixed(1)} />
      </div>
      <Card source={SRC.gsc} title="Search queries" subtitle={`${gsc.property ?? 'Search Console property'} · web search · last 90 days`} flush>
        <ListTable rows={q} getId={(r) => r.query} noun="queries" exportName="search-console-queries" search={(r) => r.query} placeholder="Search queries"
          emptyHeading="No queries yet" emptyBody="Search Console has not reported any queries for this property in the last 90 days."
          bulkActions={[{ label: 'Track selected', icon: 'plus', onAction: (ids, clear) => { track(ids); clear(); } }]}
          columns={[
            { key: 'key', title: 'Query', listSlot: 'primary', render: (r) => r.query },
            { key: 'clicks', title: 'Clicks', format: 'numeric', render: (r) => fmtNum(r.clicks) },
            { key: 'imps', title: 'Impressions', format: 'numeric', render: (r) => fmtNum(r.impressions) },
            { key: 'ctr', title: 'CTR', format: 'numeric', render: (r) => `${((r.clicks / (r.impressions || 1)) * 100).toFixed(1)}%` },
            { key: 'pos', title: 'Position', format: 'numeric', render: (r) => r.position.toFixed(1) },
          ]} />
      </Card>
    </>
  );
}

function GscAnalysis() {
  const { isLive } = useStore();
  return isLive ? <LiveGsc /> : <DemoGsc />;
}

function DemoGsc() {
  const { state } = useStore(); const toast = useToast(); const { track, plan } = useKeywordActions();
  const gsc = state.connections.find((c) => c.id === 'gsc'); const [days, setDays] = useState('28'); const [metric, setMetric] = useState<(typeof METRICS)[number]['id']>('clicks'); const [dim, setDim] = useState('queries');
  if (gsc?.status !== 'connected') return (
    <Card><div className="rv-grid rv-split-even" style={{ alignItems: 'center', padding: '10px 4px' }}>
      <div className="rv-col" style={{ gap: 10 }}><h2 className="rv-h3" style={{ fontSize: 18 }}>Connect Google Search Console</h2><p className="rv-muted" style={{ margin: 0 }}>Connecting syncs clicks, impressions and positions for your own site, so you can see which queries and pages earn traffic and where the gaps are.{gsc?.error ? ` ${gsc.error}` : ''}</p><div className="rv-row"><s-button variant="primary" href="/integrations/gsc">{gsc?.status === 'expired' ? 'Reconnect' : 'Connect'} Search Console</s-button><s-button href="/support">Contact us</s-button></div><span className="rv-muted" style={{ fontSize: 12 }}>The connection is simulated in this preview: you pick a property, and no credentials are requested.</span></div>
      <ul className="rv-feature" style={{ fontSize: 14, gap: 10 }}><li><s-icon type="chart-line" size="small" />Sync your search performance data</li><li><s-icon type="search" size="small" />See ranking keywords and traffic trends</li><li><s-icon type="target" size="small" />Find keyword gaps and content opportunities</li></ul>
    </div></Card>
  );
  const n = Number(days); const d = state.traffic.slice(-n); const prev = state.traffic.slice(-2 * n, -n);
  const sum = (list: typeof d, k: 'organicClicks' | 'impressions') => list.reduce((a, x) => a + x[k], 0);
  const clicks = sum(d, 'organicClicks'), imps = sum(d, 'impressions'); const q = state.queries; const basePos = q.reduce((a, x) => a + x.position * x.impressions, 0) / (q.reduce((a, x) => a + x.impressions, 0) || 1);
  const posAt = (i: number, len: number) => +(basePos + 1.2 - (i / len) * 1.2 + Math.sin(i / 3) * 0.35).toFixed(1);
  const values: Record<string, string> = { clicks: fmtNum(clicks), impressions: fmtNum(imps), ctr: `${((clicks / imps) * 100).toFixed(1)}%`, position: basePos.toFixed(1) };
  const delta = (cur: number, old: number) => (old ? Math.round(((cur - old) / old) * 100) : 0); const deltas: Record<string, number> = { clicks: delta(clicks, sum(prev, 'organicClicks')), impressions: delta(imps, sum(prev, 'impressions')), ctr: 0, position: 0 };
  const series = d.map((x, i) => ({ x: x.date, y: metric === 'clicks' ? x.organicClicks : metric === 'impressions' ? x.impressions : metric === 'ctr' ? +((x.organicClicks / x.impressions) * 100).toFixed(1) : posAt(i, d.length) }));
  const scale = n / 28; const pages = [...new Set(q.map((x) => x.url))].map((url) => { const list = q.filter((x) => x.url === url); const c = list.reduce((a, x) => a + x.clicks, 0), im = list.reduce((a, x) => a + x.impressions, 0); return { key: url, clicks: Math.round(c * scale), impressions: Math.round(im * scale), position: +(list.reduce((a, x) => a + x.position * x.impressions, 0) / im).toFixed(1) }; });
  const split = (shares: [string, number, number][]) => shares.map(([key, share, pos]) => ({ key, clicks: Math.round(clicks * share), impressions: Math.round(imps * share * (pos > basePos ? 1.15 : 0.95)), position: pos }));
  const rowsBy: Record<string, { key: string; clicks: number; impressions: number; position: number }[]> = { queries: q.map((x) => ({ key: x.query, clicks: Math.round(x.clicks * scale), impressions: Math.round(x.impressions * scale), position: x.position })), pages, countries: split([['United States', 0.81, +(basePos - 0.6).toFixed(1)], ['Canada', 0.12, +(basePos + 1.9).toFixed(1)], ['United Kingdom', 0.03, +(basePos + 9.4).toFixed(1)], ['Australia', 0.02, +(basePos + 11.2).toFixed(1)], ['Other', 0.02, +(basePos + 14).toFixed(1)]]), devices: split([['Mobile', 0.62, +(basePos + 0.8).toFixed(1)], ['Desktop', 0.34, +(basePos - 1.1).toFixed(1)], ['Tablet', 0.04, +(basePos + 0.3).toFixed(1)]]) };
  const dimLabel: Record<string, string> = { queries: 'Query', pages: 'Page', countries: 'Country', devices: 'Device' };
  const bulk: BulkAction[] = dim === 'queries' ? [{ label: 'Track selected', icon: 'plus', onAction: (ids, clear) => { track(ids); clear(); } }, { label: 'Build content plans', icon: 'wand', onAction: (ids, clear) => { plan(ids); clear(); } }] : [];
  return (
    <>
      <Card source={SRC.gsc} title="Website performance" subtitle={`${gsc.property ?? 'Search Console property'} · web search`} actions={<s-select label="Period" labelAccessibilityVisibility="exclusive" value={days} onChange={(e) => setDays(e.currentTarget.value)}><s-option value="7">Last 7 days</s-option><s-option value="28">Last 28 days</s-option><s-option value="90">Last 90 days</s-option></s-select>}>
        <div className="rv-col" style={{ gap: 14 }}>
          <div className="rv-metrics" role="tablist" aria-label="Metric">{METRICS.map((m) => <button key={m.id} type="button" role="tab" aria-selected={metric === m.id} className="rv-metric" onClick={() => setMetric(m.id)}><span className="rv-muted">{m.label}</span><span className="rv-big" style={{ fontSize: 22 }}>{values[m.id]}</span>{deltas[m.id] !== 0 && <span className={`rv-delta ${deltas[m.id] > 0 ? 'up' : 'down'}`}>{deltas[m.id] > 0 ? '▲' : '▼'} {Math.abs(deltas[m.id])}%</span>}</button>)}</div>
          <LineChart area invertY={metric === 'position'} title={`${METRICS.find((m) => m.id === metric)!.label} per day`} unit={metric === 'ctr' ? '%' : ''} xLabel="Day" yLabel={METRICS.find((m) => m.id === metric)!.label} height={230} yMin={metric === 'position' ? 1 : 0} series={[{ name: METRICS.find((m) => m.id === metric)!.label, points: series }]} summary={`${values.clicks} clicks from ${values.impressions} impressions in the last ${n} days. Average position ${values.position}.`} />
        </div>
      </Card>
      <Card source={SRC.gsc} title="Data analysis" subtitle="The same period, broken down four ways" flush>
        <div style={{ padding: '0 14px 4px' }}><Tabs inCard label="Dimension" active={dim} onChange={setDim} tabs={[{ id: 'queries', label: 'Queries', count: rowsBy.queries.length }, { id: 'pages', label: 'Pages', count: rowsBy.pages.length }, { id: 'countries', label: 'Countries' }, { id: 'devices', label: 'Devices' }]} /></div>
        <ListTable key={dim + days} rows={rowsBy[dim]} getId={(r) => r.key} noun={dim} exportName={`search-console-${dim}`} search={dim === 'queries' || dim === 'pages' ? (r) => r.key : undefined} placeholder={`Search ${dim}`} bulkActions={bulk}
          columns={[
            { key: 'key', title: dimLabel[dim], listSlot: 'primary', render: (r) => r.key },
            { key: 'clicks', title: 'Clicks', format: 'numeric', render: (r) => fmtNum(r.clicks) },
            { key: 'imps', title: 'Impressions', format: 'numeric', render: (r) => fmtNum(r.impressions) },
            { key: 'ctr', title: 'CTR', format: 'numeric', render: (r) => `${((r.clicks / (r.impressions || 1)) * 100).toFixed(1)}%` },
            { key: 'pos', title: 'Position', format: 'numeric', render: (r) => r.position.toFixed(1) },
          ]} />
      </Card>
      <Card source={SRC.gsc} title="Sitemaps" subtitle="As submitted to Search Console" actions={<s-button icon="plus" onClick={() => toast('Sitemap submission is simulated in this preview.')}>Add a sitemap</s-button>} flush>
        <ListTable rows={sitemapsFixture} getId={(m) => m.path} noun="sitemaps" exportName="sitemaps" bulkActions={[{ label: 'Resubmit', icon: 'refresh', onAction: (ids, clear) => { toast(`${ids.length} sitemap${ids.length === 1 ? '' : 's'} resubmitted (simulated)`); clear(); } }]}
          columns={[
            { key: 'path', title: 'Sitemap', listSlot: 'primary', render: (m) => m.path },
            { key: 'type', title: 'Type', listSlot: 'kicker', render: (m) => m.type },
            { key: 'submitted', title: 'Submitted', listSlot: 'labeled', render: (m) => fmtDate(daysAgo(m.submitted)) },
            { key: 'read', title: 'Last read', listSlot: 'labeled', render: (m) => fmtDate(daysAgo(m.lastRead)) },
            { key: 'status', title: 'Status', listSlot: 'inline', text: (m) => m.status, render: (m) => <s-badge tone={m.status === 'Success' ? 'success' : 'warning'}>{m.status}</s-badge> },
            { key: 'urls', title: 'Discovered URLs', format: 'numeric', render: (m) => fmtNum(m.urls) },
          ]} />
      </Card>
    </>
  );
}

export function Keywords() {
  const { state } = useStore(); const [tab, setTab] = useSectionTab('keywords');
  const tabs = SECTION_TABS.keywords.map((t) => ({ id: t.id, label: t.label, count: t.id === 'tracker' ? state.trackedKeywords.length : undefined }));
  return (
    <Page heading="Keyword Research" description="Track where you rank, find new keywords, see what competitors rank for, and read your Search Console data in one place.">
      <Tabs tabs={tabs} active={tab} onChange={setTab} label="Keyword Research" />
      <TabPanel id={tab}>{tab === 'tracker' ? <Tracker /> : tab === 'mapping' ? <Mapping /> : tab === 'suggestions' ? <Suggestions /> : tab === 'competitors' ? <Competitors /> : <GscAnalysis />}</TabPanel>
    </Page>
  );
}
