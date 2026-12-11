import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertCircle, Radar } from 'lucide-react';
import {
  type EvidenceRow,
  type RowStatus,
  type SubPillarAnalysis,
  type SubPillarFinding,
} from '../../data/seo/subpillar.model';
import { fetchSubPillarAnalysis, isNotAuditedYet } from '../../data/seo/subpillar.repository';
import AppPage from '../../components/polaris/AppPage';
import ScoreCard from '../../components/seo/subpillar/ScoreCard';
import HealthCard from '../../components/seo/subpillar/HealthCard';
import FindingsList from '../../components/seo/subpillar/FindingsList';
import EvidenceTable from '../../components/seo/subpillar/EvidenceTable';
import InvestigationDrawer from '../../components/seo/subpillar/InvestigationDrawer';
import SubPillarSkeleton from '../../components/seo/subpillar/SubPillarSkeleton';
import AreaDescription from '../../components/seo/subpillar/AreaDescription';
import RelatedAreas from '../../components/seo/subpillar/RelatedAreas';
import EmptyState from '../../components/layout/EmptyState';
import PageSettingsPanel from '../../components/settings/PageSettingsPanel';
import RunAuditButton from '../../components/audit/RunAuditButton';
import { isSubPillarFixable, isSubPillarImplemented } from '../../data/audits.capabilities';
import {
  getDefaultSubPillarSettings,
  getSubPillarSettingsDefinition,
  hasSubPillarSettings,
  type PageSettingValue,
} from '../../data/pageSettings.registry';
import { useAuditCompletion, useAuditRun } from '../../data/useAuditRun';
import { fetchSubPillarSettings, saveSubPillarSettings } from '../../data/pageSettings.repository';
import GrantShopifyAccess from '../../components/audit/GrantShopifyAccess';
import { ApiError } from '../../lib/api';
import Button from '../../components/polaris/Button';

type LoadState = 'loading' | 'success' | 'empty' | 'error';

interface Props {
  /** The sub-pillar's own analysis. Layout is shared; data is not. */
  analysis: SubPillarAnalysis;
  /**
   * A configuration surface belonging to this sub-pillar alone, rendered under the header and
   * above the score.
   *
   * A slot rather than a branch: Image Alt Text has a template builder and the other seven
   * sub-pillars do not, and putting `slug === 'image-alt-text'` inside this shared template would
   * make every future exception another condition in a file that is supposed to be identical for
   * all of them. The route decides; the template just renders what it is given.
   */
  configurator?: React.ReactNode;
  /**
   * A section belonging to this sub-pillar alone, shown in the page itself — above its findings, and also
   * when there is no audit yet, for a section that does not depend on one. Internal Links has the complete
   * link scan, which reads the whole store and needs no audit; the route decides, as with `configurator`.
   */
  extraSection?: React.ReactNode;
}

/**
 * The approved SEO sub-pillar template (established on Title Tags).
 * Every SEO sub-pillar renders through this shell and supplies its own
 * score, findings, evidence columns and terminology.
 */
export default function SeoSubPillarPage({ analysis, configurator, extraSection }: Props) {
  const [data, setData] = useState<SubPillarAnalysis | null>(null);
  const [state, setState] = useState<LoadState>('loading');
  const [isRefreshing, setIsRefreshing] = useState(false);
  // What the server said when loading failed, or why there is no audit for this store. Shown as
  // is: "could not be retrieved" for every cause hid the one sentence that says what to do.
  const [loadMessage, setLoadMessage] = useState<string | null>(null);
  // The finding under investigation, plus the row it was opened from. `row` is null when the user
  // came from the findings list, where they picked an issue rather than a specific item.
  const [investigation, setInvestigation] = useState<{ finding: SubPillarFinding; rows: EvidenceRow[] } | null>(null);
  const [statusFilter, setStatusFilter] = useState<RowStatus | 'All'>('All');
  const [settingsOpen, setSettingsOpen] = useState(false);
  // Values saved to the store from the investigation drawer, shown in the table until the next
  // analysis replaces its rows.
  const [drawerSaves, setDrawerSaves] = useState<Array<{ id: string; value: string }>>([]);
  useEffect(() => { setDrawerSaves([]); }, [data]);
  // null = not yet known / lookup failed. Treated as "assume measurable" so a capability outage
  // never hides a Run Audit button that would actually have worked.
  const [implemented, setImplemented] = useState<boolean | null>(null);
  // Whether the server can write this sub-pillar's field. False until it says so: a fix that cannot
  // be saved is never offered.
  const [fixable, setFixable] = useState(false);
  const [pageSettings, setPageSettings] = useState<Record<string, PageSettingValue>>(() => getDefaultSubPillarSettings(analysis.slug));
  // Last values loaded from / saved to the API — what "close without saving" reverts to.
  const savedSettingsRef = useRef<Record<string, PageSettingValue>>(pageSettings);
  const evidenceRef = useRef<HTMLDivElement>(null);
  const settingsDefinition = getSubPillarSettingsDefinition(analysis.slug);
  // A page with nothing to configure shows no Settings button — never another page's settings.
  const settingsAvailable = hasSubPillarSettings(analysis.slug);

  useEffect(() => {
    let active = true;
    savedSettingsRef.current = getDefaultSubPillarSettings(analysis.slug);
    setPageSettings(savedSettingsRef.current);
    setSettingsOpen(false);
    isSubPillarImplemented('seo', analysis.slug)
      .then((value) => { if (active) setImplemented(value); })
      .catch(() => { if (active) setImplemented(null); });
    setFixable(false);
    isSubPillarFixable(analysis.slug)
      .then((value) => { if (active) setFixable(value); })
      .catch(() => { if (active) setFixable(false); });
    if (hasSubPillarSettings(analysis.slug)) {
      fetchSubPillarSettings(analysis.slug)
        .then((values) => { if (active) { savedSettingsRef.current = values; setPageSettings(values); } })
        .catch((error) => console.error('Failed to load page settings', error));
    }
    return () => { active = false; };
  }, [analysis.slug]);

  const load = useCallback(
    async (isRefresh = false) => {
      try {
        if (isRefresh) setIsRefreshing(true);
        else setState('loading');
        const result = await fetchSubPillarAnalysis(analysis);
        setData(result);
        setLoadMessage(null);
        setState('success');
      } catch (error) {
        // A store with no audit yet is a first-run state, not a failure. Without this the page
        // shows "Unable to load", implying something broke when nothing has been measured.
        const notAudited = isNotAuditedYet(error);
        // The stale-shop case explains itself (which shop the old audit was of); a plain "no audit
        // yet" needs no extra sentence. A real failure carries the server's message.
        setLoadMessage(
          error instanceof ApiError && (!notAudited || error.code === 'AUDIT_STALE_STORE') ? error.message : null,
        );
        // Drop results already on screen: after a failed reload they would describe a state the
        // server no longer vouches for.
        setData(null);
        setState(notAudited ? 'empty' : 'error');
      } finally {
        setIsRefreshing(false);
      }
    },
    [analysis],
  );

  // "Re-analyze" must re-ANALYSE the store — run a real audit and wait for it — not re-read the
  // audit already stored, which rendered the same numbers and looked like it had done something.
  // Same hook the pillar dashboards' Refresh uses; load() picks up the new audit once it lands.
  const auditRun = useAuditRun();
  const reanalyze = () => void auditRun.run();
  // Whichever page started an analysis, this one loads its results when it finishes.
  useAuditCompletion(() => load(true));

  // Reset view state when navigating between sub-pillars.
  useEffect(() => {
    setInvestigation(null);
    setStatusFilter('All');
    load();
  }, [load]);

  /**
   * Filters the evidence table to one status and scrolls to it.
   *
   * The status is applied ONLY if a row actually carries it. A finding's `issueType` and the
   * statuses its evidence rows use are set independently by each check, and where they disagree
   * the table filtered down to nothing and rendered "Nothing matches these filters" — reached by
   * pressing a control whose whole purpose is to show evidence. Falling back to 'All' shows the
   * rows that do exist. Same guard as NonSeoSubPillarPage; both templates share these components.
   */
  const focusEvidence = (status: RowStatus | 'All') => {
    const applicable = status === 'All' || (data?.evidence.rows ?? []).some((row) => row.status === status);
    setStatusFilter(applicable ? status : 'All');
    evidenceRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const updatePageSetting = (key: string, value: PageSettingValue) => {
    setPageSettings((current) => ({ ...current, [key]: value }));
  };

  // A failed save rejects to the panel, which stays open and says so.
  const savePageSettings = async () => {
    await saveSubPillarSettings(analysis.slug, pageSettings);
    savedSettingsRef.current = pageSettings;
    setSettingsOpen(false);
  };

  // Every state sits in the same page frame, with the area's name and what it looks at, so the page
  // does not change shape while its data loads, is missing, or fails to load. Re-analyze (and
  // Settings) join it only on the page that has results to refresh; the other states carry their own
  // "Run the audit" or "Retry".
  const about = analysis.evidence.caption;
  const description = <AreaDescription about={about} />;

  if (state === 'loading') {
    return (
      <AppPage heading={analysis.title} description={description}>
        <SubPillarSkeleton />
      </AppPage>
    );
  }

  // The check ran but could not measure anything (e.g. a store with no blog articles). The score
  // it carries is a placeholder zero, so this renders the reason instead of a fabricated result.
  // Distinct from 'empty', which means no audit has been run at all.
  if (data && data.status === 'unavailable') {
    return (
      <AppPage heading={analysis.title} description={description}>
        <EmptyState
          icon={Radar}
          tone="neutral"
          title="Not measured"
          action={(
            <div className="flex flex-col items-center">
              {/* A missing permission is fixed in Shopify, through the same approval screen Connect
                  uses — then the audit has to run again to read what the permission unlocks. */}
              {data.requiredScope && <GrantShopifyAccess scope={data.requiredScope} className="" />}
              <RunAuditButton label="Run the audit again" className={data.requiredScope ? 'mt-2' : ''} />
            </div>
          )}
        >
          <p>{data.unavailableReason ?? 'This check could not be measured.'}</p>
          <p className="mt-2 text-[11px] text-surface-500">Last audit {data.lastAnalyzed}</p>
        </EmptyState>
      </AppPage>
    );
  }

  if (state === 'empty') {
    return (
      <AppPage heading={analysis.title} description={description}>
        <EmptyState
          icon={Radar}
          title="No audit yet"
          // Rankvora AI has no check registered for this sub-pillar, so an audit run provably cannot
          // populate it, and offering the button here would be a dead end. Otherwise the button runs
          // a real audit job and reloads this page's data when it finishes.
          action={implemented === false ? undefined : <RunAuditButton className="" />}
        >
          {loadMessage && <p>{loadMessage}</p>}
          {implemented === false && <p>This check is not measured yet.</p>}
        </EmptyState>
        {extraSection}
      </AppPage>
    );
  }

  if (state === 'error' || !data) {
    return (
      <AppPage heading={analysis.title} description={description}>
        <EmptyState
          icon={AlertCircle}
          tone="critical"
          title="Unable to load"
          action={<Button variant="primary" onClick={() => load()}>Retry</Button>}
        >
          {loadMessage && <p>{loadMessage}</p>}
        </EmptyState>
      </AppPage>
    );
  }

  return (
    // The area's name, its Settings and its Re-analyze action are in the page frame (AppPage). The
    // analysis running, finished or failed is shown by the banner above every page
    // (components/audit/AnalysisBanner.tsx); the results below are the previous audit's until it finishes.
    <AppPage
      heading={analysis.title}
      description={<AreaDescription about={about} lastAnalyzed={data.lastAnalyzed} demo={data.source === 'seed'} />}
      primaryAction={{
        label: auditRun.running ? `Analyzing… ${auditRun.progress}%` : isRefreshing ? 'Loading results…' : 'Re-analyze',
        onClick: reanalyze,
        loading: auditRun.running || isRefreshing,
        disabled: auditRun.running || isRefreshing,
        accessibilityLabel: `Re-analyze this store and refresh ${analysis.title}`,
      }}
      secondaryActions={settingsAvailable ? [{ label: 'Settings', onClick: () => setSettingsOpen(true), accessibilityLabel: `${analysis.title} settings` }] : undefined}
    >
      {/* The configurator is not here: it is in the Settings panel, which the header opens. A template
          set once is configuration, and on the page it pushed the results below the fold. */}

      {/* Score beside what the issues are made of, equal in height. */}
      <div className="grid grid-cols-1 gap-3 @4xl:grid-cols-12">
        <div className="min-w-0 @4xl:col-span-7">
          <ScoreCard totals={data.totals} summary={data.summary} healthChip={data.healthChip} />
        </div>
        <div className="min-w-0 @4xl:col-span-5">
          <HealthCard totals={data.totals} findings={data.findings} onSelectIssue={focusEvidence} />
        </div>
      </div>

      {extraSection}

      <FindingsList
        findings={data.findings}
        onInvestigate={(finding) => setInvestigation({ finding, rows: [] })}
        emptyTitle="No issues found"
      />

      <div ref={evidenceRef} className="scroll-mt-3">
        <EvidenceTable
          evidence={data.evidence}
          totalIssues={data.totals.issues}
          supportsBulkFix={data.supportsBulkFix === true && fixable}
          subPillar={analysis.slug}
          titleSuffixLength={data.titleSuffix?.value.length ?? 0}
          bulkFixMode={data.bulkFixMode}
          bulkFixGenerator={data.bulkFixGenerator}
          statusFilter={statusFilter}
          onStatusFilterChange={setStatusFilter}
          findings={data.findings}
          onInvestigate={(finding, rows) => setInvestigation({ finding, rows })}
          externalUpdates={drawerSaves}
        />
      </div>

      <RelatedAreas areas={data.relatedAreas} />

      <InvestigationDrawer
        finding={investigation?.finding ?? null}
        evidence={data.evidence.rows}
        selectedRows={investigation?.rows ?? []}
        subPillar={analysis.slug}
        titleSuffixLength={data.titleSuffix?.value.length ?? 0}
        onApplied={(rowId, value) => setDrawerSaves((current) => [...current, { id: rowId, value }])}
        onClose={() => setInvestigation(null)}
        onReviewAffected={(finding) => {
          setInvestigation(null);
          focusEvidence(finding.issueType);
        }}
      />

      {settingsAvailable && (
        <PageSettingsPanel
          open={settingsOpen}
          definition={settingsDefinition}
          values={pageSettings}
          onClose={() => { setSettingsOpen(false); setPageSettings(savedSettingsRef.current); }}
          onChange={updatePageSetting}
          onReset={() => setPageSettings(getDefaultSubPillarSettings(analysis.slug))}
          onSave={savePageSettings}
        >
          {configurator}
        </PageSettingsPanel>
      )}
    </AppPage>
  );
}
