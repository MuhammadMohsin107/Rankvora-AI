import { useState, type ReactNode } from 'react';
import { SRC, areaSource } from '../../state/sources';
import { ResourceCell } from '../../components/ResourceThumb';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { useStore } from '../../state/store';
import { areaScore, pillarScore, TARGET, type AreaScore } from '../../state/scoring';
import { findings, openFindings, resourceHref, type Finding } from '../../state/selectors';
import { PILLARS } from '../../fixtures/pillars';
import { resourceOf, buildChangeLines } from '../../state/generators';
import { FixDialog, type FixItem } from '../../components/FixDialog';
import { Card, StatTile, SemiGauge, Tabs, AccRow, Ring, KV, Pill, SeverityBar, Page, Crumb, PageSub, type Tone, Notice } from '../../components/viz';
import { SeverityBadge } from '../../components/ui';
import { useTableState, DataTable, PageInfo, SortSelect, FilterBar } from '../../components/table';
import { useToast } from '../../host/Toast';
import { areaHref, pillarHref } from '../../routes';
import { fmtNum, fmtRelative } from '../../fixtures/util';
import { AreaSettingsView } from './AreaTools';
import { areaConfig, areaMode, featureState, settingForIssue } from '../../state/rules';
import type { Severity, ResourceType, PillarId } from '../../state/types';

export const sevIcon: Record<Severity, string> = { critical: 'alert-diamond', high: 'alert-triangle', medium: 'alert-circle', low: 'info' };
export const sevTone: Record<Severity, Tone> = { critical: 'critical', high: 'warning', medium: 'caution', low: 'info' };
export const sevCounts = (list: Finding[]) => ({ critical: list.filter((f) => f.severity === 'critical').length, high: list.filter((f) => f.severity === 'high').length, medium: list.filter((f) => f.severity === 'medium').length, low: list.filter((f) => f.severity === 'low').length });
export const bandTone = (t: AreaScore['tone']): Tone => (t === 'neutral' ? 'neutral' : t);

export function useReanalyze() {
  const { state, dispatch } = useStore(); const toast = useToast();
  const running = state.scans.some((s) => s.status === 'running');
  return { running, start: () => { dispatch({ type: 'START_SCAN', trigger: 'manual' }); toast('Audit started'); } };
}
export function ReanalyzeButton({ label = 'Re-analyze', slot }: { label?: string; slot?: string }) {
  const { running, start } = useReanalyze();
  return <s-button slot={slot as 'primary-action' | undefined} variant="primary" icon="refresh" disabled={running} onClick={start}>{running ? 'Audit running…' : label}</s-button>;
}
ReanalyzeButton.actionButton = true;

const statusText: Record<string, [string, Tone]> = { 'awaiting-approval': ['Awaiting approval', 'warning'], applying: ['Saving', 'info'], verifying: ['Checking', 'info'], failed: ['Could not be saved', 'critical'], resolved: ['Resolved', 'success'] };
/** Where the settings of an area live: its Settings tab, or the settings card on its single page. */
export const settingsHref = (areaId: string) => `${areaHref(areaId)}${areaMode(areaId) === 'tabs' ? '?view=settings' : ''}`;
/** A finding Rankvora can fix by saving new values (as opposed to one a setting resolves, or one fixed by hand). */
export const canFixNow = (f: Finding) => f.result.status === 'open' && f.result.fixAvailable && ['open', 'failed'].includes(f.result.findingStatus) && !settingForIssue(f.issue.id);

/**
 * Findings as an accordion with Critical / Need improvement / Good result tabs. Each open finding has one clear next
 * step: Fix (confirm, then saved), Turn on in settings, or Open details when it has to be changed by hand.
 */
export function FindingsList({ items, showPassed = true, emptyText = 'No checks in this area yet.', currentArea }: { items: Finding[]; showPassed?: boolean; emptyText?: string; currentArea?: string }) {
  const { state, isLive } = useStore(); const [fix, setFix] = useState<FixItem[] | null>(null);
  const open = items.filter((f) => f.result.status === 'open'); const critical = open.filter((f) => f.severity === 'critical'); const improve = open.filter((f) => f.severity !== 'critical');
  const good = items.filter((f) => f.result.status === 'passed'); const unknown = items.filter((f) => f.result.status === 'unknown');
  const first = critical.length ? 'critical' : improve.length ? 'improve' : 'good';
  const [tab, setTab] = useState<string | null>(null); const active = tab ?? first;
  const shown = active === 'critical' ? critical : active === 'improve' ? improve : active === 'good' ? good : unknown;
  if (items.length === 0) return <div className="rv-empty">{emptyText}</div>;
  const tabs = [{ id: 'critical', label: 'Critical issue', count: critical.length, tone: 'critical' as Tone, dot: 'critical' as Tone }, { id: 'improve', label: 'Need improvement', count: improve.length, tone: 'warning' as Tone, dot: 'warning' as Tone }, ...(showPassed ? [{ id: 'good', label: 'Good result', count: good.length, tone: 'success' as Tone, dot: 'success' as Tone }] : []), ...(unknown.length ? [{ id: 'unknown', label: 'Not measured', count: unknown.length, dot: 'neutral' as Tone }] : [])];
  return (
    <div className="rv-col" style={{ gap: 12 }}>
      <Tabs tabs={tabs} active={active} onChange={setTab} label="Findings by result" inCard />
      <div className="rv-acc-list" role="tabpanel" aria-label={tabs.find((t) => t.id === active)?.label}>
        {shown.map((f) => { const area = state.subAreas.find((a) => a.id === f.issue.subArea); const isOpen = f.result.status === 'open'; const st = statusText[f.result.findingStatus];
          const setting = isOpen ? settingForIssue(f.issue.id) : null; const fixNow = canFixNow(f); const here = setting && setting.areaId === currentArea && areaMode(setting.areaId) === 'single';
          return (
            <AccRow key={f.issue.id} icon={isOpen ? sevIcon[f.severity] : f.result.status === 'passed' ? 'check-circle' : 'question-circle'} tone={isOpen ? sevTone[f.severity] : f.result.status === 'passed' ? 'success' : 'neutral'} area={area?.name ?? ''} title={f.issue.title}
              description={isOpen ? f.issue.summary.replace('{n}', String(f.result.affectedCount)) : f.result.observed}
              meta={isOpen ? <span className="rv-row" style={{ gap: 6 }}>{st && <Pill tone={st[1]}>{st[0]}</Pill>}{!st && fixNow && <Pill tone="info">Can be fixed here</Pill>}{!st && setting && <Pill tone="info">Fixed by a setting</Pill>}<Pill>{fmtNum(f.result.affectedCount)} {f.issue.unit}</Pill></span> : undefined}>
              <KV items={[['Why it matters', f.issue.why], ['Observed', f.result.observed], ['Recommendation', setting ? `Switch on “${setting.feature.title}” in ${state.subAreas.find((a) => a.id === setting.areaId)?.name ?? 'the area'} settings.` : f.issue.recommendation], ...(isOpen && isLive && !fixNow && f.result.liveFix?.note ? [['Fixing it here', f.result.liveFix.note] as [string, ReactNode]] : []), ...(isOpen ? [['Severity', <SeverityBadge severity={f.severity} />] as [string, ReactNode]] : [])]} />
              <div className="rv-row">
                {fixNow && <s-button variant="primary" onClick={() => setFix([{ issueId: f.issue.id }])}>{isLive ? 'Review and fix' : `Fix ${fmtNum(f.result.affectedCount)} ${f.issue.unit}`}</s-button>}
                {setting && (here ? <s-button variant="primary" onClick={() => { const el = document.getElementById('area-settings'); if (el instanceof HTMLDetailsElement) el.open = true; el?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }}>Turn on in settings</s-button> : <s-button variant="primary" href={settingsHref(setting.areaId)}>Turn on in settings</s-button>)}
                <s-button variant={fixNow || setting ? 'tertiary' : undefined} href={`/issue/${f.issue.id}`}>Open details</s-button>
                {area && area.id !== currentArea && <s-button variant="tertiary" href={areaHref(area.id)}>Open {area.name}</s-button>}
              </div>
            </AccRow>
          ); })}
        {shown.length === 0 && <div className="rv-empty">{active === 'critical' ? 'No critical issues. ' : active === 'improve' ? 'Nothing needs improvement here. ' : 'No results in this group yet. '}</div>}
      </div>
      <FixDialog items={fix} onClose={() => setFix(null)} />
    </div>
  );
}

/** Compact card for one sub-area: score ring, status, share healthy. */
export function AreaCard({ a }: { a: AreaScore }) {
  const measured = a.status === 'measured' && a.score !== null;
  return (
    <Link to={areaHref(a.area.id)} className="rv-tile-card">
      <div className="rv-tile-h"><b>{a.area.name}</b><Pill tone={bandTone(a.tone)}>{a.label}</Pill></div>
      <div className="rv-tile-m"><Ring value={measured ? a.score : null} size={56} stroke={6} label={`${a.area.name} score`} /><div className="rv-col" style={{ flex: 1, gap: 2 }}><span>{measured ? `${fmtNum(a.healthy)} of ${fmtNum(a.analyzed)} ${a.area.unit} healthy` : a.area.statusNote ?? 'Not measured yet'}</span><span className="rv-muted" style={{ fontSize: 12 }}>{a.openIssues > 0 ? `${a.openIssues} open issue${a.openIssues === 1 ? '' : 's'}` : measured ? 'No open issues' : ''}</span></div></div>
    </Link>
  );
}

interface Row { id: string; title: string; type: string; handle: string; issueTitles: string[]; severity: Severity | null; value: string; fixable: boolean }
const order: Severity[] = ['critical', 'high', 'medium', 'low'];
const typeName: Record<string, string> = { product: 'Product', collection: 'Collection', page: 'Page', article: 'Blog post', template: 'Template', store: 'Store' };
const TEXT_AREAS = ['meta-descriptions', 'title-tags', 'image-alt'];

/**
 * Page body for one sub-area. Areas with template rules get two tabs (Issues, Settings); Schema is settings only; every
 * other area is a single page with its issues first and its settings below. `views={false}` forces the single layout
 * where the panel already sits inside a tab.
 */
/** A second table shown in the same card as the area's own table, behind an in-card switch. */
export interface AltTable { ownLabel: string; label: string; count: number; title: string; subtitle: string; content: ReactNode }
export function AreaPanel({ areaId, children, views = true, alsoFindings, altTable, collapseSettings }: { areaId: string; children?: ReactNode; views?: boolean;
  /** Sub-areas whose findings join this area's list, so related checks are not repeated in a second card. */ alsoFindings?: string[]; altTable?: AltTable; /** Fold the settings into a closed disclosure. */ collapseSettings?: boolean }) {
  const { state, isLive } = useStore(); const toast = useToast();
  const area = state.subAreas.find((a) => a.id === areaId);
  const [fix, setFix] = useState<FixItem[] | null>(null); const [table, setTable] = useState<'own' | 'alt'>('own');
  const rows: Row[] = [];
  const ownAll = area ? findings(state, { subArea: area.id }) : []; const fixableOpen = ownAll.filter(canFixNow);
  if (area) {
    const before = new Map<string, string>();
    if (!TEXT_AREAS.includes(area.id)) fixableOpen.forEach((f) => buildChangeLines(state, f.issue, f.result).lines.forEach((l) => before.set(l.resourceId, l.before)));
    const valueOf = (id: string): string => { const p = state.products.find((x) => x.id === id); const c = state.collections.find((x) => x.id === id); const g = state.pages.find((x) => x.id === id); const a = state.articles.find((x) => x.id === id);
      if (area.id === 'meta-descriptions') return p?.seoDescription ?? c?.seoDescription ?? g?.seoDescription ?? a?.seoDescription ?? ''; if (area.id === 'title-tags') return p?.seoTitle ?? c?.seoTitle ?? g?.seoTitle ?? a?.seoTitle ?? ''; if (area.id === 'image-alt') return p?.imageAlt ?? c?.imageAlt ?? g?.imageAlt ?? a?.imageAlt ?? ''; if (['product-descriptions', 'copy-uniqueness', 'answerable-qa'].includes(area.id)) return (p?.description ?? '').slice(0, 90); if (area.id === 'collection-descriptions') return (c?.description ?? '').slice(0, 90); if (area.id === 'catalog-feed') return p ? `${p.gtin ?? 'no GTIN'} · ${p.category || 'no category'}` : ''; if (area.id === 'media-richness') return p ? `${p.imageCount} image${p.imageCount === 1 ? '' : 's'}` : ''; return before.get(id) ?? ''; };
    const wide = ['meta-descriptions', 'title-tags'].includes(area.id);
    // Image alt text lists every image Rankvora read: products, collections, blog posts and pages that carry one.
    const sample = area.id === 'image-alt' ? [...state.products.filter((p) => p.imageCount > 0).slice(0, 120).map((p) => p.id), ...state.collections.map((c) => c.id), ...state.articles.filter((a) => a.status === 'published').map((a) => a.id), ...state.pages.filter((p) => p.imageAlt !== undefined).map((p) => p.id)]
      : area.id === 'canonicals' ? []
      : area.unit === 'products' || wide ? [...state.products.slice(0, 120).map((p) => p.id), ...(wide ? [...state.collections.map((c) => c.id), ...state.pages.map((p) => p.id), ...state.articles.map((a) => a.id)] : [])] : area.unit === 'collections' ? state.collections.map((c) => c.id) : area.unit === 'articles' ? state.articles.map((a) => a.id) : [];
    const affected = new Map<string, { titles: string[]; sev: Severity | null; fixable: boolean }>();
    ownAll.forEach((f) => { if (f.result.status !== 'open') return; const can = canFixNow(f); f.result.affectedIds.forEach((id) => { const e = affected.get(id) ?? { titles: [], sev: null, fixable: false }; e.titles.push(f.issue.title); if (can) e.fixable = true; if (!e.sev || order.indexOf(f.severity) < order.indexOf(e.sev)) e.sev = f.severity; affected.set(id, e); }); });
    new Set([...affected.keys(), ...sample]).forEach((id) => { const r = resourceOf(state, id); const e = affected.get(id); if (r) rows.push({ id, title: r.title, type: r.type, handle: r.handle, issueTitles: e?.titles ?? [], severity: e?.sev ?? null, value: valueOf(id), fixable: !!e?.fixable }); else if (e) rows.push({ id, title: id, type: 'store', handle: '', issueTitles: e.titles, severity: e.sev, value: '', fixable: e.fixable }); });
  }
  const t = useTableState<Row>(rows, { pageSize: 10, initialSort: 'severity', getId: (r) => r.id, match: (r, f, q) => (!q || r.title.toLowerCase().includes(q) || r.handle.includes(q)) && (!f.type || f.type === 'all' || r.type === f.type) && (!f.status || f.status === 'all' || (f.status === 'issues' ? r.issueTitles.length > 0 : r.issueTitles.length === 0)), sortValue: (r, k) => k === 'severity' ? (r.severity ? order.indexOf(r.severity) : 9) : k === 'title' ? r.title : k === 'length' ? r.value.length : null });
  const [sp, setSp] = useSearchParams();
  if (!area) return <Card><div className="rv-empty">This area does not exist.</div></Card>;
  // A connected store's area that no check in the audit engine covers (Backlinks, Local SEO, …): nothing was read for it, so it
  // has no data source to cite, no "last analyzed" time and no settings that could change anything.
  const noCheck = isLive && area.unsupported === true;
  const mode = views && !noCheck ? areaMode(area.id) : 'single';
  const view = mode === 'tabs' && sp.get('view') === 'settings' ? 'settings' : 'issues';
  const setView = (v: string) => setSp(v === 'issues' ? {} : { view: v });
  const a = areaScore(area, state.issueTypes, state.results, state);
  const own = ownAll; const open = own.filter((f) => f.result.status === 'open');
  const scan = state.scans.find((s) => s.status !== 'running');
  const withIssues = rows.filter((r) => r.issueTitles.length).length; const measured = a.status === 'measured';
  const cfg = areaConfig(area.id, area.name); const rulesOn = cfg.features.filter((f) => featureState(state, area.id, f).on).length;
  if (mode === 'settings') return <AreaSettingsView areaId={area.id} />;
  const viewTabs = <Tabs label={`${area.name} views`} active={view} onChange={setView} tabs={[{ id: 'issues', label: 'Issues', count: open.length, tone: open.length ? 'warning' : 'success' }, { id: 'settings', label: 'Settings', count: `${rulesOn}/${cfg.features.length} on` }]} />;
  if (mode === 'tabs' && view === 'settings') return <>{viewTabs}<AreaSettingsView areaId={area.id} /></>;
  // One dialog per save: rows are matched to the issue that can fix them, and a page is never written twice.
  const fixRows = (ids: string[]) => { const seen = new Set<string>(); const items = fixableOpen.map((f) => ({ issueId: f.issue.id, resourceIds: f.result.affectedIds.filter((id) => ids.includes(id) && !seen.has(`${f.issue.field}:${id}`) && seen.add(`${f.issue.field}:${id}`)) })).filter((i) => i.resourceIds.length); if (!items.length) { toast('Rankvora cannot change the selected rows for you. Open one to see what to change by hand.'); return false; } setFix(items); return true; };
  const listed = alsoFindings ? [...own, ...alsoFindings.flatMap((id) => findings(state, { subArea: id }))] : own;
  const textArea = TEXT_AREAS.includes(area.id); const unitCap = area.unit[0].toUpperCase() + area.unit.slice(1);
  return (
    <>
      {mode === 'tabs' && viewTabs}
      {!measured && <Notice tone={area.status === 'error' ? 'warning' : 'info'} heading={area.status === 'error' ? 'Measurement failed on the last audit' : 'Not measured yet'}><s-paragraph>{area.statusNote ?? 'This area was not measured.'} {area.status === 'error' ? 'It is recorded as Unknown and left out of the score, not counted as a failure.' : 'Unmeasured areas earn no score and are left out of the pillar average.'}</s-paragraph>{area.dependsOn && <s-button slot="primary-action" href={area.dependsOn === 'PageSpeed Insights' ? '/integrations' : /IndexNow/i.test(area.dependsOn) ? '/seo/sitemap-indexability' : '/ai/visibility'}>Set up {area.dependsOn}</s-button>}</Notice>}
      <Card source={noCheck ? undefined : areaSource(area.id)} title={area.name} subtitle={noCheck ? `${area.description} Not part of any audit yet.` : `${area.description} ${scan ? `Last analyzed ${fmtRelative(scan.startedAt)}.` : 'Not analyzed yet.'}`} actions={<Pill tone={bandTone(a.tone)}>{a.label}</Pill>}>
        <div className="rv-grid rv-hero">
          <SemiGauge value={a.score} label="Health" size={220} caption={a.score !== null ? `${fmtNum(a.healthy)} of ${fmtNum(a.analyzed)} ${area.unit} healthy` : 'No measurement'} />
          <div className="rv-col" style={{ gap: 14 }}>
            <div className="rv-tiles">
              <StatTile icon="search" tone="info" label={`${unitCap} analyzed`} value={a.analyzed} />
              <StatTile icon="check-circle" tone="success" label="Healthy" value={a.healthy} valueTone={measured ? 'success' : undefined} />
              <StatTile icon="alert-triangle" tone="warning" label="With issues" value={a.issues} valueTone={a.issues ? 'warning' : undefined} />
            </div>
          </div>
        </div>
      </Card>
      {children}
      <Card source={noCheck ? undefined : areaSource(area.id)} title={noCheck ? "Checks Rankvora could run here" : "What Rankvora found"} subtitle={noCheck ? `${listed.length} planned ${listed.length === 1 ? 'check' : 'checks'}, none of them run by an audit yet` : `${listed.filter((f) => f.result.status === 'open').length} of ${listed.length} checks need attention`}><FindingsList items={listed} currentArea={area.id} /></Card>
      {(rows.some((r) => r.type !== 'store') || altTable) && (
        <Card source={noCheck ? undefined : altTable && table === 'alt' ? SRC.shopify : areaSource(area.id)} title={altTable ? altTable.title : area.id === 'image-alt' ? 'Images' : area.id === 'canonicals' ? 'Pages with a duplicate or canonical problem' : 'Evidence'} subtitle={altTable && table === 'alt' ? altTable.subtitle : fixableOpen.length ? `${withIssues} of ${rows.length} flagged. Tick the rows you want, choose Fix selected, then confirm. Nothing is saved before you confirm.` : `${withIssues} of ${rows.length} flagged`} flush>
          {altTable && <div style={{ padding: '0 14px 8px' }}><Tabs inCard label={altTable.title} active={table} onChange={(id) => setTable(id as 'own' | 'alt')} tabs={[{ id: 'own', label: altTable.ownLabel, count: withIssues }, { id: 'alt', label: altTable.label, count: altTable.count, tone: altTable.count ? 'critical' : undefined }]} /></div>}
          {altTable && table === 'alt' ? altTable.content : (
          <DataTable<Row>
            columns={[
              { key: 'title', title: area.id === 'image-alt' ? 'Image on' : 'Resource', listSlot: 'primary', text: (r) => r.title, render: (r) => <ResourceCell type={r.type} id={r.id} sub={typeName[r.type] ?? r.type}>{r.title}</ResourceCell> },
              { key: 'value', title: area.id === 'image-alt' ? 'Alt text now' : 'Value now', listSlot: 'secondary', text: (r) => r.value, render: (r) => r.value ? <span className="rv-col" style={{ gap: 1 }}><span>{r.value}</span>{textArea && <span className="rv-muted" style={{ fontSize: 12 }}>{r.value.length} characters</span>}</span> : <s-text color="subdued">Empty</s-text> },
              { key: 'issue', title: 'Issue', listSlot: 'labeled', text: (r) => r.issueTitles.join('; '), render: (r) => r.issueTitles.length ? <span className="rv-col" style={{ gap: 4 }}><span>{r.issueTitles.join('; ')}</span>{r.severity && <span><SeverityBadge severity={r.severity} /></span>}</span> : <s-badge tone="success">Healthy</s-badge> },
              { key: 'action', title: 'Action', listSlot: 'inline', text: (r) => (r.fixable ? 'Fix' : 'View'), render: (r) => r.fixable ? <s-button onClick={() => fixRows([r.id])} accessibilityLabel={`Fix ${r.title}`}>Fix</s-button> : r.handle ? <s-link href={['product', 'collection', 'page', 'article'].includes(r.type) ? resourceHref(r.type as ResourceType, r.id) : `/seo/url${r.handle}`}>View</s-link> : '—' },
            ]}
            rows={t.pageRows} getId={(r) => r.id} page={t.page} pageCount={t.pageCount} onPage={t.setPage} allRows={t.filtered} noun={area.unit} exportName={`${area.id}-evidence`}
            bulkActions={fixableOpen.length ? [{ label: 'Fix selected', icon: 'wand', onAction: (ids, clear) => { if (fixRows(ids)) clear(); } }] : undefined}
            filters={<s-stack direction="block" gap="small"><FilterBar>
              <s-search-field label="Search" labelAccessibilityVisibility="exclusive" placeholder="Search by name or URL" value={t.query} onInput={(e) => t.setQuery(e.currentTarget.value)} />
              <s-select label="Page type" labelAccessibilityVisibility="exclusive" value={t.filters.type ?? 'all'} onChange={(e) => t.setFilter('type', e.currentTarget.value)}><s-option value="all">All page types</s-option><s-option value="product">Products</s-option><s-option value="collection">Collections</s-option><s-option value="page">Pages</s-option><s-option value="article">Blog posts</s-option></s-select>
              <s-select label="Status" labelAccessibilityVisibility="exclusive" value={t.filters.status ?? 'all'} onChange={(e) => t.setFilter('status', e.currentTarget.value)}><s-option value="all">All {rows.length}</s-option><s-option value="issues">With issues {withIssues}</s-option><s-option value="healthy">Healthy {rows.length - withIssues}</s-option></s-select>
              <SortSelect options={[{ value: 'severity', label: 'Severity' }, { value: 'length', label: 'Value length' }, { value: 'title', label: 'Name' }]} value={t.sortKey} dir={t.sortDir} onChange={(v) => t.setSort(v)} onDir={t.toggleDir} />
            </FilterBar><PageInfo page={t.page} pageCount={t.pageCount} total={t.filtered.length} pageSize={t.pageSize} noun={area.unit} /></s-stack>}
          />
          )}
        </Card>
      )}
      {mode === 'single' && !noCheck && (collapseSettings
        ? <details id="area-settings" className="rv-more" style={{ scrollMarginTop: 16 }}><summary>Settings<s-icon type="chevron-down" size="small" /></summary><div className="rv-stack"><AreaSettingsView areaId={area.id} inline /></div></details>
        : <div id="area-settings" className="rv-stack" style={{ scrollMarginTop: 16 }}><AreaSettingsView areaId={area.id} inline /></div>)}
      <FixDialog items={fix} onClose={() => setFix(null)} />
    </>
  );
}


/** Compact pillar strip: score ring, status, four counters and the severity split. */
export function PillarSummary({ pillar, children }: { pillar: PillarId; children?: ReactNode }) {
  const { state } = useStore(); const def = PILLARS.find((p) => p.id === pillar)!; const ps = pillarScore(pillar, state); const open = openFindings(state, pillar); const counts = sevCounts(open);
  const prev = state.scoreHistory.length > 1 ? state.scoreHistory[state.scoreHistory.length - 2][pillar] : null; const delta = ps.score !== null && prev != null ? ps.score - prev : null;
  return (
    <Card source={SRC.score}>
      <div className="rv-grid rv-summary">
        <div className="rv-row" style={{ gap: 16, flexWrap: 'nowrap' }}>
          <Ring value={ps.score} size={104} stroke={11} label={`${def.label} score`} />
          <div className="rv-col" style={{ gap: 6 }}>
            <div className="rv-row" style={{ gap: 8 }}><span className="rv-h3">{def.label} health</span><Pill tone={bandTone(ps.tone)}>{ps.label}</Pill></div>
            <span className="rv-muted">{ps.score !== null ? `${Math.max(0, TARGET - ps.score)} points to the target of ${TARGET}. Weight in overall health: ${def.weight}%.` : 'Too few areas were measured to score this pillar.'}</span>
            <div className="rv-row" style={{ gap: 8 }}>{delta !== null && delta !== 0 && <span className={`rv-delta ${delta > 0 ? 'up' : 'down'}`}>{delta > 0 ? '▲' : '▼'} {Math.abs(delta)} since last audit</span>}{ps.provisional && <Pill tone="caution">Provisional</Pill>}</div>
          </div>
        </div>
        <div className="rv-col" style={{ gap: 12 }}>
          <span className="rv-muted">{open.length} open issue{open.length === 1 ? '' : 's'} across {ps.measured} of {ps.total} measured areas</span>
          <SeverityBar counts={counts} />
        </div>
      </div>
      {children}
    </Card>
  );
}

/** Stand-alone page for a sub-area that is not a tab (content and AI areas, Core Web Vitals). */
export function AreaDetail() {
  const { areaId } = useParams(); const { state } = useStore();
  const area = state.subAreas.find((a) => a.id === areaId); const def = PILLARS.find((p) => p.id === area?.pillar);
  if (!area || !def) return <Page heading="Area not found"><Card><div className="rv-empty">This area does not exist.</div></Card></Page>;
  return (
    <Page heading={area.name}>
      <Crumb href={pillarHref(def.id)}>{def.id === 'content' ? 'Content Optimization' : def.id === 'ai' ? 'AI Discovery' : def.label}</Crumb>
      <PageSub>{area.description}</PageSub>
      <AreaPanel areaId={area.id} />
    </Page>
  );
}
