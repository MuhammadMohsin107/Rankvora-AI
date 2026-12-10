import { useState, type Ref } from 'react';
import type { HistoryPoint } from '../../data/dashboard/dashboard.types';
import Panel, { Pager } from './Panel';
import { formatDateTime, plural } from './format';

const PAGE_SIZE = 5;

/** The audits behind the chart, newest first, each with the score it produced. */
export default function AuditHistory({ history, totalAreas, ref }: { history: HistoryPoint[]; totalAreas: number; ref?: Ref<HTMLElement> }) {
  const [page, setPage] = useState(0);
  // `history` is oldest first; the change on each row is against the audit before it.
  const newestFirst = history.map((_, index) => {
    const at = history.length - 1 - index;
    return { point: history[at], change: at === 0 ? null : history[at].overall - history[at - 1].overall };
  });
  const pages = Math.max(1, Math.ceil(newestFirst.length / PAGE_SIZE));
  const current = Math.min(page, pages - 1);
  const rows = newestFirst.slice(current * PAGE_SIZE, (current + 1) * PAGE_SIZE);
  const first = newestFirst.length === 0 ? 0 : current * PAGE_SIZE + 1;
  const latestId = history[history.length - 1]?.id;

  return (
    <Panel ref={ref} title="Audit history" subtitle="Each measured audit, with the score it produced." className="scroll-mt-3">
      <p className="flex min-h-11 items-center justify-end px-4 pt-3 text-right text-[11px] tabular-nums text-surface-500" aria-live="polite">
        {first}–{first === 0 ? 0 : first + rows.length - 1} of {newestFirst.length} {plural(newestFirst.length, 'audit')} · page {current + 1} of {pages}
      </p>
      <div className="min-w-0 flex-1 overflow-x-auto px-4 pt-2">
        <table className="w-full text-left text-[12px]">
          <thead>
            <tr className="whitespace-nowrap border-b border-surface-200 text-[11px] text-surface-500">
              <th scope="col" className="py-1.5 pr-2 font-medium">Audit</th>
              <th scope="col" className="py-1.5 pr-2 text-right font-medium">Overall</th>
              <th scope="col" className="py-1.5 pr-2 text-right font-medium">Change</th>
              <th scope="col" className="py-1.5 text-right font-medium">Areas</th>
            </tr>
          </thead>
          <tbody className="tabular-nums">
            {rows.map(({ point, change }) => (
              <tr key={point.id} className="h-9 border-b border-surface-200/60 last:border-0">
                <td className="py-1.5 pr-2 text-surface-900">
                  {formatDateTime(point.runAt)}
                  {point.id === latestId && <span className="font-semibold text-surface-500"> · Latest</span>}
                </td>
                <td className="py-1.5 pr-2 text-right font-semibold text-surface-900">{point.overall}</td>
                <td className={`py-1.5 pr-2 text-right ${change === null || change === 0 ? 'text-surface-500' : change > 0 ? 'text-success-700' : 'text-critical-700'}`}>
                  {change === null ? '—' : change > 0 ? `+${change}` : change}
                </td>
                <td className="py-1.5 text-right text-surface-600">
                  {point.areasMeasured === null ? '—' : `${point.areasMeasured}/${totalAreas}`}
                </td>
              </tr>
            ))}
            {rows.length === 0 && (
              <tr>
                <td colSpan={4} className="py-6 text-center text-surface-500">No measured audit yet.</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <div className="flex justify-end px-4 pb-3 pt-2">
        <Pager page={current} pages={pages} onChange={setPage} label="audits" />
      </div>
    </Panel>
  );
}
