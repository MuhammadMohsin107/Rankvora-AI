import { useState } from 'react';
import { Link } from 'react-router-dom';
import type { AreaRow } from '../../data/dashboard/dashboard.types';
import Badge from '../polaris/Badge';
import { SearchField } from '../polaris/fields';
import Panel, { Pager } from './Panel';
import { plural } from './format';
import { statusBadgeTone } from './scoreTone';

// As many rows as the audit history beside it shows, with the same row height and the same space above
// the table: the two cards come out the same height and their rows line up.
const PAGE_SIZE = 5;

/** Every area of every pillar with the score the latest audit gave it, searchable. */
export default function AreaTable({ areas }: { areas: AreaRow[] }) {
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(0);

  const needle = query.trim().toLowerCase();
  const found = needle
    ? areas.filter((area) => `${area.label} ${area.pillarLabel}`.toLowerCase().includes(needle))
    : areas;
  const pages = Math.max(1, Math.ceil(found.length / PAGE_SIZE));
  const current = Math.min(page, pages - 1);
  const rows = found.slice(current * PAGE_SIZE, (current + 1) * PAGE_SIZE);
  const first = found.length === 0 ? 0 : current * PAGE_SIZE + 1;

  return (
    <Panel title="Sub-area breakdown" subtitle="Every area and its score.">
      <div className="flex min-h-11 flex-wrap items-center gap-2 px-4 pt-3">
        <div className="min-w-0 flex-1 basis-40">
          <SearchField
            label="Search areas"
            placeholder="Search areas"
            value={query}
            onChange={(value) => {
              setQuery(value);
              setPage(0);
            }}
          />
        </div>
        <p className="text-[11px] tabular-nums text-surface-500" aria-live="polite">
          {first}–{first === 0 ? 0 : first + rows.length - 1} of {found.length} {plural(found.length, 'area')} · page {current + 1} of {pages}
        </p>
      </div>

      <div className="@container/areas min-w-0 flex-1 overflow-x-auto px-4 pt-2">
        <table className="w-full text-left text-[12px]">
          <thead>
            <tr className="whitespace-nowrap border-b border-surface-200 text-[11px] text-surface-500">
              <th scope="col" className="py-1.5 pr-2 font-medium">Area</th>
              <th scope="col" className="hidden py-1.5 pr-2 font-medium @sm/areas:table-cell">Pillar</th>
              <th scope="col" className="py-1.5 pr-2 text-right font-medium">Score</th>
              <th scope="col" className="py-1.5 pr-2 text-right font-medium">With issues</th>
              <th scope="col" className="py-1.5 font-medium">Status</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((area) => (
              <tr key={area.key} className="h-9 border-b border-surface-200/60 last:border-0">
                <td className="py-1.5 pr-2">
                  <Link to={area.route} className="font-medium text-brand-700 hover:underline">{area.label}</Link>
                  <span className="block text-[10.5px] text-surface-500 @sm/areas:hidden">{area.pillarLabel}</span>
                </td>
                <td className="hidden py-1.5 pr-2 text-surface-600 @sm/areas:table-cell">{area.pillarLabel}</td>
                <td className="py-1.5 pr-2 text-right tabular-nums text-surface-900">{area.score ?? '—'}</td>
                <td className="py-1.5 pr-2 text-right tabular-nums text-surface-900">{area.withIssues?.toLocaleString() ?? '—'}</td>
                <td className="py-1.5"><Badge tone={statusBadgeTone[area.status]}>{area.statusLabel}</Badge></td>
              </tr>
            ))}
            {rows.length === 0 && (
              <tr>
                <td colSpan={5} className="py-6 text-center text-surface-500">No area matches “{query.trim()}”.</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <div className="flex justify-end px-4 pb-3 pt-2">
        <Pager page={current} pages={pages} onChange={setPage} label="areas" />
      </div>
    </Panel>
  );
}
