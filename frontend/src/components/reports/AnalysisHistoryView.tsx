import { useState } from 'react';
import { fetchScoreHistory, type AnalysisList } from '../../data/reports.repository';
import Panel, { Pager } from '../dashboard/Panel';
import ScoreTrendChart from '../dashboard/ScoreTrendChart';
import Button from '../polaris/Button';
import ExportCsvButton from './ExportCsvButton';
import { formatReportDate } from './format';
import { ReportError, ReportSkeleton } from './ReportParts';
import { useLoad } from './useLoad';

const PAGE_SIZE = 10;

/** The score over time, and every analysis behind it. */
export default function AnalysisHistoryView({ list, onOpen, refreshKey }: { list: AnalysisList; onOpen: (id: number) => void; refreshKey: number }) {
  const [page, setPage] = useState(0);
  const history = useLoad(`history:${refreshKey}`, fetchScoreHistory);
  const pages = Math.max(1, Math.ceil(list.items.length / PAGE_SIZE));
  const current = Math.min(page, pages - 1);

  return (
    <div className="space-y-3">
      {history.loading && !history.data && <ReportSkeleton label="Loading the score history" />}
      {history.error && <ReportError heading="The score history could not be loaded" error={history.error} onRetry={history.reload} />}
      {history.data && <ScoreTrendChart history={history.data} />}

      <Panel
        title="All analyses"
        subtitle={list.total > list.items.length
          ? `The newest ${list.items.length.toLocaleString()} of ${list.total.toLocaleString()}.`
          : 'Newest first.'}
      >
        <div className="min-w-0 overflow-x-auto px-4 pt-2">
          <table className="w-full text-left text-[12px]">
            <thead>
              <tr className="whitespace-nowrap border-b border-surface-200 text-[11px] text-surface-500">
                <th scope="col" className="py-1.5 pr-2 font-medium">Analysis</th>
                <th scope="col" className="py-1.5 pr-2 text-right font-medium">Score</th>
                <th scope="col" className="py-1.5 pr-2 text-right font-medium">Issues</th>
                <th scope="col" className="py-1.5 pr-2 text-right font-medium">Critical</th>
                <th scope="col" className="py-1.5 font-medium"><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody className="tabular-nums">
              {list.items.slice(current * PAGE_SIZE, (current + 1) * PAGE_SIZE).map((analysis) => (
                <tr key={analysis.id} className="border-b border-surface-200/60 text-surface-900 last:border-0">
                  <td className="py-1.5 pr-2">{formatReportDate(analysis.runAt)}</td>
                  <td className="py-1.5 pr-2 text-right font-semibold">{analysis.overallScore ?? '—'}</td>
                  <td className="py-1.5 pr-2 text-right">{analysis.issues.toLocaleString()}</td>
                  <td className="py-1.5 pr-2 text-right">{analysis.critical.toLocaleString()}</td>
                  <td className="py-1.5">
                    <div className="flex flex-wrap justify-end gap-1.5">
                      <Button variant="secondary" onClick={() => onOpen(analysis.id)} accessibilityLabel={`Open the analysis of ${formatReportDate(analysis.runAt)}`}>
                        Open
                      </Button>
                      <ExportCsvButton auditId={analysis.id} />
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="flex items-center justify-end gap-2 px-4 pb-3 pt-2">
          {pages > 1 && <p className="text-[11px] tabular-nums text-surface-500" aria-live="polite">Page {current + 1} of {pages}</p>}
          <Pager page={current} pages={pages} onChange={setPage} label="analyses" />
        </div>
      </Panel>
    </div>
  );
}
