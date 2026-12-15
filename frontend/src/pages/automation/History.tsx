import { useParams } from 'react-router-dom';
import { Page, Section, Notice } from '../../components/viz';
import { useStore, canApply } from '../../state/store';
import { pillarLabel } from '../../fixtures/pillars';
import { Crumb } from '../../components/nav';
import { PageSub, RGrid, Empty, KeyValue, BatchBadge, Timeline, BeforeAfter, PolicyNote, Loading } from '../../components/ui';
import { useTableState, DataTable, PageInfo, SortSelect, FilterBar } from '../../components/table';
import { useToast } from '../../host/Toast';
import type { ChangeBatch } from '../../state/types';
import { fmtDateTime, fmtRelative } from '../../fixtures/util';
import { LiveHistory } from './LiveHistory';

/** A connected store reads its history from the server, page by page; the demo reads its simulated batches. */
export function History() {
  const { isLive } = useStore();
  return isLive ? <LiveHistory /> : <DemoHistory />;
}

function DemoHistory() {
  const { state } = useStore();
  const t = useTableState<ChangeBatch>(state.batches, {
    pageSize: 10, initialSort: 'updated', initialDir: 'desc', getId: (b) => b.id,
    match: (b, f, q) => (!q || b.title.toLowerCase().includes(q)) && (!f.status || f.status === 'all' || b.status === f.status) && (!f.kind || f.kind === 'all' || b.kind === f.kind) && (!f.module || f.module === 'all' || b.pillar === f.module),
    sortValue: (b, k) => k === 'updated' ? b.updatedAt : k === 'created' ? b.createdAt : k === 'title' ? b.title : k === 'changes' ? b.changes.length : null,
  });
  if (state.flags.loadingDemo) return <Page heading="History"><Loading label="Loading history" /></Page>;
  const count = (s: ChangeBatch['status']) => state.batches.filter((b) => b.status === s).length;
  return (
    <Page heading="History">
      <Crumb href="/content">Content Optimization</Crumb>
      <PageSub>{`Audit runs and change batches · ${state.batches.length} entries`}</PageSub>
      <RGrid cols="repeat(7, 1fr)" bp={900} narrowCols="repeat(3, 1fr)" gap="small">
        {(['proposed', 'awaiting-approval', 'applying', 'verifying', 'verified', 'failed', 'rolled-back'] as const).map((s) => <s-box key={s} padding="small" borderWidth="base" borderColor="base" borderRadius="base" background="base"><s-stack direction="block" gap="small-400"><BatchBadge status={s} /><s-heading>{count(s)}</s-heading></s-stack></s-box>)}
      </RGrid>
      {state.batches.length === 0 && <Empty heading="No history yet">Audits and change batches appear here once the first audit runs.</Empty>}
      <Section heading="Batches" padding="none">
        <DataTable<ChangeBatch>
          columns={[
            { key: 'title', title: 'Batch', listSlot: 'primary', render: (b) => b.title },
            { key: 'kind', title: 'Kind', listSlot: 'kicker', render: (b) => b.kind === 'scan' ? 'Audit' : 'Change' },
            { key: 'status', title: 'Status', listSlot: 'inline', render: (b) => <BatchBadge status={b.status} /> },
            { key: 'module', title: 'Pillar', listSlot: 'labeled', render: (b) => pillarLabel(b.pillar) },
            { key: 'changes', title: 'Changes', format: 'numeric', render: (b) => b.kind === 'scan' ? '—' : b.changes.length },
            { key: 'actor', title: 'Actor / policy', listSlot: 'secondary', render: (b) => `${b.actor} · ${b.policy}` },
            { key: 'undo', title: 'Undo', listSlot: 'labeled', render: (b) => b.status === 'verified' && b.undoEligible ? <s-badge tone="info">Eligible</s-badge> : '—' },
            { key: 'updated', title: 'Updated', listSlot: 'labeled', render: (b) => fmtRelative(b.updatedAt) },
          ]}
          rows={t.pageRows} getId={(b) => b.id} page={t.page} pageCount={t.pageCount} onPage={t.setPage} rowHref={(b) => b.kind === 'scan' ? `/dashboard/audits/${b.id}` : `/content/history/${b.id}`}
          filters={<s-stack direction="block" gap="small"><FilterBar>
            <s-search-field label="Search history" labelAccessibilityVisibility="exclusive" placeholder="Search batches" value={t.query} onInput={(e) => t.setQuery(e.currentTarget.value)} />
            <s-select label="Status" labelAccessibilityVisibility="exclusive" value={t.filters.status ?? 'all'} onChange={(e) => t.setFilter('status', e.currentTarget.value)}><s-option value="all">All statuses</s-option>{['proposed', 'awaiting-approval', 'approved', 'applying', 'verifying', 'verified', 'failed', 'rolled-back'].map((s) => <s-option key={s} value={s}>{s.replace('-', ' ')}</s-option>)}</s-select>
            <s-select label="Kind" labelAccessibilityVisibility="exclusive" value={t.filters.kind ?? 'all'} onChange={(e) => t.setFilter('kind', e.currentTarget.value)}><s-option value="all">Audits and changes</s-option><s-option value="scan">Audits</s-option><s-option value="change">Changes</s-option></s-select>
            <s-select label="Pillar" labelAccessibilityVisibility="exclusive" value={t.filters.module ?? 'all'} onChange={(e) => t.setFilter('module', e.currentTarget.value)}><s-option value="all">All pillars</s-option><s-option value="seo">SEO</s-option><s-option value="content">Content</s-option><s-option value="speed">Speed</s-option><s-option value="ai">AI Discovery</s-option></s-select>
            <SortSelect options={[{ value: 'updated', label: 'Updated' }, { value: 'created', label: 'Created' }, { value: 'title', label: 'Title' }, { value: 'changes', label: 'Change count' }]} value={t.sortKey} dir={t.sortDir} onChange={(v) => t.setSort(v)} onDir={t.toggleDir} />
          </FilterBar><PageInfo page={t.page} pageCount={t.pageCount} total={t.filtered.length} pageSize={t.pageSize} noun="batches" /></s-stack>}
        />
      </Section>
    </Page>
  );
}

export function BatchDetail() {
  const { id } = useParams();
  const { state, dispatch, isLive } = useStore();
  const toast = useToast();
  const b = state.batches.find((x) => x.id === id);
  if (!b) return <Page heading="Batch not found"><Crumb href="/content/history">History</Crumb><Empty heading="This batch does not exist" /></Page>;
  const approval = b.approvalId ? state.approvals.find((a) => a.id === b.approvalId) : undefined;
  const rule = b.issueId ? state.issueTypes.find((r) => r.id === b.issueId) : undefined;
  const result = b.issueId ? state.results.find((r) => r.issueId === b.issueId) : undefined;
  const apply = canApply(state, b.actionCategory);
  const busy = b.status === 'applying' || b.status === 'verifying';
  const stepIndex = ['proposed', 'awaiting-approval', 'approved', 'applying', 'verifying', 'verified'].indexOf(b.status);
  return (
    <Page heading={b.title}>
      <Crumb href="/content/history">History</Crumb>
      <PageSub>{`${pillarLabel(b.pillar)} · ${b.changes.length} change${b.changes.length === 1 ? '' : 's'} · ${b.actor} · ${b.policy}`}</PageSub>
      {!isLive && b.status === 'approved' && apply.ok && <s-button slot="primary-action" variant="primary" onClick={() => { dispatch({ type: 'APPLY', batchId: b.id }); toast('Applying…'); }}>Apply</s-button>}
      {!isLive && b.status === 'failed' && apply.ok && <s-button slot="primary-action" variant="primary" onClick={() => { dispatch({ type: 'RETRY', batchId: b.id }); toast('Retrying…'); }}>Retry</s-button>}
      {b.status === 'verified' && b.undoEligible && <s-button slot="primary-action" variant="primary" tone="critical" onClick={() => { dispatch({ type: 'UNDO', batchId: b.id }); toast('Undo complete: previous values restored'); }}>Undo change</s-button>}
      {approval && <s-button slot="secondary-actions" href={`/content/approvals/${approval.id}`}>Approval</s-button>}
      {rule && <s-button slot="secondary-actions" href={`/issue/${rule.id}`}>Finding</s-button>}
      {b.status === 'failed' && <Notice slot="supplemental-start" tone="critical" heading={isLive ? 'This change could not be saved' : 'Verification failed'}><s-paragraph>{isLive ? (b.evidence[0] ?? b.failureReason) : b.failureReason}</s-paragraph>{isLive && <s-paragraph>Nothing was changed in your store for this item. Open the issue and review a new draft to try again.</s-paragraph>}</Notice>}
      {isLive && b.status === 'verified' && !b.undoEligible && <Notice slot="supplemental-start" tone="info" heading="Undo is not available for this change"><s-paragraph>{b.failureReason ?? 'The server did not offer an undo for it.'}</s-paragraph></Notice>}
      {b.status === 'verified' && b.verificationNote && <Notice slot="supplemental-start" tone="success" heading="Verified"><s-paragraph>{b.verificationNote}{rule && result ? ` Finding “${rule.title}” is now ${result.status === 'passed' ? 'passing' : `${result.affectedCount} affected`}.` : ''}</s-paragraph></Notice>}
      {b.status === 'rolled-back' && <Notice slot="supplemental-start" tone="info" heading="Rolled back"><s-paragraph>Previous values and evidence were restored. {rule ? `The finding “${rule.title}” returned to its earlier state.` : ''}</s-paragraph></Notice>}
      {(b.status === 'approved' || b.status === 'failed') && !apply.ok && <Notice slot="supplemental-start" tone="info" heading="Cannot apply in the current mode"><s-paragraph>{apply.reason}</s-paragraph></Notice>}
      <Section heading="Progress">
        <s-stack direction="block" gap="small">
          <s-stack direction="inline" gap="small" alignItems="center">
            {['Proposed', 'Awaiting approval', 'Approved', 'Applying', 'Verifying', 'Verified'].map((s, i) => <s-badge key={s} tone={b.status === 'failed' && i === 4 ? 'critical' : b.status === 'rolled-back' ? 'neutral' : i < stepIndex ? 'success' : i === stepIndex ? (busy ? 'info' : 'success') : 'neutral'}>{s}</s-badge>)}
            {busy && <s-spinner accessibilityLabel="In progress" size="base" />}
          </s-stack>
          <s-progress value={b.status === 'verified' ? 100 : b.status === 'failed' ? 80 : b.status === 'rolled-back' ? 100 : Math.max(0, stepIndex) * 20} max={100} accessibilityLabel="Batch progress" tone={b.status === 'failed' ? 'critical' : b.status === 'verified' ? 'success' : 'auto'} />
          <s-text color="subdued">{busy ? 'Applying writes the fields; verifying re-fetches every affected URL. Points change only after verification.' : 'Each step is recorded with a timestamp and actor below.'}</s-text>
        </s-stack>
      </Section>
      <RGrid cols="2fr 1fr" bp={820}>
        <s-stack direction="block" gap="base">
          {b.kind === 'change' && <Section heading="Exact changes" padding="none">
            <s-table variant="list"><s-table-header-row><s-table-header listSlot="primary">Resource</s-table-header><s-table-header listSlot="kicker">Field</s-table-header><s-table-header listSlot="secondary">Before</s-table-header><s-table-header listSlot="secondary">After</s-table-header></s-table-header-row><s-table-body>{b.changes.map((c, i) => <s-table-row key={i}><s-table-cell>{c.resourceTitle}</s-table-cell><s-table-cell>{c.fieldLabel ?? c.field}</s-table-cell><s-table-cell>{c.before || <s-text color="subdued">(empty)</s-text>}</s-table-cell><s-table-cell>{c.after}</s-table-cell></s-table-row>)}</s-table-body></s-table>
          </Section>}
          {b.changes[0] && <Section heading="Preview"><BeforeAfter label={`${b.changes[0].resourceTitle} · ${b.changes[0].fieldLabel ?? b.changes[0].field}`} before={b.changes[0].before} after={b.changes[0].after} /></Section>}
          <Section heading="Timeline"><Timeline items={b.timeline.map((e) => ({ at: e.at, title: e.status.replace('-', ' '), note: e.note, actor: e.actor }))} /></Section>
        </s-stack>
        <s-stack direction="block" gap="base">
          <Section heading="Details"><KeyValue items={[['Status', <BatchBadge status={b.status} />], ['Created', fmtDateTime(b.createdAt)], ['Updated', fmtDateTime(b.updatedAt)], ['Actor', b.actor], ['Policy', b.policy], ['Undo', b.undoEligible && b.status === 'verified' ? 'Eligible' : b.status === 'rolled-back' ? 'Already undone' : 'Not eligible']]} /></Section>
          <Section heading="Evidence"><s-unordered-list>{b.evidence.map((e) => <s-list-item key={e}>{e}</s-list-item>)}</s-unordered-list></Section>
          <Section heading="Undo"><PolicyNote>Undo restores every “before” value, re-opens the finding with its earlier evidence and records a new score snapshot. It is available only for verified batches.</PolicyNote></Section>
        </s-stack>
      </RGrid>
    </Page>
  );
}
