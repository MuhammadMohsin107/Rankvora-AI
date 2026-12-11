import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { FileBarChart, GitCompareArrows } from 'lucide-react';
import EmptyState from '../components/layout/EmptyState';
import AppPage from '../components/polaris/AppPage';
import Button from '../components/polaris/Button';
import AnalysisComparisonView from '../components/reports/AnalysisComparisonView';
import AnalysisHistoryView from '../components/reports/AnalysisHistoryView';
import AnalysisSummaryView from '../components/reports/AnalysisSummaryView';
import { ReportError, ReportSkeleton } from '../components/reports/ReportParts';
import { useLoad } from '../components/reports/useLoad';
import Tabs from '../components/ui/Tabs';
import type { StoreRow } from '../data/api.types';
import { fetchAnalyses, type AnalysisListItem } from '../data/reports.repository';
import { useAuditCompletion, useAuditRun } from '../data/useAuditRun';
import { api } from '../lib/api';

type View = 'compare' | 'summary' | 'history';

const VIEWS: Array<{ id: View; label: string }> = [
  { id: 'compare', label: 'Compare' },
  { id: 'summary', label: 'Summary' },
  { id: 'history', label: 'All analyses' },
];

/** An id from the address, or null for anything that is not one. */
function idParam(value: string | null): number | null {
  const id = Number(value);
  return value !== null && Number.isInteger(id) && id > 0 ? id : null;
}

/**
 * What is compared when the address does not say: `wanted` (else the latest) against the newest
 * measured analysis before it. The oldest there is has none, so it is the earlier side of a
 * comparison with the latest. `items` is newest first and holds at least two.
 */
function defaultPair(items: AnalysisListItem[], wanted: number | null): { from: number; to: number } {
  const to = wanted ?? items[0].id;
  const index = items.findIndex((item) => item.id === to);
  const older = index === -1 ? items.slice(1) : items.slice(index + 1);
  const previous = older.find((item) => item.overallScore !== null) ?? older[0];
  return previous ? { from: previous.id, to } : { from: to, to: items[0].id };
}

/**
 * Past analyses of the store: two side by side, one on its own, or all of them — each exportable and
 * printable. What is shown is in the address (?audit=, ?view=, ?from=, ?to=), so a notification's
 * link opens the analysis it is about and a reload stays put.
 */
export default function Reports() {
  const [params, setParams] = useSearchParams();
  const { running, run } = useAuditRun();
  const [finishedRuns, setFinishedRuns] = useState(0);
  const list = useLoad('analyses', fetchAnalyses);
  const store = useLoad('store', () => api.get<StoreRow>('/stores/current'));
  useAuditCompletion(() => {
    list.reload();
    setFinishedRuns((count) => count + 1);
  });

  const items = list.data?.items ?? [];
  const audit = idParam(params.get('audit'));
  const asked = VIEWS.find((view) => view.id === params.get('view'))?.id;
  const view: View = asked ?? (audit !== null || items.length < 2 ? 'summary' : 'compare');
  const storeName = store.data?.name ?? '';

  const show = (changes: Record<string, string>, { replace = false } = {}) => {
    const next = new URLSearchParams(params);
    for (const [key, value] of Object.entries(changes)) next.set(key, value);
    setParams(next, { replace });
  };
  const open = (id: number) => show({ view: 'summary', audit: String(id) });

  const summaryId = audit ?? items[0]?.id ?? null;
  let pair: { from: number; to: number } | null = null;
  if (items.length >= 2) {
    const from = idParam(params.get('from'));
    const to = idParam(params.get('to'));
    pair = from !== null && to !== null ? { from, to } : defaultPair(items, to ?? audit);
  }

  const empty = list.data !== null && items.length === 0 && audit === null;

  return (
    <AppPage
      heading="Reports"
      description={<>Compare analyses{storeName ? ` of ${storeName}` : ''}, open a past one, and export or print it. Create report analyzes your store again.</>}
      primaryAction={{ label: 'Create report', onClick: () => void run(), loading: running, accessibilityLabel: 'Create report: analyze the store again' }}
    >
      {list.loading && !list.data && <ReportSkeleton label="Loading reports" />}
      {list.error && <ReportError heading="Your reports could not be loaded" error={list.error} onRetry={list.reload} />}

      {empty && (
        <EmptyState icon={FileBarChart} title="No analysis of this store yet" action={<Button onClick={() => void run()} loading={running}>Create report</Button>}>
          Your first report appears here once an analysis finishes.
        </EmptyState>
      )}

      {list.data && !empty && (
        <>
          <div>
            <Tabs<View> label="Report view" tabs={VIEWS} active={view} onChange={(id) => show({ view: id })} />
          </div>

          {view === 'compare' && (pair ? (
            <AnalysisComparisonView
              analyses={items}
              fromId={pair.from}
              toId={pair.to}
              storeName={storeName}
              onChange={(from, to) => show({ view: 'compare', from: String(from), to: String(to) }, { replace: true })}
            />
          ) : (
            <EmptyState icon={GitCompareArrows} title="A comparison needs two analyses">
              Create another report to see what changed.
            </EmptyState>
          ))}

          {view === 'summary' && summaryId !== null && (
            <AnalysisSummaryView
              analyses={items}
              selectedId={summaryId}
              storeName={storeName}
              onSelect={(id) => show({ view: 'summary', audit: String(id) }, { replace: true })}
              onShowLatest={() => open(items[0].id)}
            />
          )}

          {view === 'history' && <AnalysisHistoryView list={list.data} onOpen={open} refreshKey={finishedRuns} />}
        </>
      )}
    </AppPage>
  );
}
