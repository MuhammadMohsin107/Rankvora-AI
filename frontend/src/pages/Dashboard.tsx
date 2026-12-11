import { useEffect, useState, useCallback, useRef, type RefObject } from 'react';
import type { DashboardData } from '../data/dashboard/dashboard.types';
import { fetchDashboardData } from '../data/dashboard/dashboard.repository';
import { downloadDashboardReport } from '../data/dashboard/report';
import AppPage from '../components/polaris/AppPage';
import Banner from '../components/polaris/Banner';
import AreaTable from '../components/dashboard/AreaTable';
import AuditHistory from '../components/dashboard/AuditHistory';
import CriticalAlert from '../components/dashboard/CriticalAlert';
import DashboardEmpty from '../components/dashboard/DashboardEmpty';
import DashboardError from '../components/dashboard/DashboardError';
import DashboardHeader from '../components/dashboard/DashboardHeader';
import DashboardSkeleton from '../components/dashboard/DashboardSkeleton';
import HealthHero from '../components/dashboard/HealthHero';
import IssuesPanel, { type IssueFilter, type IssuesFocus } from '../components/dashboard/IssuesPanel';
import Outcomes from '../components/dashboard/Outcomes';
import PillarCards from '../components/dashboard/PillarCards';
import ScoreTrendChart from '../components/dashboard/ScoreTrendChart';
import ScoringHelp from '../components/dashboard/ScoringHelp';
import SeverityBreakdown from '../components/dashboard/SeverityBreakdown';
import { ActivityPanel, SetupPanel, WaitingPanel } from '../components/dashboard/WorkPanels';
import {
  approvalsFrom,
  scheduleFrom,
  useDashboardSignals,
  useFixAvailable,
  useOnboardingSnapshot,
} from '../components/dashboard/useDashboardExtras';
import SetupResumeCard from '../components/onboarding/SetupResumeCard';
import SetupStatusCard from '../components/onboarding/SetupStatusCard';
import { ApiError } from '../lib/api';
import { useAuditCompletion, useAuditRun } from '../data/useAuditRun';

type LoadState = 'loading' | 'success' | 'empty' | 'error';

export default function Dashboard() {
  const [data, setData] = useState<DashboardData | null>(null);
  const [state, setState] = useState<LoadState>('loading');
  // Set when the store's latest audit is of a different shop than the one connected now — the
  // server's own sentence, naming both shops.
  const [staleNotice, setStaleNotice] = useState<string | null>(null);

  // A figure higher up the page was clicked: which view of the issue list it asked for.
  const [issuesFocus, setIssuesFocus] = useState<IssuesFocus | null>(null);
  const showIssues = (filter: IssueFilter) => setIssuesFocus({ filter, token: Date.now() });
  // On the next tick: a Polaris button finishes its own click handling after ours, and that cancels a
  // smooth scroll started inside it.
  const scrollTo = (target: RefObject<HTMLElement | null>) =>
    window.setTimeout(() => target.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 0);
  const pillarsRef = useRef<HTMLDivElement>(null);
  const historyRef = useRef<HTMLElement>(null);
  const scoringRef = useRef<HTMLElementTagNameMap['s-modal']>(null);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);

  const loadData = useCallback(async (isRefresh = false) => {
    try {
      // A refresh keeps the current dashboard on screen and swaps the numbers when they arrive;
      // only the first load may blank the page out to a skeleton.
      if (!isRefresh) setState('loading');
      const result = await fetchDashboardData();
      setData(result);
      setStaleNotice(null);
      setState('success');
    } catch (err) {
      // A store that has never been audited is a first-run state, not a failure — the backend
      // says so explicitly with AUDITS_NOT_FOUND, so don't show it as a broken dashboard.
      // AUDIT_STALE_STORE is the same truth for a newly connected shop: the history on file
      // describes another store, so there is no audit of THIS one to show yet.
      const noAuditOfThisStore = err instanceof ApiError && (err.code === 'AUDITS_NOT_FOUND' || err.code === 'AUDIT_STALE_STORE');
      setStaleNotice(err instanceof ApiError && err.code === 'AUDIT_STALE_STORE' ? err.message : null);
      setState(noAuditOfThisStore ? 'empty' : 'error');
    }
  }, []);

  /**
   * Re-analyze RE-ANALYSES the store, then reloads from the audit that run produced.
   *
   * It used to call fetchDashboardData() alone: the same stored audit, re-read and re-rendered.
   * Every number came back identical and "Analyzed 1d ago" stayed 1d ago, which is exactly what
   * a button that does nothing looks like. The five pillar dashboards already ran a real audit
   * behind the same label — this is the same hook, so the dashboard cannot drift from them again.
   */
  const auditRun = useAuditRun();
  const refresh = () => void auditRun.run();
  // Whichever page started an analysis, this one loads its results when it finishes.
  useAuditCompletion(() => loadData(true));

  useEffect(() => {
    loadData();
  }, [loadData]);

  // Read beside the audit, never as part of it: the page does not wait for any of these.
  const [signals, retrySignals] = useDashboardSignals(state === 'success' && data ? data.lastUpdated : null);
  const snapshot = useOnboardingSnapshot();
  const fixAvailable = useFixAvailable();

  const exportReport = async () => {
    setExporting(true);
    setExportError(null);
    try {
      await downloadDashboardReport();
    } catch (err) {
      setExportError(err instanceof Error ? err.message : 'Please try again.');
    } finally {
      setExporting(false);
    }
  };

  // Every state sits in the same page frame, so the title bar keeps its "Dashboard" heading while the
  // data loads, is missing, or fails to load. The main action (Re-analyze) is on the score itself once
  // there is a dashboard to refresh; before that, the empty state carries its own "Start first analysis".
  if (state === 'loading') {
    return <AppPage heading="Dashboard" headingInContent><DashboardSkeleton /></AppPage>;
  }

  if (state === 'empty') {
    // A store with no audit yet is the likeliest place to find unfinished setup, so the resume
    // card sits above the empty state rather than only on a populated dashboard.
    return (
      <AppPage heading="Dashboard">
        <div className="page-shell space-y-3 pb-0">
          <SetupResumeCard />
          <SetupStatusCard />
        </div>
        <DashboardEmpty notice={staleNotice} />
      </AppPage>
    );
  }

  if (state === 'error' || !data) {
    return <AppPage heading="Dashboard"><DashboardError onRetry={() => loadData()} /></AppPage>;
  }

  const approvals = approvalsFrom(signals);

  return (
    <AppPage heading="Dashboard" headingInContent>
      {/* The cards lay themselves out by the width of this column (@container), not of the window:
          inside the Shopify admin the sidebar takes part of the window. */}
      <div className="dashboard-shell @container space-y-3 motion-safe:animate-fade-in">
        {/* Renders nothing once guided setup is finished — see SetupResumeCard. */}
        <SetupResumeCard />

        <DashboardHeader
          data={data}
          onShowScoring={() => scoringRef.current?.showOverlay?.()}
          onExport={() => void exportReport()}
          exporting={exporting}
        />
        {exportError && (
          <Banner tone="critical" heading="The report could not be downloaded">
            <s-text>{exportError}</s-text>
          </Banner>
        )}

        {/* The analysis running, finished or failed is shown by the banner above every page
            (components/audit/AnalysisBanner.tsx), with the way forward when it failed. */}
        <CriticalAlert issues={data.priorityIssues} onReview={() => showIssues('critical')} />

        <HealthHero
          data={data}
          approvals={approvals}
          schedule={scheduleFrom(snapshot)}
          running={auditRun.running}
          progress={auditRun.progress}
          onReanalyze={refresh}
          onShowIssues={showIssues}
          onShowPillars={() => scrollTo(pillarsRef)}
        />

        <div ref={pillarsRef} className="scroll-mt-3">
          <PillarCards pillars={data.pillars} history={data.history} />
        </div>

        <div className="grid grid-cols-1 gap-3 @4xl:grid-cols-3">
          <ScoreTrendChart history={data.history} className="@4xl:col-span-2" />
          <SeverityBreakdown issues={data.priorityIssues} pillars={data.pillars} onSelectSeverity={showIssues} />
        </div>

        <Outcomes state={signals} onRetry={retrySignals} />

        {/* Two equal halves, equal in height too. From @4xl the issue list is taken OUT of the row's
            sizing (absolute, filling its cell), so the row is as tall as the column beside it and the
            list scrolls inside that height. The min-height keeps the list usable when that column is
            short, and the column's last card then grows so the two bottoms still meet. */}
        <div className="grid grid-cols-1 gap-3 @4xl:min-h-[360px] @4xl:grid-cols-2">
          <div className="relative min-w-0">
            <div className="h-full @4xl:absolute @4xl:inset-0">
              <IssuesPanel
                issues={data.priorityIssues}
                areas={data.areas}
                pillarCount={data.pillars.length}
                fixAvailable={fixAvailable}
                focusRequest={issuesFocus}
              />
            </div>
          </div>
          <div className="flex min-w-0 flex-col gap-3 @4xl:[&>:last-child]:flex-1">
            <WaitingPanel state={signals} total={approvals.total} />
            <ActivityPanel
              state={signals}
              running={auditRun.running}
              progress={auditRun.progress}
              stage={auditRun.stage}
              lastUpdated={data.lastUpdated}
              onShowHistory={() => scrollTo(historyRef)}
            />
            <SetupPanel snapshot={snapshot} />
          </div>
        </div>

        {/* The row's two tables are always the same height: the shorter card stretches. */}
        <div className="grid grid-cols-1 gap-3 @4xl:grid-cols-2">
          <AreaTable areas={data.areas} />
          <AuditHistory ref={historyRef} history={data.history} totalAreas={data.areas.length} />
        </div>
      </div>
      <ScoringHelp ref={scoringRef} />
    </AppPage>
  );
}
