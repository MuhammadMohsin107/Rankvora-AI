import { ResourceCell } from '../../components/ResourceThumb';
import { ListTable } from '../../components/table';
import { useStore } from '../../state/store';
import { Page, Card, Tabs, TabPanel, Embedded } from '../../components/viz';
import { savedScore } from '../../state/seoScore';
import { ScoreBadge } from '../catalog/inventories';
import { PublishBadge } from '../../components/ui';
import { useSectionTab } from '../../components/nav';
import { SECTION_TABS } from '../../routes';
import { ArticleCalendar } from '../catalog/articles';
import { fmtDate } from '../../lib/format';

/** The tabs of this section that read something real. The keyword planner, article writer and automation have no server operation, so they are not offered. */
const TABS = SECTION_TABS.studio.filter((t) => t.id === 'articles' || t.id === 'calendar');

/** The blog articles of the connected store, with their score and publish dates. */
function Articles() {
  const { state } = useStore();
  const rows = state.articles;
  const score = (id: string) => savedScore(state, 'article', id)?.overall ?? null;
  return (
    <Card source={'Your Shopify blog'} title="Articles" subtitle={`${rows.length} articles · ${rows.filter((a) => a.status === 'published').length} published · ${rows.filter((a) => a.status === 'scheduled').length} scheduled`} flush>
      <ListTable rows={rows} getId={(a) => a.id} noun="articles" exportName="articles" pageSize={10} search={(a) => `${a.title} ${a.keyword ?? ''}`} placeholder="Search articles or keywords" emptyHeading="No articles yet" emptyBody="Your Shopify blog has no articles. Articles you publish there appear here after the next sync."
        columns={[
          { key: 'title', title: 'Article', listSlot: 'primary', text: (a) => a.title, render: (a) => <ResourceCell type="article" id={a.id} sub={a.keyword ? `Keyword: ${a.keyword}` : undefined}><s-link href={`/studio/articles/${a.id}`}>{a.title}</s-link></ResourceCell> },
          { key: 'score', title: 'Page score', listSlot: 'labeled', text: (a) => (a.body ? String(score(a.id) ?? '') : ''), render: (a) => <ScoreBadge value={a.body ? score(a.id) : null} /> },
          { key: 'date', title: 'Publish date', listSlot: 'labeled', render: (a) => (a.publishedAt ? fmtDate(a.publishedAt) : a.scheduledFor ? fmtDate(a.scheduledFor) : 'No date') },
          { key: 'status', title: 'Status', listSlot: 'inline', text: (a) => a.status, render: (a) => <PublishBadge status={a.status} /> },
          { key: 'edit', title: 'Action', listSlot: 'inline', render: (a) => <s-link href={`/studio/articles/${a.id}`}>{a.body ? 'Edit' : 'Open'}</s-link> },
        ]} />
    </Card>
  );
}

export function Studio() {
  const { state } = useStore(); const [routeTab, setTab] = useSectionTab('studio');
  const tab = TABS.some((t) => t.id === routeTab) ? routeTab : 'articles';
  const tabs = TABS.map((t) => ({ id: t.id, label: t.label, count: t.id === 'articles' ? state.articles.length : undefined }));
  return (
    <Page heading="AI Content Studio" description="The blog articles on your Shopify store and when they are published. Rankvora does not write or publish articles for you.">
      <Tabs tabs={tabs} active={tab} onChange={setTab} label="AI Content Studio" />
      <TabPanel id={tab}>{tab === 'calendar' ? <Embedded><ArticleCalendar /></Embedded> : <Articles />}</TabPanel>
    </Page>
  );
}
