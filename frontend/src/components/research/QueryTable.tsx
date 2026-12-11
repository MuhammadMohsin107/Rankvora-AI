import { useState } from 'react';
import { ArrowDown, ArrowUp } from 'lucide-react';
import { normalizeKeyword, type Opportunity, type QueryReport, type QueryRow } from '../../data/keywords.repository';
import Panel, { Pager } from '../dashboard/Panel';
import { plural } from '../dashboard/format';
import { SearchField } from '../polaris/fields';
import Tabs from '../ui/Tabs';
import { PositionChange, TrackButton, WriteLink, formatCtr, formatPosition } from './keywordShared';

const PAGE_SIZE = 15;

type SortKey = 'query' | 'clicks' | 'impressions' | 'ctr' | 'position';

const COLUMNS: Array<{ key: SortKey; label: string }> = [
  { key: 'query', label: 'Search' },
  { key: 'clicks', label: 'Clicks' },
  { key: 'impressions', label: 'Impressions' },
  { key: 'ctr', label: 'CTR' },
  { key: 'position', label: 'Position' },
];

export const OPPORTUNITY_LABEL: Record<Opportunity, string> = {
  'low-ctr': 'Rarely clicked',
  striking: 'Within reach',
  buried: 'Far down',
};

type Filter = 'all' | Opportunity;

function why(row: QueryRow): string {
  if (row.opportunity === 'low-ctr' && row.usualCtr !== null) {
    return `Clicked ${formatCtr(row.ctr)} of the time. Your searches around this position usually get ${formatCtr(row.usualCtr)}. Try a better title and description.`;
  }
  if (row.opportunity === 'striking') return 'Ranking between 4 and 20. Improving the page can move it up.';
  return 'Below position 20. A page written for this search may do better.';
}

/**
 * The searches Google showed the store for. With `opportunities`, only those worth working on, each
 * with the reason it is there.
 */
export default function QueryTable({
  report,
  opportunities = false,
  tracked,
  onTrack,
}: {
  report: QueryReport;
  opportunities?: boolean;
  tracked: Set<string>;
  onTrack: (keyword: string) => void;
}) {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [sort, setSort] = useState<{ key: SortKey; down: boolean }>({ key: opportunities ? 'impressions' : 'clicks', down: true });
  const [page, setPage] = useState(0);

  const base = opportunities ? report.rows.filter((row) => row.opportunity !== null) : report.rows;
  const needle = query.trim().toLowerCase();
  const found = base
    .filter((row) => (filter === 'all' || row.opportunity === filter) && (!needle || row.query.toLowerCase().includes(needle)))
    .sort((a, b) => {
      const order = sort.key === 'query' ? a.query.localeCompare(b.query) : a[sort.key] - b[sort.key];
      return sort.down ? -order : order;
    });
  const pages = Math.max(1, Math.ceil(found.length / PAGE_SIZE));
  const current = Math.min(page, pages - 1);
  const rows = found.slice(current * PAGE_SIZE, (current + 1) * PAGE_SIZE);

  const sortBy = (key: SortKey) => {
    // Position starts best-first (smallest), words from A; counts start largest-first.
    setSort((now) => (now.key === key ? { key, down: !now.down } : { key, down: key !== 'position' && key !== 'query' }));
    setPage(0);
  };

  const subtitle = opportunities
    ? `Searches shown at least ${report.thresholds.minImpressions} times that could do better. “Rarely clicked” compares with your own searches at a similar position.`
    : report.truncated
      ? `The ${report.rows.length.toLocaleString()} searches with the most clicks. There are more.`
      : 'Every search Google reported for this period. It leaves out very rare ones to protect privacy.';

  return (
    <Panel title={opportunities ? 'Opportunities' : 'Search queries'} subtitle={subtitle}>
      <div className="flex flex-wrap items-center gap-2 px-4 pt-3">
        <div className="min-w-0 flex-1 basis-48">
          <SearchField label="Find a search" placeholder="Find a search" value={query} onChange={(value) => { setQuery(value); setPage(0); }} />
        </div>
        {opportunities && (
          <Tabs<Filter>
            label="Filter opportunities"
            active={filter}
            onChange={(next) => { setFilter(next); setPage(0); }}
            tabs={[
              { id: 'all', label: 'All', count: base.length },
              ...(Object.keys(OPPORTUNITY_LABEL) as Opportunity[]).map((key) => ({ id: key as Filter, label: OPPORTUNITY_LABEL[key], count: base.filter((row) => row.opportunity === key).length })),
            ]}
          />
        )}
        <p className="text-[11px] tabular-nums text-surface-500" aria-live="polite">{found.length.toLocaleString()} {plural(found.length, 'search', 'searches')}</p>
      </div>

      <div className="overflow-x-auto px-4 pt-2">
        <table className="w-full text-left text-[12px]">
          <thead>
            <tr className="whitespace-nowrap border-b border-surface-200 text-[11px] text-surface-500">
              {COLUMNS.map((column) => {
                const active = sort.key === column.key;
                const Arrow = sort.down ? ArrowDown : ArrowUp;
                return (
                  <th key={column.key} scope="col" aria-sort={active ? (sort.down ? 'descending' : 'ascending') : 'none'} className={`py-1.5 pr-3 font-medium ${column.key === 'query' ? '' : 'text-right'}`}>
                    <button type="button" onClick={() => sortBy(column.key)} className="inline-flex cursor-pointer items-center gap-0.5 rounded hover:text-surface-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500">
                      {column.label}
                      {active && <Arrow size={11} aria-hidden="true" />}
                    </button>
                  </th>
                );
              })}
              <th scope="col" className="py-1.5 font-medium"><span className="sr-only">Actions</span></th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.query} className="border-b border-surface-200/60 align-top last:border-0">
                <th scope="row" className="min-w-[12rem] py-2 pr-3 font-medium text-surface-950">
                  {row.query}
                  {opportunities && row.opportunity && (
                    <span className="block text-[11px] font-normal leading-snug text-surface-500">
                      <span className="font-semibold text-surface-700">{OPPORTUNITY_LABEL[row.opportunity]}.</span> {why(row)}
                    </span>
                  )}
                </th>
                <td className="py-2 pr-3 text-right tabular-nums text-surface-900">{row.clicks.toLocaleString()}</td>
                <td className="py-2 pr-3 text-right tabular-nums text-surface-900">{row.impressions.toLocaleString()}</td>
                <td className="py-2 pr-3 text-right tabular-nums text-surface-900">{formatCtr(row.ctr)}</td>
                <td className="whitespace-nowrap py-2 pr-3 text-right tabular-nums text-surface-900">
                  <span className="mr-1.5">{formatPosition(row.position)}</span>
                  <PositionChange now={row.position} before={row.previousPosition} />
                </td>
                <td className="py-1.5">
                  <div className="flex justify-end gap-1">
                    <TrackButton keyword={row.query} tracked={tracked.has(normalizeKeyword(row.query))} onTrack={() => onTrack(row.query)} />
                    <WriteLink keyword={row.query} />
                  </div>
                </td>
              </tr>
            ))}
            {rows.length === 0 && (
              <tr>
                <td colSpan={6} className="py-8 text-center text-surface-500">
                  {report.rows.length === 0
                    ? 'Google reported no searches for this period.'
                    : base.length === 0 ? 'Nothing stands out in this period.' : 'No search matches.'}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <div className="flex justify-end px-4 pb-3 pt-2">
        <Pager page={current} pages={pages} onChange={setPage} label="searches" />
      </div>
    </Panel>
  );
}
