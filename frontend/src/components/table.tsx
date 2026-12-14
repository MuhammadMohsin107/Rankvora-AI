import { Children, isValidElement, useMemo, useState, type ReactNode } from 'react';

export interface Column<T> { key: string; title: string; listSlot?: 'primary' | 'secondary' | 'kicker' | 'inline' | 'labeled'; format?: 'base' | 'numeric' | 'currency'; render: (row: T) => ReactNode; text?: (row: T) => string; sortValue?: (row: T) => string | number | null; }

export function useTableState<T>(rows: T[], opts: { pageSize?: number; initialSort?: string; initialDir?: 'asc' | 'desc'; getId: (row: T) => string; match: (row: T, filters: Record<string, string>, query: string) => boolean; sortValue?: (row: T, key: string) => string | number | null }) {
  const [query, setQuery] = useState('');
  const [filters, setFilters] = useState<Record<string, string>>({});
  const [sortKey, setSortKey] = useState(opts.initialSort ?? '');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>(opts.initialDir ?? 'asc');
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const pageSize = opts.pageSize ?? 10;
  const filtered = useMemo(() => {
    const out = rows.filter((r) => opts.match(r, filters, query.toLowerCase()));
    if (sortKey && opts.sortValue) {
      out.sort((a, b) => { const va = opts.sortValue!(a, sortKey), vb = opts.sortValue!(b, sortKey); if (va === vb) return 0; if (va === null) return 1; if (vb === null) return -1; const c = typeof va === 'number' && typeof vb === 'number' ? va - vb : String(va).localeCompare(String(vb)); return sortDir === 'asc' ? c : -c; });
    }
    return out;
  }, [rows, filters, query, sortKey, sortDir, opts]);
  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
  const safePage = Math.min(page, pageCount - 1);
  const pageRows = filtered.slice(safePage * pageSize, safePage * pageSize + pageSize);
  const setFilter = (k: string, v: string) => { setFilters((f) => ({ ...f, [k]: v })); setPage(0); };
  const toggle = (id: string) => setSelected((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const togglePage = () => setSelected((s) => { const ids = pageRows.map(opts.getId); const all = ids.every((i) => s.has(i)); const n = new Set(s); ids.forEach((i) => (all ? n.delete(i) : n.add(i))); return n; });
  const selectAllFiltered = () => setSelected(new Set(filtered.map(opts.getId)));
  const clear = () => setSelected(new Set());
  return { query, setQuery: (q: string) => { setQuery(q); setPage(0); }, filters, setFilter, clearFilters: () => { setFilters({}); setQuery(''); setPage(0); }, sortKey, sortDir, setSort: (k: string, d?: 'asc' | 'desc') => { setSortKey(k); if (d) setSortDir(d); }, toggleDir: () => setSortDir((d) => (d === 'asc' ? 'desc' : 'asc')), page: safePage, setPage, pageCount, pageSize, filtered, pageRows, selected, toggle, togglePage, selectAllFiltered, clear, total: rows.length };
}

export interface BulkAction { label: string; icon?: string; tone?: 'critical'; variant?: 'primary'; onAction: (ids: string[], clear: () => void) => void }
interface DataTableProps<T> { columns: Column<T>[]; rows: T[]; getId: (row: T) => string; page: number; pageCount: number; onPage: (p: number) => void; filters?: ReactNode; selectable?: boolean; selected?: Set<string>; onToggle?: (id: string) => void; onTogglePage?: () => void; onClear?: () => void; loading?: boolean; emptyHeading?: string; emptyBody?: string; rowHref?: (row: T) => string; bulkActions?: BulkAction[]; allRows?: T[]; exportName?: string; noun?: string }

/** Plain text of a rendered cell, for CSV export and checkbox labels. */
function nodeText(n: ReactNode): string {
  if (n === null || n === undefined || typeof n === 'boolean') return '';
  if (typeof n === 'string' || typeof n === 'number') return String(n);
  if (Array.isArray(n)) return n.map(nodeText).filter(Boolean).join(' ');
  if (isValidElement(n)) return nodeText((n.props as { children?: ReactNode }).children);
  return '';
}

/**
 * Index table in the Shopify admin pattern: a compact search-and-filter bar, a checkbox column, and a bulk-action
 * bar that appears when rows are selected. Selection is on by default; pass `selected` to control it from outside.
 */
export function DataTable<T>({ columns, rows, getId, page, pageCount, onPage, filters, selectable, selected, onToggle, onTogglePage, onClear, loading, emptyHeading = 'No results', emptyBody = 'Adjust the filters to see more.', rowHref, bulkActions, allRows, exportName = 'rankvora-export', noun = 'rows' }: DataTableProps<T>) {
  const controlled = selected !== undefined; const [own, setOwn] = useState<Set<string>>(new Set());
  const sel = controlled ? selected! : own; const canSelect = selectable !== false;
  const toggle = (id: string) => (controlled ? onToggle?.(id) : setOwn((s0) => { const n = new Set(s0); if (n.has(id)) n.delete(id); else n.add(id); return n; }));
  const togglePage = () => (controlled ? onTogglePage?.() : setOwn((s0) => { const ids = rows.map(getId); const all = ids.every((i) => s0.has(i)); const n = new Set(s0); ids.forEach((i) => (all ? n.delete(i) : n.add(i))); return n; }));
  const clear = controlled ? onClear : () => setOwn(new Set());
  const onPageCount = rows.filter((r) => sel.has(getId(r))).length; const allOnPage = rows.length > 0 && onPageCount === rows.length;
  const exportCsv = (ids: string[]) => {
    const pool = (allRows ?? rows).filter((r) => ids.includes(getId(r)));
    const csv = [columns.map((c) => c.title), ...pool.map((r) => columns.map((c) => (c.text ? c.text(r) : nodeText(c.render(r)))))].map((line) => line.map((v) => `"${String(v ?? '').replace(/"/g, '""')}"`).join(',')).join('\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv' })); const a = document.createElement('a'); a.href = url; a.download = `${exportName}.csv`; a.click(); URL.revokeObjectURL(url);
  };
  // The built-in bar shows when the table owns its selection or the caller supplied actions; tables that draw their own bar keep it.
  const showBulk = canSelect && sel.size > 0 && (!controlled || !!bulkActions);
  const actions: BulkAction[] = [...(bulkActions ?? []), { label: 'Export CSV', icon: 'export', onAction: (ids) => exportCsv(ids) }];
  return (
    <s-table paginate={pageCount > 1} hasNextPage={page < pageCount - 1} hasPreviousPage={page > 0} onNextPage={() => onPage(page + 1)} onPreviousPage={() => onPage(page - 1)} loading={loading}>
      {(filters || showBulk) && (
        <s-box slot="filters" padding="small">
          {showBulk
            ? <div className="rv-bulk" role="region" aria-label="Bulk actions"><span className="rv-bulk-n" aria-live="polite">{sel.size} {sel.size === 1 ? noun.replace(/s$/, '') : noun} selected</span>{actions.map((a) => <s-button key={a.label} variant={a.variant ?? 'secondary'} tone={a.tone} icon={a.icon as 'export' | undefined} onClick={() => a.onAction([...sel], () => clear?.())}>{a.label}</s-button>)}{clear && <s-button variant="tertiary" onClick={() => clear()}>Clear selection</s-button>}</div>
            : filters}
        </s-box>
      )}
      <s-table-header-row>
        {canSelect && <s-table-header listSlot="inline"><s-checkbox accessibilityLabel={`Select all ${noun} on this page`} checked={allOnPage} indeterminate={onPageCount > 0 && !allOnPage} onChange={() => togglePage()} /></s-table-header>}
        {columns.map((c) => <s-table-header key={c.key} listSlot={c.listSlot} format={c.format}>{c.title}</s-table-header>)}
      </s-table-header-row>
      <s-table-body>
        {rows.length === 0 && (
          <s-table-row>{canSelect && <s-table-cell></s-table-cell>}<s-table-cell>{loading ? <s-stack direction="inline" gap="small" alignItems="center"><s-spinner accessibilityLabel="Loading rows" size="base" /><s-text color="subdued">Loading…</s-text></s-stack> : <s-stack direction="block" gap="small-300"><s-text fontWeight="semibold">{emptyHeading}</s-text><s-text color="subdued">{emptyBody}</s-text></s-stack>}</s-table-cell>{columns.slice(1).map((c) => <s-table-cell key={c.key}></s-table-cell>)}</s-table-row>
        )}
        {rows.map((r) => {
          const id = getId(r); const linkId = rowHref ? `row-${id}` : undefined; const first = columns[0];
          return (
            <s-table-row key={id} clickDelegate={linkId}>
              {canSelect && <s-table-cell><s-checkbox accessibilityLabel={`Select ${(first.text ? first.text(r) : nodeText(first.render(r))) || id}`} checked={sel.has(id)} onChange={() => toggle(id)} /></s-table-cell>}
              {columns.map((c, i) => <s-table-cell key={c.key}>{i === 0 && rowHref ? <s-link id={linkId} href={rowHref(r)}>{c.render(r)}</s-link> : c.render(r)}</s-table-cell>)}
            </s-table-row>
          );
        })}
      </s-table-body>
    </s-table>
  );
}

/** A DataTable with its own search, paging and selection, for simple lists. */
export function ListTable<T>({ rows, columns, getId, pageSize = 10, search, placeholder = 'Search', noun = 'rows', bulkActions, exportName, rowHref, emptyHeading, emptyBody }: { rows: T[]; columns: Column<T>[]; getId: (row: T) => string; pageSize?: number; search?: (row: T) => string; placeholder?: string; noun?: string; bulkActions?: BulkAction[]; exportName?: string; rowHref?: (row: T) => string; emptyHeading?: string; emptyBody?: string }) {
  const t = useTableState<T>(rows, { pageSize, getId, match: (r, _f, q) => !q || !search || search(r).toLowerCase().includes(q) });
  return (
    <DataTable<T> columns={columns} rows={t.pageRows} getId={getId} page={t.page} pageCount={t.pageCount} onPage={t.setPage} selected={t.selected} onToggle={t.toggle} onTogglePage={t.togglePage} onClear={t.clear} bulkActions={bulkActions ?? []} allRows={t.filtered} exportName={exportName} noun={noun} rowHref={rowHref} emptyHeading={emptyHeading} emptyBody={emptyBody}
      filters={<FilterBar>{search && <s-search-field label={placeholder} labelAccessibilityVisibility="exclusive" placeholder={placeholder} value={t.query} onInput={(e) => t.setQuery(e.currentTarget.value)} />}<PageInfo page={t.page} pageCount={t.pageCount} total={t.filtered.length} pageSize={t.pageSize} noun={noun} /></FilterBar>} />
  );
}

export function PageInfo({ page, pageCount, total, pageSize, noun = 'rows' }: { page: number; pageCount: number; total: number; pageSize: number; noun?: string }) {
  if (total === 0) return <s-text color="subdued">0 {noun}</s-text>;
  const from = page * pageSize + 1, to = Math.min(total, (page + 1) * pageSize);
  return <s-text color="subdued">{from}–{to} of {total} {noun} · page {page + 1} of {pageCount}</s-text>;
}

export function SortSelect({ options, value, dir, onChange, onDir }: { options: { value: string; label: string }[]; value: string; dir: 'asc' | 'desc'; onChange: (v: string) => void; onDir: () => void }) {
  return (
    <div className="rv-sort">
      <div className="rv-fb-i sel"><s-select label="Sort by" labelAccessibilityVisibility="exclusive" value={value} onChange={(e) => onChange(e.currentTarget.value)}>
        {options.map((o) => <s-option key={o.value} value={o.value}>Sort: {o.label}</s-option>)}
      </s-select></div>
      <s-button icon={dir === 'asc' ? 'arrow-up' : 'arrow-down'} accessibilityLabel={`Order: ${dir === 'asc' ? 'ascending' : 'descending'}. Activate to reverse.`} onClick={onDir} />
    </div>
  );
}

/**
 * Search-and-filter bar: one compact row that wraps on narrow screens. Polaris form controls render with
 * `display: contents`, so each one is wrapped to give the row something to size.
 */
export function FilterBar({ children }: { children: ReactNode }) {
  return <div className="rv-filterbar">{Children.toArray(children).map((c, i) => { const type = isValidElement(c) ? c.type : null; return <div key={i} className={`rv-fb-i${type === 's-search-field' ? ' grow' : type === 's-select' ? ' sel' : type === PageInfo ? ' info' : ''}`}>{c}</div>; })}</div>;
}
