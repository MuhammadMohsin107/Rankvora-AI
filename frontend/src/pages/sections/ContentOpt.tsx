import { useStore } from '../../state/store';
import { SRC } from '../../state/sources';
import { pillarScore } from '../../state/scoring';
import { findings, resourceChecks, checkSummary } from '../../state/selectors';
import { Page, Card, StatTile, Tabs, TabPanel, Pill, Meter, Embedded } from '../../components/viz';
import { Loading } from '../../components/ui';
import { useSectionTab } from '../../components/nav';
import { SECTION_TABS } from '../../routes';
import { AreaCard, FindingsList, PillarSummary, ReanalyzeButton } from './shared';
import { ProductsInventory, CollectionsInventory, PagesInventory, ArticlesInventory } from '../catalog/inventories';
import { fmtRelative } from '../../fixtures/util';
import type { ResourceType } from '../../state/types';

function Home() {
  const { state } = useStore(); const ps = pillarScore('content', state); const all = findings(state, { pillar: 'content' });
  const recent = state.batches.filter((b) => b.kind === 'change' && ['verified', 'rolled-back'].includes(b.status)).slice(0, 4);
  const P = state.products; const n = P.length || 1;
  const cover: [string, number, number][] = [['Products with a description', P.filter((p) => p.description.length >= 200).length, P.length], ['Products with a meta description', P.filter((p) => p.seoDescription).length, P.length], ['Products with image alt text', P.filter((p) => p.imageAlt).length, P.length], ['Products with 3 or more images', P.filter((p) => p.imageCount >= 3).length, P.length], ['Collections with an introduction', state.collections.filter((c) => c.description.length >= 80).length, state.collections.length], ['Articles updated in the last year', state.articles.filter((a) => a.status === 'published' && Date.now() - new Date(a.updatedAt).getTime() < 365 * 86400000).length, state.articles.filter((a) => a.status === 'published').length]];
  return (
    <>
      <PillarSummary pillar="content" />
      <div className="rv-grid rv-g3">{ps.areas.map((a) => <AreaCard key={a.area.id} a={a} />)}</div>
      <div className="rv-grid rv-split">
        <Card source={SRC.audit} title="Content findings" subtitle="Across products, collections, articles and pages"><FindingsList items={all} /></Card>
        <div className="rv-stack">
          <Card source={SRC.shopify} title="Catalogue coverage" subtitle={`${n} products · ${state.collections.length} collections · ${state.articles.length} articles`}><div className="rv-meters">{cover.map(([label, v, max]) => { const pct = max ? Math.round((v / max) * 100) : 0; return <Meter key={label} label={label} value={v} max={max || 1} tone={pct >= 90 ? 'success' : pct >= 60 ? 'warning' : 'critical'} suffix={`${v}/${max} · ${pct}%`} />; })}</div></Card>
          <Card source={SRC.activity} title="Recent changes" subtitle="Saved from fixes and the editor" actions={<s-button href="/content/history">History</s-button>}>
            <ul className="rv-list">{recent.map((b) => <li key={b.id}><span className="rv-col" style={{ gap: 2 }}><s-link href={`/content/history/${b.id}`}>{b.title}</s-link><span className="rv-muted" style={{ fontSize: 12 }}>{b.changes.length} change{b.changes.length === 1 ? '' : 's'} · {fmtRelative(b.updatedAt)}</span></span><Pill tone={b.status === 'verified' ? 'success' : 'neutral'}>{b.status === 'verified' ? 'Saved' : 'Undone'}</Pill></li>)}{recent.length === 0 && <li><span className="rv-muted">Fixes and edits you save appear here, each with an Undo.</span></li>}</ul>
          </Card>
        </div>
      </div>
    </>
  );
}

function InventoryStats({ type, ids, noun }: { type: ResourceType; ids: string[]; noun: string }) {
  const { state } = useStore();
  const sums = ids.map((id) => checkSummary(resourceChecks(state, type, id)));
  const critical = sums.filter((s) => s.critical > 0).length; const warn = sums.filter((s) => s.critical === 0 && s.warnings > 0).length; const pass = sums.filter((s) => s.failed === 0 && s.assessed > 0).length;
  const rates = sums.filter((s) => s.passRate !== null).map((s) => s.passRate!); const avg = rates.length ? Math.round(rates.reduce((a, b) => a + b, 0) / rates.length) : null;
  return (
    <div className="rv-tiles">
      <StatTile icon="list-bulleted" tone="info" label={`${noun} analyzed`} value={ids.length} />
      <StatTile icon="alert-diamond" tone="critical" label="With critical issues" value={critical} valueTone={critical ? 'critical' : undefined} />
      <StatTile icon="alert-triangle" tone="warning" label="Need improvement" value={warn} valueTone={warn ? 'warning' : undefined} />
      <StatTile icon="check-circle" tone="success" label="Passing every check" value={pass} valueTone="success" />
      <StatTile icon="target" tone="accent" label="Average checks passed" value={avg} unit={avg !== null ? '%' : undefined} />
    </div>
  );
}

export function ContentOpt() {
  const { state } = useStore(); const [tab, setTab] = useSectionTab('content');
  if (state.flags.loadingDemo) return <Page heading="Content Optimization"><Loading label="Loading content audit" variant="content" /></Page>;
  const counts: Record<string, number | undefined> = { products: state.products.length, collections: state.collections.length, articles: state.articles.length, pages: state.pages.length };
  const tabs = SECTION_TABS.content.map((t) => ({ id: t.id, label: t.label, count: counts[t.id] }));
  return (
    <Page heading="Content Optimization" description="Improve the content you already have: descriptions, search listings, images and articles. Open any row to edit it and see its score." actions={<ReanalyzeButton />}>
      <Tabs tabs={tabs} active={tab} onChange={setTab} label="Content Optimization" />
      <TabPanel id={tab}>
        {tab === 'home' && <Home />}
        {tab === 'products' && <><InventoryStats type="product" ids={state.products.map((p) => p.id)} noun="Products" /><Embedded><ProductsInventory /></Embedded></>}
        {tab === 'collections' && <><InventoryStats type="collection" ids={state.collections.map((p) => p.id)} noun="Collections" /><Embedded><CollectionsInventory /></Embedded></>}
        {tab === 'articles' && <><InventoryStats type="article" ids={state.articles.map((p) => p.id)} noun="Articles" /><Embedded><ArticlesInventory /></Embedded></>}
        {tab === 'pages' && <><InventoryStats type="page" ids={state.pages.map((p) => p.id)} noun="Pages" /><Embedded><PagesInventory /></Embedded></>}
      </TabPanel>
    </Page>
  );
}
