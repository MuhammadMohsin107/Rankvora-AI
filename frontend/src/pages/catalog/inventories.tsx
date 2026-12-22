import { useEffect, useMemo, useState } from 'react';
import { SRC } from '../../state/sources';
import { savedScore, scoreTone, scoreLabel } from '../../state/seoScore';
import { ResourceCell } from '../../components/ResourceThumb';
import { Page, Card } from '../../components/viz';
import { useStore } from '../../state/store';
import { resourceChecks, checkSummary, findings } from '../../state/selectors';
import { PublishBadge } from '../../components/ui';
import { useTableState, DataTable, PageInfo, SortSelect, FilterBar } from '../../components/table';
import { FixDialog, type FixItem } from '../../components/FixDialog';
import { canFixNow } from '../sections/shared';
import { useToast } from '../../host/Toast';
import { fmtDate, fmtRelative } from '../../lib/format';
import type { ResourceType } from '../../state/types';

/** Page score as one badge, the same on every list. */
export function ScoreBadge({ value }: { value: number | null }) { return value === null ? <s-text color="subdued">Not scored</s-text> : <s-badge tone={scoreTone(value)}>{value} · {scoreLabel(value)}</s-badge>; }

interface Item { id: string; title: string; updatedAt: string; status: string }
interface Row { item: Item; sub: string; score: number | null; critical: number; warnings: number; assessed: number; extra: string }
interface Config { type: ResourceType; title: string; noun: string; items: Item[]; sub: (id: string) => string; path: string;
  /** One list-specific filter, shown in the same place on every list. */
  filter?: { label: string; all: string; options: [string, string][]; value: (id: string) => string[] } }

/**
 * The one list design for products, collections, articles and pages: the same columns in the same order, the same
 * filters, the same bulk bar. Tick rows and choose Fix selected to fix everything Rankvora can change on them.
 */
export type IssueFilter = 'all' | 'critical' | 'warnings' | 'passing';
interface InventoryProps { status?: IssueFilter; onStatus?: (s: IssueFilter) => void }

function Inventory({ cfg, status, onStatus }: { cfg: Config; status?: IssueFilter; onStatus?: (s: IssueFilter) => void }) {
  const { state, dispatch } = useStore(); const toast = useToast(); const [fix, setFix] = useState<FixItem[] | null>(null);
  const rows = useMemo<Row[]>(() => cfg.items.map((item) => { const sum = checkSummary(resourceChecks(state, cfg.type, item.id)); return { item, sub: cfg.sub(item.id), score: savedScore(state, cfg.type, item.id)?.overall ?? null, critical: sum.critical, warnings: sum.warnings, assessed: sum.assessed, extra: (cfg.filter?.value(item.id) ?? []).join('|') }; }), [state, cfg.type]); // eslint-disable-line react-hooks/exhaustive-deps
  const t = useTableState<Row>(rows, { pageSize: 10, initialSort: 'work', getId: (r) => r.item.id,
    match: (r, f, q) => (!q || r.item.title.toLowerCase().includes(q) || r.sub.toLowerCase().includes(q)) && (!f.status || f.status === 'all' || (f.status === 'critical' ? r.critical > 0 : f.status === 'warnings' ? r.critical === 0 && r.warnings > 0 : r.critical + r.warnings === 0 && r.assessed > 0)) && (!f.extra || f.extra === 'all' || r.extra.split('|').includes(f.extra)),
    sortValue: (r, k) => k === 'work' ? r.score : k === 'best' ? (r.score === null ? null : -r.score) : k === 'updated' ? -new Date(r.item.updatedAt).getTime() : k === 'title' ? r.item.title : null });
  // The summary tiles above the list set this filter; it follows them, and the select below reports back to them.
  useEffect(() => { if (status !== undefined) t.setFilter('status', status); }, [status]); // eslint-disable-line react-hooks/exhaustive-deps
  const fixable = findings(state).filter(canFixNow);
  // Every fixable issue that touches the ticked rows goes into one confirmation; a field is never written twice.
  const fixRows = (ids: string[]) => { const seen = new Set<string>(); const items = fixable.map((f) => ({ issueId: f.issue.id, resourceIds: f.result.affectedIds.filter((id) => ids.includes(id) && !seen.has(`${f.issue.field}:${id}`) && seen.add(`${f.issue.field}:${id}`)) })).filter((i) => i.resourceIds.length); if (!items.length) { toast(`The selected ${cfg.noun} have nothing Rankvora can fix for you. Open one to edit it.`); return false; } setFix(items); return true; };
  const scan = state.scans.find((s) => s.status !== 'running'); const flagged = rows.filter((r) => r.critical + r.warnings > 0).length;
  return (
    <Page heading={cfg.title}>
      <Card source={`${SRC.shopify}. Page score calculated by Rankvora.`} title={cfg.title} subtitle={`${rows.length} ${cfg.noun} · ${flagged} with issues · ${scan ? `analyzed ${fmtRelative(scan.startedAt)}` : 'not analyzed yet'}`} actions={<s-button icon="refresh" onClick={() => dispatch({ type: 'SYNC_SHOPIFY' })}>Reload</s-button>} flush>
        <DataTable<Row>
          columns={[
            { key: 'title', title: cfg.title.replace(/s$/, ''), listSlot: 'primary', text: (r) => r.item.title, render: (r) => <ResourceCell type={cfg.type} id={r.item.id} sub={r.sub}><s-link href={`${cfg.path}/${r.item.id}`}>{r.item.title}</s-link></ResourceCell> },
            { key: 'score', title: 'Page score', listSlot: 'labeled', text: (r) => (r.score === null ? '' : String(r.score)), render: (r) => <ScoreBadge value={r.score} /> },
            { key: 'issues', title: 'Issues', listSlot: 'secondary', text: (r) => `${r.critical} critical, ${r.warnings} warnings`, render: (r) => <span className="rv-row" style={{ gap: 6 }}>{r.critical > 0 && <s-badge tone="critical">{r.critical} critical</s-badge>}{r.warnings > 0 && <s-badge tone="warning">{r.warnings} to improve</s-badge>}{r.critical + r.warnings === 0 && (r.assessed ? <s-badge tone="success">No issues</s-badge> : <s-text color="subdued">Not checked</s-text>)}</span> },
            { key: 'status', title: 'Status', listSlot: 'inline', text: (r) => r.item.status, render: (r) => <PublishBadge status={r.item.status} /> },
            { key: 'updated', title: 'Last updated', listSlot: 'labeled', text: (r) => r.item.updatedAt.slice(0, 10), render: (r) => fmtDate(r.item.updatedAt) },
            { key: 'action', title: 'Action', listSlot: 'inline', text: () => 'Edit', render: (r) => <s-link href={`${cfg.path}/${r.item.id}`}>Edit</s-link> },
          ]}
          rows={t.pageRows} getId={(r) => r.item.id} page={t.page} pageCount={t.pageCount} onPage={t.setPage} allRows={t.filtered} noun={cfg.noun} exportName={cfg.noun.replace(/\s+/g, '-')}
          emptyHeading={`No ${cfg.noun} match`} emptyBody="Change the search or the filters."
          bulkActions={[{ label: 'Fix selected', icon: 'wand', onAction: (ids, clear) => { if (fixRows(ids)) clear(); } }]}
          filters={<s-stack direction="block" gap="small"><FilterBar>
            <s-search-field label={`Search ${cfg.noun}`} labelAccessibilityVisibility="exclusive" placeholder={`Search ${cfg.noun}`} value={t.query} onInput={(e) => t.setQuery(e.currentTarget.value)} />
            <s-select label="Issues" labelAccessibilityVisibility="exclusive" value={t.filters.status ?? 'all'} onChange={(e) => { t.setFilter('status', e.currentTarget.value); onStatus?.(e.currentTarget.value as IssueFilter); }}><s-option value="all">All {rows.length}</s-option><s-option value="critical">Critical issues {rows.filter((r) => r.critical > 0).length}</s-option><s-option value="warnings">To improve {rows.filter((r) => r.critical === 0 && r.warnings > 0).length}</s-option><s-option value="passing">No issues {rows.filter((r) => r.critical + r.warnings === 0 && r.assessed > 0).length}</s-option></s-select>
            {cfg.filter && <s-select label={cfg.filter.label} labelAccessibilityVisibility="exclusive" value={t.filters.extra ?? 'all'} onChange={(e) => t.setFilter('extra', e.currentTarget.value)}><s-option value="all">{cfg.filter.all}</s-option>{cfg.filter.options.map(([v, l]) => <s-option key={v} value={v}>{l}</s-option>)}</s-select>}
            <SortSelect options={[{ value: 'work', label: 'Lowest score first' }, { value: 'best', label: 'Highest score first' }, { value: 'updated', label: 'Recently updated' }, { value: 'title', label: 'Name' }]} value={t.sortKey} dir={t.sortDir} onChange={(v) => t.setSort(v)} onDir={t.toggleDir} />
          </FilterBar><PageInfo page={t.page} pageCount={t.pageCount} total={t.filtered.length} pageSize={t.pageSize} noun={cfg.noun} /></s-stack>}
        />
      </Card>
      <FixDialog items={fix} onClose={() => setFix(null)} />
    </Page>
  );
}

export function ProductsInventory(props: InventoryProps) {
  const { state } = useStore(); const byId = (id: string) => state.products.find((p) => p.id === id)!;
  return <Inventory {...props} cfg={{ type: 'product', title: 'Products', noun: 'products', path: '/content/products', items: state.products, sub: (id) => { const p = byId(id); return `${p.type} · ${p.imageCount} image${p.imageCount === 1 ? '' : 's'}`; }, filter: { label: 'Collection', all: 'All collections', options: state.collections.map((c) => [c.id, c.title]), value: (id) => byId(id).collectionIds } }} />;
}
export function CollectionsInventory(props: InventoryProps) {
  const { state } = useStore();
  return <Inventory {...props} cfg={{ type: 'collection', title: 'Collections', noun: 'collections', path: '/content/collections', items: state.collections, sub: (id) => { const n = state.collections.find((c) => c.id === id)!.productIds.length; return `${n} product${n === 1 ? '' : 's'}`; } }} />;
}
export function ArticlesInventory(props: InventoryProps) {
  const { state } = useStore(); const byId = (id: string) => state.articles.find((a) => a.id === id)!;
  return <Inventory {...props} cfg={{ type: 'article', title: 'Articles', noun: 'articles', path: '/content/articles', items: state.articles, sub: (id) => { const a = byId(id); return a.publishedAt ? `Published ${fmtDate(a.publishedAt)}` : a.scheduledFor ? `Scheduled ${fmtDate(a.scheduledFor)}` : a.wordCount ? `${a.wordCount} words` : `Last edited ${fmtDate(a.updatedAt)}`; }, filter: { label: 'Status', all: 'All statuses', options: [['published', 'Published'], ['scheduled', 'Scheduled'], ['draft', 'Draft'], ['planned', 'Planned']], value: (id) => [byId(id).status] } }} />;
}
export function PagesInventory(props: InventoryProps) {
  const { state } = useStore(); const byId = (id: string) => state.pages.find((p) => p.id === id)!;
  return <Inventory {...props} cfg={{ type: 'page', title: 'Pages', noun: 'pages', path: '/content/pages', items: state.pages, sub: (id) => { const p = byId(id); return `/pages/${p.handle} · ${p.kind === 'policy' ? 'Policy' : 'Information'}`; }, filter: { label: 'Kind', all: 'All kinds', options: [['policy', 'Policy'], ['info', 'Information']], value: (id) => [byId(id).kind] } }} />;
}
