import { useMemo, useState } from 'react';
import { SRC } from '../../state/sources';
import { useNavigate } from 'react-router-dom';
import { useStore } from '../../state/store';
import { Page, Card, StatTile, Tabs, TabPanel, Spark, Notice } from '../../components/viz';
import { LineChart } from '../../components/charts';
import { ListTable, type BulkAction } from '../../components/table';
import { useSectionTab } from '../../components/nav';
import { SECTION_TABS } from '../../routes';
import { useToast } from '../../host/Toast';
import { fmtNum } from '../../lib/format';

function useKeywordActions() {
  const { state, dispatch } = useStore(); const toast = useToast();
  const track = (list: string[]) => { const fresh = list.filter((k) => !state.trackedKeywords.some((x) => x.keyword === k)); if (fresh.length) dispatch({ type: 'KEYWORDS_TRACK', keywords: fresh }); else toast('Already tracked'); };
  return { track };
}

interface Tracked { keyword: string; addedAt: string; position: number | null; previous: number | null; clicks: number | null; impressions: number | null; trend: number[] }

/** Which page each keyword belongs to, and where two pages compete for the same one. */
function Mapping() {
  return <Card source={`${SRC.gsc} and your Shopify pages`} title="Keyword mapping" subtitle="One keyword, one page. When two pages rank for the same keyword they split clicks."><div className="rv-empty">Not measured yet. Search Console reports have not been matched to your pages for a connected store, so Rankvora cannot say which page a keyword belongs to, which pages compete, or whether the keyword is in the title. It lists nothing rather than guess.</div></Card>;
}

function Tracker() {
  const { state, dispatch } = useStore(); const navigate = useNavigate();
  const [view, setView] = useState('all'); const gsc = state.connections.find((c) => c.id === 'gsc')?.status === 'connected';
  const rows: Tracked[] = useMemo(() => state.trackedKeywords.map((k) => { const l = k.live; return { keyword: k.keyword, addedAt: k.addedAt, position: l?.position ?? null, previous: l?.previousPosition ?? null, clicks: l ? l.clicks : null, impressions: l ? l.impressions : null, trend: (l?.history ?? []).map((h) => h.position) }; }), [state.trackedKeywords]);
  const covered = rows.filter((r) => r.position !== null); const byView = view === 'covered' ? covered : view === 'uncovered' ? rows.filter((r) => r.position === null) : rows;
  // A summary tile narrows the list further: the keywords in the top 3, the top 10, or the ones that moved up.
  const [tile, setTile] = useState<'all' | 'top3' | 'top10' | 'improved'>('all');
  const tileTest = { all: () => true, top3: (r: Tracked) => r.position !== null && r.position <= 3, top10: (r: Tracked) => r.position !== null && r.position <= 10, improved: (r: Tracked) => r.position !== null && r.previous !== null && r.position < r.previous }[tile];
  const shown = byView.filter(tileTest);
  const pickTile = (t: typeof tile) => () => { setTile(tile === t ? 'all' : t); setView('all'); window.setTimeout(() => document.getElementById('tracked-keywords')?.scrollIntoView?.({ behavior: 'smooth', block: 'start' }), 0); };
  const improved = covered.filter((r) => r.previous !== null && r.position! < r.previous).length; const avg = covered.length ? +(covered.reduce((a, r) => a + r.position!, 0) / covered.length).toFixed(1) : null;
  // The chart is the mean of the positions Search Console reported on each date, nothing smoothed or filled in.
  const livePoints = useMemo(() => { const by = new Map<string, number[]>(); state.trackedKeywords.forEach((k) => k.live?.history.forEach((h) => by.set(h.date, [...(by.get(h.date) ?? []), h.position]))); return [...by.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([date, ps]) => ({ x: date, y: +(ps.reduce((a, v) => a + v, 0) / ps.length).toFixed(1) })); }, [state.trackedKeywords]);
  const bulk: BulkAction[] = [{ label: 'Stop tracking', tone: 'critical', onAction: (ids, clear) => { dispatch({ type: 'KEYWORDS_UNTRACK', keywords: ids }); clear(); } }];
  return (
    <>
      {!gsc && <Notice tone="warning" heading="Search Console is not connected"><s-paragraph>Keywords are saved, but positions and clicks stay empty until the property is connected.</s-paragraph><s-button slot="secondary-actions" href="/integrations/gsc">Connect Search Console</s-button></Notice>}
      <div className="rv-tiles">
        <StatTile icon="hashtag" tone="info" label="Keywords tracked" value={rows.length} onClick={() => { setTile('all'); setView('all'); }} active={tile === 'all' && view === 'all'} />
        <StatTile icon="star" tone="success" label="In the top 3" value={covered.filter((r) => r.position! <= 3).length} valueTone="success" onClick={pickTile('top3')} active={tile === 'top3'} />
        <StatTile icon="target" tone="accent" label="In the top 10" value={covered.filter((r) => r.position! <= 10).length} onClick={pickTile('top10')} active={tile === 'top10'} />
        <StatTile icon="arrow-up" tone="success" label="Improved" onClick={pickTile('improved')} active={tile === 'improved'} value={improved} sub={`${covered.filter((r) => r.previous !== null).length - improved} flat or down · against the period before`} />
        <StatTile icon="sort" tone="warning" label="Average position" value={avg} />
      </div>
      <div className="rv-grid rv-split">
        <Card source={SRC.gsc} title="Average position" subtitle="Across tracked keywords with ranking data. Lower is better.">
          {livePoints.length > 1 ? <LineChart area invertY title="Average position per day" xLabel="Day" yLabel="Position" height={210} yMin={1} series={[{ name: 'Average position', points: livePoints }]} summary={`Average position went from ${livePoints[0].y} to ${livePoints[livePoints.length - 1].y} over the dates Search Console reported.`} /> : <div className="rv-empty">Search Console has not reported enough days to draw a trend yet.</div>}
        </Card>
        <Card title="What to do with this">
          <ul className="rv-list">
            <li><span className="rv-col" style={{ gap: 2 }}><span className="rv-strong">Find more keywords</span><span className="rv-muted" style={{ fontSize: 12 }}>Keywords from your Setup that are not tracked yet.</span></span><s-button onClick={() => navigate('/keywords/suggestions')}>Suggestions</s-button></li>
          </ul>
        </Card>
      </div>
      <div id="tracked-keywords"><Card source={`Positions and clicks: ${SRC.gsc}`} title="Tracked keywords" subtitle="Positions, clicks and impressions as Search Console reported them for the last 90 days" flush>
        <div style={{ padding: '0 14px 4px' }}><Tabs inCard label="Coverage" active={view} onChange={setView} tabs={[{ id: 'all', label: 'All', count: rows.length }, { id: 'covered', label: 'Covered', count: covered.length }, { id: 'uncovered', label: 'Uncovered', count: rows.length - covered.length }]} /></div>
        <ListTable<Tracked> key={`${view}:${tile}`} rows={shown} getId={(r) => r.keyword} noun="keywords" exportName="tracked-keywords" search={(r) => r.keyword} placeholder="Search keywords" bulkActions={bulk} emptyHeading="No keywords here" emptyBody="Track keywords from Suggestions or GSC Data Analysis."
          columns={[
            { key: 'keyword', title: 'Keyword', listSlot: 'primary', render: (r) => r.keyword },
            { key: 'position', title: 'Position', format: 'numeric', render: (r) => (r.position === null ? '—' : r.position.toFixed(1)) },
            { key: 'change', title: 'Change', listSlot: 'inline', text: (r) => (r.position === null || r.previous === null ? '' : String(+(r.previous - r.position).toFixed(1))), render: (r) => { if (r.position === null) return <s-badge tone="neutral">No search data</s-badge>; if (r.previous === null) return <s-badge tone="neutral">No earlier data</s-badge>; const ch = +(r.previous - r.position).toFixed(1); return ch === 0 ? <s-badge tone="neutral">No change</s-badge> : <s-badge tone={ch > 0 ? 'success' : 'critical'}>{ch > 0 ? `▲ ${ch}` : `▼ ${Math.abs(ch)}`}</s-badge>; } },
            { key: 'trend', title: 'Trend', listSlot: 'labeled', text: (r) => r.trend.join(' '), render: (r) => (r.trend.length ? <Spark points={r.trend} invert tone={r.previous === null || r.position! <= r.previous ? 'success' : 'critical'} width={90} height={26} label={`Position trend for ${r.keyword}`} /> : <s-text color="subdued">No data</s-text>) },
            { key: 'clicks', title: 'Clicks', format: 'numeric', render: (r) => (r.clicks === null ? '—' : fmtNum(r.clicks)) },
            { key: 'imps', title: 'Impressions', format: 'numeric', render: (r) => (r.impressions === null ? '—' : fmtNum(r.impressions)) },
          ]} />
      </Card></div>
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
  return <LiveSuggestions />;
}

function Competitors() {
  return <Card title="Competitors" subtitle="Which keywords competitors rank for that you do not, and which sites link to them but not to you"><div className="rv-empty">Not measured. Rankvora has no keyword or link data for other sites, so it shows no competitors, no keyword gap and no link gap. To see how assistants name your competitors, open AI visibility.<div style={{ marginTop: 12 }}><s-button href="/ai/visibility">Open AI visibility</s-button></div></div></Card>;
}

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
  return <LiveGsc />;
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
