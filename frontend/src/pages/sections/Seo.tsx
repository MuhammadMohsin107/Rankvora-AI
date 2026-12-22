import { useStore } from '../../state/store';
import { SRC } from '../../state/sources';
import { useParams } from 'react-router-dom';
import { pillarScore } from '../../state/scoring';
import { findings } from '../../state/selectors';
import { Page, Card } from '../../components/viz';
import { SECTION_TABS } from '../../routes';
import { AreaPanel, AreaCard, FindingsList, PillarSummary, ReanalyzeButton } from './shared';
import { IndexingTools } from './Indexing';
import { fmtNum } from '../../lib/format';

export function Seo() {
  const { state } = useStore(); const { tab } = useParams();
  // A tab whose area the store does not have (no check for it yet) shows the overview instead.
  const def = SECTION_TABS.seo.find((t) => t.id === tab && state.subAreas.some((a) => a.id === t.id));
  if (def) {
    const area = state.subAreas.find((a) => a.id === def.id);
    return (
      <Page heading={def.label} description={area?.description}>
        <AreaPanel key={def.id} areaId={def.id}>{def.id === 'sitemap-indexability' && <IndexingTools />}</AreaPanel>
      </Page>
    );
  }
  const ps = pillarScore('seo', state); const all = findings(state, { pillar: 'seo' });
  return (
    <Page heading="SEO" description={`Search snippets, structured data, indexing and links across ${fmtNum(state.store.counts.publicUrls)} public URLs. Open an area to see its issues, settings and history.`} actions={<ReanalyzeButton />}>
      <PillarSummary pillar="seo" />
      <div className="rv-grid rv-g3">{SECTION_TABS.seo.map((t) => { const a = ps.areas.find((x) => x.area.id === t.id); return a ? <AreaCard key={t.id} a={a} /> : null; })}</div>
      <Card source={SRC.audit} title="SEO issues" subtitle="Across every area, worst first"><FindingsList items={all} /></Card>
    </Page>
  );
}
