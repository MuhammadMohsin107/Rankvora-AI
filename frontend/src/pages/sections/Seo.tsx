import { useStore } from '../../state/store';
import { SRC } from '../../state/sources';
import { useNavigate, useParams } from 'react-router-dom';
import { useToast } from '../../host/Toast';
import { ListTable } from '../../components/table';
import { pillarScore } from '../../state/scoring';
import { findings } from '../../state/selectors';
import { Page, Card, StatTile, Pill } from '../../components/viz';
import { Loading, ErrorState } from '../../components/ui';
import { LineChart } from '../../components/charts';
import { SECTION_TABS } from '../../routes';
import { AreaPanel, AreaCard, FindingsList, PillarSummary, ReanalyzeButton } from './shared';
import { IndexingTools } from './Indexing';
import { fmtDate, fmtNum, fmtRelative } from '../../fixtures/util';

function Backlinks() {
  const { state, isLive } = useStore(); const b = state.backlinks; const toast = useToast(); const navigate = useNavigate();
  // A connected store has no backlink data to show, and the area's own notice already says so: no card promising a snapshot.
  if (!b && isLive) return null;
  if (!b) return <Card source={SRC.links} title="Backlink profile"><div className="rv-empty">No backlink snapshot yet. It is collected with the first audit.</div></Card>;
  const broken = b.domains.filter((d) => d.targetStatus !== 200);
  return (
    <>
      <Card source={SRC.links} title="Backlink profile" subtitle={`${b.source} · observed ${fmtRelative(b.observedAt)}`}>
        <div className="rv-grid rv-split-even">
          <div className="rv-tiles" style={{ alignContent: 'start' }}>
            <StatTile icon="globe" tone="info" label="Referring domains" value={b.referringDomains} spark={b.history.map((h) => h.referringDomains)} />
            <StatTile icon="link" tone="accent" label="Total links" value={b.totalLinks} sub={`${(b.totalLinks / b.referringDomains).toFixed(1)} per domain`} />
            <StatTile icon="arrow-up" tone="success" label="New domains (30 d)" value={b.newDomains} valueTone="success" />
            <StatTile icon="arrow-down" tone="critical" label="Lost domains (30 d)" value={b.lostDomains} valueTone={b.lostDomains ? 'critical' : undefined} />
          </div>
          <LineChart area title="Referring domains over 12 weeks" xLabel="Week" yLabel="Domains" yMin={Math.min(...b.history.map((h) => h.referringDomains)) - 10} series={[{ name: 'Referring domains', points: b.history.map((h) => ({ x: h.date, y: h.referringDomains })) }]} summary={`Referring domains grew from ${b.history[0].referringDomains} to ${b.history[b.history.length - 1].referringDomains} in 12 weeks.`} height={220} />
        </div>
      </Card>
      <div className="rv-grid rv-split">
        <Card source={SRC.links} title="Referring domains" subtitle="New, lost and long-standing links, with the page each one points at" flush>
          <ListTable rows={b.domains} getId={(d) => d.domain} noun="domains" exportName="referring-domains" pageSize={8} search={(d) => `${d.domain} ${d.anchor} ${d.targetUrl}`} placeholder="Search domains, anchors or pages"
            bulkActions={[{ label: 'Prepare redirects', icon: 'redo', onAction: (ids) => { const broken = b.domains.filter((d) => ids.includes(d.domain) && d.targetStatus !== 200).length; if (!broken) { toast('None of the selected domains links to a missing page.'); return; } navigate('/issue/backlink-404'); } }]}
            columns={[
              { key: 'domain', title: 'Domain', listSlot: 'primary', render: (d) => d.domain },
              { key: 'anchor', title: 'Anchor text', listSlot: 'secondary', render: (d) => d.anchor },
              { key: 'target', title: 'Links to', listSlot: 'labeled', render: (d) => d.targetUrl },
              { key: 'links', title: 'Links', format: 'numeric', render: (d) => d.links },
              { key: 'status', title: 'Target', listSlot: 'inline', text: (d) => `HTTP ${d.targetStatus}`, render: (d) => <s-badge tone={d.targetStatus === 200 ? 'success' : 'critical'}>HTTP {d.targetStatus}</s-badge> },
              { key: 'change', title: 'Change', listSlot: 'inline', text: (d) => d.change, render: (d) => <s-badge tone={d.change === 'new' ? 'success' : d.change === 'lost' ? 'critical' : 'neutral'}>{d.change === 'new' ? 'New' : d.change === 'lost' ? 'Lost' : 'Stable'}</s-badge> },
              { key: 'seen', title: 'Last seen', listSlot: 'labeled', render: (d) => fmtDate(d.lastSeen) },
            ]} />

        </Card>
        <Card source={`${SRC.links} and ${SRC.crawl}`} title="Linked pages that return 404" subtitle={`${broken.length} domains send visitors to pages that no longer exist`} actions={<Pill tone={b.landingPageProblems.length ? 'warning' : 'success'}>{b.landingPageProblems.length} URLs</Pill>}>
          <ul className="rv-list">{b.landingPageProblems.map((p) => <li key={p.url} style={{ alignItems: 'flex-start' }}><span className="rv-col" style={{ gap: 2 }}><span className="rv-strong">{p.url}</span><span className="rv-muted" style={{ fontSize: 12 }}>{p.linkingDomains} linking domain{p.linkingDomains === 1 ? '' : 's'} · {p.suggestion}</span></span><Pill tone="critical">{p.status}</Pill></li>)}</ul>
          <div className="rv-row" style={{ marginTop: 14 }}><s-button href="/issue/backlink-404">Review prepared redirects</s-button></div>
          <p className="rv-muted" style={{ margin: '10px 0 0', fontSize: 12 }}>Link counts are fictional demo data. They are not a Google metric and never feed the score on their own.</p>
        </Card>
      </div>
    </>
  );
}

export function Seo() {
  const { state } = useStore(); const { tab } = useParams();
  // A tab whose area the store does not have (no check for it yet) shows the overview instead.
  const def = SECTION_TABS.seo.find((t) => t.id === tab && state.subAreas.some((a) => a.id === t.id));
  if (state.flags.loadingDemo) return <Page heading="SEO"><Loading label="Loading SEO audit" variant="pillar" /></Page>;
  if (def) {
    const area = state.subAreas.find((a) => a.id === def.id);
    return (
      <Page heading={def.label} description={area?.description}>
        <AreaPanel key={def.id} areaId={def.id}>{def.id === 'backlinks' && <Backlinks />}{def.id === 'sitemap-indexability' && <IndexingTools />}</AreaPanel>
      </Page>
    );
  }
  const ps = pillarScore('seo', state); const all = findings(state, { pillar: 'seo' });
  return (
    <Page heading="SEO" description={`Search snippets, structured data, indexing${state.subAreas.some((a) => a.id === 'backlinks') ? ', links and backlinks' : ' and links'} across ${fmtNum(state.store.counts.publicUrls)} public URLs. Open an area to see its issues, settings and history.`} actions={<ReanalyzeButton />}>
      {state.flags.errorDemo && <ErrorState heading="Findings could not be refreshed">The last request to the audit store timed out. Showing the previous results.</ErrorState>}
      <PillarSummary pillar="seo" />
      <div className="rv-grid rv-g3">{SECTION_TABS.seo.map((t) => { const a = ps.areas.find((x) => x.area.id === t.id); return a ? <AreaCard key={t.id} a={a} /> : null; })}</div>
      <Card source={SRC.audit} title="SEO issues" subtitle="Across every area, worst first"><FindingsList items={all} /></Card>
    </Page>
  );
}
