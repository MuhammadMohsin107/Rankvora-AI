import { useCallback, useEffect, useMemo, useState } from 'react';
import { scrollChaining } from '../lib/scrollChaining';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { AlertCircle, ChevronDown, ChevronRight, ChevronUp, CircleCheck, Info, OctagonAlert, Radar, TriangleAlert } from 'lucide-react';
import { fetchCatalog, itemsForMove, type Catalog, type CatalogItem } from '../data/catalog.repository';
import { CATALOG_KINDS, type CatalogKind } from '../data/catalogKinds';
import { fetchOnboardingShared } from '../data/onboarding.repository';
import { isNotAuditedYet } from '../data/seo/subpillar.repository';
import { fetchDashboardData, formatLastUpdated } from '../data/dashboard/dashboard.repository';
import type { DashboardData, PriorityIssue } from '../data/dashboard/dashboard.types';
import AppPage from '../components/polaris/AppPage';
import WinningMovesPanel from '../components/dashboard/WinningMovesPanel';
import MovesPanel from '../components/catalog/MovesPanel';
import { IssueBadges, KIND_ICON, Thumbnail, formatCatalogDate } from '../components/catalog/CatalogBits';
import RunAuditButton from '../components/audit/RunAuditButton';
import StatTile from '../components/dashboard/StatTile';
import { cardClass } from '../components/dashboard/scoreTone';
import EmptyState from '../components/layout/EmptyState';
import Button from '../components/polaris/Button';
import Tabs from '../components/ui/Tabs';
import { SearchField, SelectField } from '../components/polaris/fields';

type Tab = 'all' | 'critical' | 'warnings' | 'passing';
type Sort = 'worst' | 'name' | 'best' | 'updated';
const TABS: readonly Tab[] = ['all', 'critical', 'warnings', 'passing'];
const SORTS: readonly Sort[] = ['worst', 'best', 'updated', 'name'];
const SORT_LABELS: Record<Sort, string> = { worst: 'Needs most work first', best: 'Healthiest first', updated: 'Recently updated', name: 'Name A–Z' };

/** Rows per page — a long, scannable list, as in a store's own product table. */
const PAGE_SIZE = 50;

/** Which tab an item belongs to: its worst verdict decides. */
function tabOf(item: CatalogItem): Exclude<Tab, 'all'> {
  if (item.critical > 0) return 'critical';
  if (item.warnings > 0) return 'warnings';
  return 'passing';
}


const scrollbar = '[scrollbar-color:var(--c-surface-300)_transparent] [scrollbar-width:thin]';

/** The row of figures above the list, and the list beside Winning moves: one layout for the page and
 * its skeleton, so nothing moves when the data arrives. */
const tileRow = `${cardClass} grid grid-cols-2 gap-2 p-2.5 @2xl:grid-cols-4`;
/**
 * From @4xl the two cards are one row of one height, each scrolling inside itself. The list sizes the
 * row, between a floor and a ceiling; Winning moves is taken out of the sizing (absolute, filling its
 * cell), so its long list of moves cannot stretch the page.
 */
const listRow = 'grid grid-cols-1 gap-3 @4xl:max-h-[46rem] @4xl:min-h-[36rem] @4xl:grid-cols-[minmax(0,1fr)_340px] @4xl:grid-rows-[minmax(0,1fr)]';
/** The table's columns, from the width where all of them fit. */
const columns = '@xl/list:grid-cols-[minmax(0,1.35fr)_minmax(0,1.2fr)_80px_88px_14px]';

/** The line under an item's name, from facts a check recorded — nothing when none was. */
/**
 * The storefront handle of a product or collection, read from the URL the checks recorded for it
 * (/products/{handle}, /collections/{handle}). Null when the item has no URL or the path is not that
 * shape — and then it simply is not matched, rather than guessed at.
 */
function handleOf(kind: CatalogKind, url: string | null): string | null {
  if (!url || (kind !== 'product' && kind !== 'collection')) return null;
  try {
    const segments = new URL(url, 'https://placeholder.invalid').pathname.split('/').filter(Boolean);
    const at = segments.indexOf(kind === 'product' ? 'products' : 'collections');
    return at >= 0 && segments[at + 1] ? decodeURIComponent(segments[at + 1]) : null;
  } catch {
    return null;
  }
}

function secondaryLine(kind: CatalogKind, item: CatalogItem): string | null {
  if (kind === 'collection' && item.productCount !== null) return `${item.productCount.toLocaleString()} ${item.productCount === 1 ? 'product' : 'products'}`;
  if (kind === 'article') {
    const published = formatCatalogDate(item.publishedAt);
    return published ? `Published ${published}` : null;
  }
  return null;
}

/**
 * The list of one kind of catalog item — /products, /collections or /blog-articles: the latest
 * audit, one row per item. ONE page for all three; data/catalogKinds.ts says what differs.
 *
 * Laid out like the dashboard, in one view:
 *   · the counts as number tiles — each is also the filter its tab sets;
 *   · the table on the left — tabs that carry the counts, search and sort, then a row per item with
 *     its photo, name, issue pills, the share of its checks it passed and when Shopify last recorded
 *     a change to it. A row opens the item's own page (`<list>/:id`);
 *   · Winning moves on the right — the dashboard's own ranked fixes. A move about this kind of item
 *     filters the table to the items it names ("Filtered view"), and the filter lives in the
 *     address, so the dashboard can link straight to it.
 * Both lists scroll inside their own card; on a narrower screen Winning moves opens as a panel.
 *
 * It measures nothing itself. See data/catalog.repository.ts for how rows are regrouped.
 */
export default function CatalogList({ kind }: { kind: CatalogKind }) {
  const config = CATALOG_KINDS[kind];
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'empty' | 'error'>('loading');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [dashboard, setDashboard] = useState<DashboardData | null>(null);
  const [movesState, setMovesState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<Sort>('worst');
  /**
   * The handles of the pages the merchant marked as priorities in guided setup, for this kind of
   * item. Empty for articles (setup offers products and collections) and for a store that chose
   * none — and then nothing on this list is marked or reordered.
   */
  const [priorityHandles, setPriorityHandles] = useState<ReadonlySet<string>>(new Set());
  const [page, setPage] = useState(0);
  const [aboutOpen, setAboutOpen] = useState(false);
  const [movesOpen, setMovesOpen] = useState(false);
  const closeMoves = useCallback(() => setMovesOpen(false), []);

  // The move the table is filtered to, read from the address: ?area=content/product-descriptions&issue=…
  const area = searchParams.get('area');
  const issue = searchParams.get('issue');
  // The tab lives in the address too (?tab=critical), so a reload, a shared link or the back button
  // keeps it. 'all' is the default and is left out; an unknown value falls back to it.
  const tabParam = searchParams.get('tab');
  const tab: Tab = TABS.includes(tabParam as Tab) ? (tabParam as Tab) : 'all';
  const setTab = (next: Tab) => {
    const params = new URLSearchParams(searchParams);
    if (next === 'all') params.delete('tab'); else params.set('tab', next);
    setSearchParams(params, { replace: true });
  };
  const move = area && issue ? { route: `/${area}`, title: issue } : null;

  const load = useCallback(async (fresh = false) => {
    setState('loading');
    try {
      setCatalog(await fetchCatalog(kind, { fresh }));
      setState('ready');
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : null);
      setState(isNotAuditedYet(error) ? 'empty' : 'error');
    }
  }, [kind]);

  const loadMoves = useCallback(async () => {
    setMovesState('loading');
    try {
      setDashboard(await fetchDashboardData());
      setMovesState('ready');
    } catch {
      setMovesState('error');
    }
  }, []);

  useEffect(() => { void load(); void loadMoves(); }, [load, loadMoves]);

  // A move picked in the narrow-screen panel filters the table; the panel steps out of the way.
  useEffect(() => { setMovesOpen(false); setPage(0); }, [area, issue]);

  const selectMove = (next: PriorityIssue) => {
    const same = move && move.route === next.route && move.title === next.title;
    // Only the move's own parameters change; the chosen tab stays.
    const params = new URLSearchParams(searchParams);
    if (same) {
      params.delete('area');
      params.delete('issue');
    } else {
      params.set('area', next.route.replace(/^\//, ''));
      params.set('issue', next.title);
    }
    setSearchParams(params);
  };
  const clearMove = () => {
    const params = new URLSearchParams(searchParams);
    params.delete('area');
    params.delete('issue');
    setSearchParams(params);
  };

  // The items the table works on: every item, or only those the chosen move names.
  const base = useMemo(() => {
    const all = catalog?.items ?? [];
    return move ? itemsForMove(all, move) : all;
  }, [catalog, move?.route, move?.title]); // eslint-disable-line react-hooks/exhaustive-deps

  const counts = useMemo(() => {
    const result = { all: 0, critical: 0, warnings: 0, passing: 0 };
    for (const item of base) {
      result.all += 1;
      result[tabOf(item)] += 1;
    }
    return result;
  }, [base]);

  useEffect(() => {
    if (kind !== 'product' && kind !== 'collection') return;
    let cancelled = false;
    fetchOnboardingShared()
      .then((state) => {
        if (cancelled) return;
        setPriorityHandles(
          new Set(state.preferences.priorityResources.filter((entry) => entry.kind === kind).map((entry) => entry.handle)),
        );
      })
      // An aid: failing to read it leaves the list exactly as it was.
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [kind]);

  const isPriority = useCallback(
    (item: CatalogItem) => {
      const handle = handleOf(kind, item.url);
      return handle !== null && priorityHandles.has(handle);
    },
    [kind, priorityHandles],
  );

  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const list = base.filter((item) =>
      (tab === 'all' || tabOf(item) === tab)
      && (!needle || (item.name ?? '').toLowerCase().includes(needle) || (item.url ?? '').toLowerCase().includes(needle)));
    const byName = (a: CatalogItem, b: CatalogItem) => (a.name ?? '').localeCompare(b.name ?? '');
    const byUpdated = (a: CatalogItem, b: CatalogItem) => (Date.parse(b.updatedAt ?? '') || 0) - (Date.parse(a.updatedAt ?? '') || 0);
    return [...list].sort((a, b) =>
      sort === 'name' ? byName(a, b)
        : sort === 'best' ? b.passRate - a.passRate || byName(a, b)
          : sort === 'updated' ? byUpdated(a, b) || byName(a, b)
            : Number(isPriority(b)) - Number(isPriority(a)) || a.passRate - b.passRate || b.critical - a.critical || byName(a, b));
  }, [base, query, sort, tab, isPriority]);

  const purpose = `${config.nouns.charAt(0).toUpperCase()}${config.nouns.slice(1)} audited in the latest scan`;

  if (state === 'loading') {
    return (
      <AppPage heading={config.navLabel} description={purpose}>
        <div className="space-y-3" aria-busy="true" aria-label={`Loading ${config.nouns}`}>
          <div className={tileRow}>
            {Array.from({ length: 4 }).map((_, i) => <div key={i} className="skeleton h-[72px] rounded-lg" />)}
          </div>
          <div className={listRow}>
            <div className={`${cardClass} min-w-0 space-y-2 overflow-hidden p-4`}>
              <div className="skeleton h-4 w-40" />
              <div className="skeleton h-7 w-96 max-w-full rounded-lg" />
              {Array.from({ length: 8 }).map((_, i) => (
                <div key={i} className="flex items-center gap-3">
                  <div className="skeleton h-10 w-10 rounded-lg" />
                  <div className="skeleton h-3.5 w-40" />
                  <div className="skeleton ml-auto h-4 w-32" />
                </div>
              ))}
            </div>
            <div className={`${cardClass} hidden space-y-2 p-4 @4xl:block`}>
              <div className="skeleton h-4 w-28" />
              {Array.from({ length: 5 }).map((_, i) => <div key={i} className="skeleton h-16 w-full rounded-lg" />)}
            </div>
          </div>
        </div>
      </AppPage>
    );
  }

  if (state === 'empty') {
    return (
      <AppPage heading={config.navLabel} description={purpose}>
        <EmptyState
          icon={Radar}
          title={config.emptyTitle}
          // The button brings its own top margin; the card's action row already spaces it.
          action={<div className="[&>div]:mt-0"><RunAuditButton onComplete={() => { void load(true); void loadMoves(); }} /></div>}
        />
      </AppPage>
    );
  }

  if (state === 'error' || !catalog) {
    return (
      <AppPage heading={config.navLabel} description={purpose}>
        <EmptyState
          icon={AlertCircle}
          tone="critical"
          title={config.errorTitle}
          action={<Button variant="primary" onClick={() => void load(true)}>Retry</Button>}
        >
          {errorMessage}
        </EmptyState>
      </AppPage>
    );
  }

  const tabs: { key: Tab; label: string }[] = [
    { key: 'all', label: config.allTab },
    { key: 'critical', label: 'Critical issues' },
    { key: 'warnings', label: 'Warnings' },
    { key: 'passing', label: 'Passing' },
  ];

  const pageCount = Math.max(1, Math.ceil(visible.length / PAGE_SIZE));
  const currentPage = Math.min(page, pageCount - 1);
  const from = currentPage * PAGE_SIZE;
  const pageRows = visible.slice(from, from + PAGE_SIZE);
  const unavailable = catalog.checksUnavailable.length;
  const issues = dashboard?.priorityIssues ?? [];
  const activeIssue = move ? issues.find((candidate) => candidate.route === move.route && candidate.title === move.title) ?? null : null;

  const choose = (next: Tab) => {
    setTab(next);
    setPage(0);
  };
  // The counts the tabs carry, as tiles. They count what the table works on: every item, or the ones
  // the chosen move names.
  const tiles = [
    { key: 'all' as const, icon: KIND_ICON[kind], iconClass: 'bg-brand-50 text-brand-700', label: config.allTab, caption: move ? 'named by this move' : 'in the latest audit' },
    { key: 'critical' as const, icon: OctagonAlert, iconClass: 'bg-viz-critical/10 text-viz-critical-ink', label: 'Critical issues', caption: 'with a critical check' },
    { key: 'warnings' as const, icon: TriangleAlert, iconClass: 'bg-viz-high/10 text-viz-high-ink', label: 'Warnings', caption: 'with warnings, none critical' },
    { key: 'passing' as const, icon: CircleCheck, iconClass: 'bg-viz-good/10 text-viz-good-ink', label: 'Passing', caption: 'with nothing to fix' },
  ];

  return (
    <AppPage
      heading={config.navLabel}
      description={catalog.lastAnalyzed ? `${purpose} Analyzed ${formatLastUpdated(catalog.lastAnalyzed)}.` : purpose}
      // Where the two cards cannot sit side by side, Winning moves opens as a panel from here.
      actions={<Button variant="primary" onClick={() => setMovesOpen(true)} className="@4xl:hidden">Winning moves</Button>}
      secondaryActions={[{ label: 'Reload', onClick: () => { void load(true); void loadMoves(); }, accessibilityLabel: `Reload ${config.nouns} from the latest audit` }]}
    >
      <div className={tileRow} role="group" aria-label={`${config.column} counts`}>
        {tiles.map((tile) => (
          <StatTile
            key={tile.key}
            icon={tile.icon}
            iconClass={tile.iconClass}
            label={tile.label}
            value={counts[tile.key].toLocaleString()}
            caption={tile.caption}
            onClick={() => choose(tile.key)}
            selected={tab === tile.key}
          />
        ))}
      </div>

      <div className={listRow}>
        <section className={`${cardClass} flex min-h-0 min-w-0 flex-col overflow-hidden`} aria-label={config.navLabel}>
          <div className="flex flex-shrink-0 flex-wrap items-start justify-between gap-x-3 gap-y-2 px-4 pt-3.5">
            <div className="min-w-0">
              <h2 className="text-[13px] font-semibold tracking-[-0.01em] text-surface-950">{config.column} breakdown</h2>
              <p className="mt-0.5 text-[11.5px] leading-snug text-surface-500">Issues and checks passed for each {config.noun}.</p>
            </div>
            <button
              type="button"
              onClick={() => setAboutOpen((value) => !value)}
              aria-expanded={aboutOpen}
              className="inline-flex flex-shrink-0 cursor-pointer items-center gap-1.5 rounded-md border border-surface-200 px-2 py-1 text-[11px] font-medium text-surface-700 transition-colors hover:bg-surface-50 hover:text-surface-950 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
            >
              <Info size={12} className="text-viz-low-ink" aria-hidden="true" />
              {catalog.checksRead.length} checks
              {unavailable > 0 && <span className="font-semibold text-viz-high-ink">· {unavailable} not included</span>}
              {aboutOpen ? <ChevronUp size={12} aria-hidden="true" /> : <ChevronDown size={12} aria-hidden="true" />}
            </button>
          </div>

          {aboutOpen && (
            <div className={`mx-4 mt-2 max-h-32 flex-shrink-0 space-y-1 overflow-y-auto rounded-lg border border-surface-200 px-3 py-2 text-[11px] leading-[1.5] text-surface-600 ${scrollbar}`}>
              <p><span className="font-semibold text-surface-900">Checks read:</span> {catalog.checksRead.map((check) => check.label).join(', ') || 'none'}.</p>
              {unavailable > 0 && (
                <p><span className="font-semibold text-viz-high-ink">Not included this time:</span> {catalog.checksUnavailable.map((check) => `${check.label} (${check.reason.replace(/\.$/, '')})`).join('; ')}.</p>
              )}
            </div>
          )}

          <div className="flex flex-shrink-0 flex-col gap-2 px-4 pb-2 pt-2.5">
            <Tabs
              tabs={tabs.map((option) => ({ id: option.key, label: option.label, count: counts[option.key] }))}
              active={tab}
              onChange={choose}
              label={`Filter ${config.nouns}`}
              countStyle="parens"
              className="self-start"
            />
            <div className="flex flex-wrap items-center gap-2">
              <div className="min-w-0 flex-1 basis-40">
                <SearchField
                  label={config.searchPlaceholder}
                  placeholder={config.searchPlaceholder}
                  value={query}
                  onChange={(value) => { setQuery(value); setPage(0); }}
                />
              </div>
              {/* Polaris's select fills what it is given, so it is given its own width. */}
              <div className="w-full @md:w-56">
                <SelectField
                  label={`Sort ${config.nouns}`}
                  labelHidden
                  value={sort}
                  options={SORTS}
                  optionLabel={(option) => SORT_LABELS[option]}
                  onChange={(value) => { setSort(value); setPage(0); }}
                />
              </div>
            </div>
          </div>

          {move && (
            <div className="mx-4 mb-2 flex flex-shrink-0 items-center gap-2 rounded-lg border border-viz-low/25 bg-viz-low/10 py-1 pl-2.5 pr-1 text-[12px] text-surface-800">
              <Info size={14} className="flex-shrink-0 text-viz-low-ink" aria-hidden="true" />
              <p className="min-w-0 flex-1">
                <span className="font-semibold">Filtered</span> — {base.length.toLocaleString()} {base.length === 1 ? config.noun : config.nouns} · “{move.title}”
                {activeIssue && activeIssue.affectedCount > base.length && (
                  <span className="text-surface-600"> ({activeIssue.affectedCount.toLocaleString()} store-wide)</span>
                )}
              </p>
              <Button variant="ghost" onClick={clearMove} accessibilityLabel="Clear the filter" icon="x" />
            </div>
          )}

          <div ref={scrollChaining} className={`@container/list max-h-[70vh] min-h-0 flex-1 overflow-auto px-4 @4xl:max-h-none ${scrollbar}`}>
            <div className={`sticky top-0 z-10 hidden gap-3 border-b border-surface-200 bg-surface-0 py-1.5 text-[11px] font-medium text-surface-500 @xl/list:grid ${columns}`}>
              <span>{config.column}</span>
              <span>Issues</span>
              <span className="text-right">Checks passed</span>
              <span className="text-right">Last updated</span>
              <span />
            </div>

            {visible.length === 0 ? (
              <p className="py-8 text-center text-[12px] text-surface-500">
                {catalog.items.length === 0
                  ? `No ${config.nouns} in the latest audit.`
                  : move && base.length === 0
                    ? `No ${config.nouns} with this issue.`
                    : `No ${config.nouns} match this filter.`}
              </p>
            ) : (
              <ul className="divide-y divide-surface-200/60">
                {pageRows.map((item) => {
                  const name = item.name ?? `${config.column} ${item.id}`;
                  const updated = formatCatalogDate(item.updatedAt);
                  const detailLine = secondaryLine(kind, item);
                  return (
                    <li key={item.id}>
                      <button
                        type="button"
                        onClick={() => navigate(`${config.listPath}/${item.id}`)}
                        title={item.url ? item.url.replace(/^https?:\/\/[^/]+/, '') : undefined}
                        className={`group grid w-full cursor-pointer grid-cols-[minmax(0,1fr)_auto] items-center gap-3 py-2 text-left transition-colors hover:bg-surface-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-500 ${columns}`}
                      >
                        <span className="flex min-w-0 items-center gap-2.5">
                          <Thumbnail src={item.imageSrc} name={name} kind={kind} />
                          <span className="min-w-0">
                            <span className="flex min-w-0 items-center gap-1.5">
                              <span className="truncate text-[12px] font-medium text-brand-700 group-hover:underline">{name}</span>
                              {isPriority(item) && (
                                <span
                                  title="You marked this as a priority in guided setup"
                                  className="flex-shrink-0 rounded-md bg-brand-50 px-1.5 text-[10px] font-semibold text-brand-700"
                                >
                                  Priority
                                </span>
                              )}
                            </span>
                            {detailLine && <span className="block truncate text-[10.5px] text-surface-500">{detailLine}</span>}
                            <span className="mt-1 block @xl/list:hidden"><IssueBadges item={item} /></span>
                          </span>
                        </span>
                        <span className="hidden @xl/list:block"><IssueBadges item={item} /></span>
                        <span className="whitespace-nowrap text-right">
                          <span className="text-[12px] font-semibold tabular-nums text-surface-900">{item.passRate}%</span>
                          <span className="ml-1 text-[10.5px] tabular-nums text-surface-500">{item.passing}/{item.checks.length}</span>
                        </span>
                        <span className="hidden text-right text-[12px] tabular-nums text-surface-600 @xl/list:block">{updated ?? '—'}</span>
                        <ChevronRight size={14} className="hidden justify-self-end text-surface-400 @xl/list:block" aria-hidden="true" />
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          {visible.length > 0 && (
            <div className="flex flex-shrink-0 items-center justify-between gap-2 border-t border-surface-200/70 px-4 py-2">
              <span className="text-[11px] tabular-nums text-surface-500">
                {(from + 1).toLocaleString()}–{Math.min(from + PAGE_SIZE, visible.length).toLocaleString()} of {visible.length.toLocaleString()}
              </span>
              <div className="flex items-center gap-1">
                <Button variant="secondary" icon="chevron-left" onClick={() => setPage(currentPage - 1)} disabled={currentPage === 0} accessibilityLabel="Previous page" />
                <Button variant="secondary" icon="chevron-right" onClick={() => setPage(currentPage + 1)} disabled={currentPage >= pageCount - 1} accessibilityLabel="Next page" />
              </div>
            </div>
          )}
        </section>

        <div className="relative hidden min-h-0 min-w-0 @4xl:block">
          <aside className="absolute inset-0" aria-label="Winning moves">
            <MovesPanel
              kind={kind}
              state={movesState}
              issues={issues}
              score={dashboard?.overallScore ?? null}
              active={move}
              onSelect={selectMove}
              onRetry={() => void loadMoves()}
            />
          </aside>
        </div>
      </div>

      <WinningMovesPanel open={movesOpen} onClose={closeMoves} />
    </AppPage>
  );
}
