import { useParams } from 'react-router-dom';
import { Page, Section, Notice } from '../../components/viz';
import { useStore, canApply } from '../../state/store';
import { pillarLabel } from '../../fixtures/pillars';
import { Crumb } from '../../components/nav';
import { PageSub, RGrid, Stat, Empty, KeyValue, ApprovalBadge, BatchBadge, BeforeAfter, Loading, PolicyNote } from '../../components/ui';
import { useTableState, DataTable, PageInfo, FilterBar } from '../../components/table';
import { useToast } from '../../host/Toast';
import type { ApprovalItem } from '../../state/types';
import { fmtDateTime, fmtRelative } from '../../fixtures/util';
import { LiveApprovals } from './LiveApprovals';

/** A connected store has no simulated queue: it shows only the drafts the server holds. */
export function Approvals() {
  const { isLive } = useStore();
  return isLive ? <LiveApprovals /> : <DemoApprovals />;
}

function DemoApprovals() {
  const { state, dispatch } = useStore();
  const toast = useToast();
  const t = useTableState<ApprovalItem>(state.approvals, {
    pageSize: 10, getId: (a) => a.id,
    match: (a, f) => (f.status ? (f.status === 'all' ? true : a.status === f.status) : a.status === 'waiting') && (!f.module || f.module === 'all' || a.pillar === f.module) && (!f.category || f.category === 'all' || a.actionCategory === f.category),
  });
  if (state.flags.loadingDemo) return <Page heading="Approvals"><Loading label="Loading approvals" /></Page>;
  const waiting = state.approvals.filter((a) => a.status === 'waiting');
  const sel = [...t.selected].filter((id) => state.approvals.find((a) => a.id === id)?.status === 'waiting');
  const apply = canApply(state);
  return (
    <Page heading="Approvals">
      <Crumb href="/content">Content Optimization</Crumb>
      <PageSub>{`One queue across modules · ${waiting.length} waiting · mode ${state.permissions.mode === 'hybrid' ? 'Hybrid' : state.permissions.mode === 'autopilot' ? 'Autopilot' : 'Analysis only'}`}</PageSub>
      {!apply.ok && <Notice slot="supplemental-start" tone="info" heading="Analysis only: approvals are recorded but nothing is applied"><s-paragraph>{apply.reason}</s-paragraph></Notice>}
      <RGrid cols="1fr 1fr 1fr 1fr" bp={820} narrowCols="1fr 1fr">
        <Stat label="Waiting" value={waiting.length} tone={waiting.length ? 'warning' : undefined} />
        <Stat label="Changes in queue" value={waiting.reduce((a, x) => a + x.changes.length, 0)} />
        <Stat label="Approved this week" value={state.approvals.filter((a) => (a.status === 'approved' || a.status === 'applied') && a.decidedAt && Date.now() - new Date(a.decidedAt).getTime() < 7 * 86400000).length} />
        <Stat label="Rejected this week" value={state.approvals.filter((a) => a.status === 'rejected' && a.decidedAt && Date.now() - new Date(a.decidedAt).getTime() < 7 * 86400000).length} />
      </RGrid>
      {state.approvals.length === 0 || (waiting.length === 0 && (t.filters.status ?? 'waiting') === 'waiting' && t.filtered.length === 0) ? (
        <Empty heading="Nothing is waiting for approval" action={<s-button variant="primary" href="/seo">Open SEO audit</s-button>}>Prepared changes appear here when an audit, a content run or you prepare a fix from an issue. Use the Status filter to see decided items.</Empty>
      ) : null}
      <Section heading="Queue" padding="none">
        <DataTable<ApprovalItem>
          columns={[
            { key: 'title', title: 'Change', listSlot: 'primary', render: (a) => a.title },
            { key: 'module', title: 'Pillar', listSlot: 'kicker', render: (a) => pillarLabel(a.pillar) },
            { key: 'status', title: 'Status', listSlot: 'inline', render: (a) => <ApprovalBadge status={a.status} /> },
            { key: 'changes', title: 'Changes', format: 'numeric', render: (a) => a.changes.length },
            { key: 'policy', title: 'Policy', listSlot: 'secondary', render: (a) => a.policy },
            { key: 'created', title: 'Created', listSlot: 'labeled', render: (a) => fmtRelative(a.createdAt) },
          ]}
          rows={t.pageRows} getId={(a) => a.id} page={t.page} pageCount={t.pageCount} onPage={t.setPage} rowHref={(a) => `/content/approvals/${a.id}`}
          selectable selected={t.selected} onToggle={t.toggle} onTogglePage={t.togglePage}
          emptyHeading="No approvals match" emptyBody="Change the status or module filter."
          filters={<s-stack direction="block" gap="small"><FilterBar>
            <s-select label="Status" labelAccessibilityVisibility="exclusive" value={t.filters.status ?? 'waiting'} onChange={(e) => t.setFilter('status', e.currentTarget.value)}><s-option value="waiting">Waiting</s-option><s-option value="approved">Approved</s-option><s-option value="applied">Applied</s-option><s-option value="rejected">Rejected</s-option><s-option value="all">All</s-option></s-select>
            <s-select label="Pillar" labelAccessibilityVisibility="exclusive" value={t.filters.module ?? 'all'} onChange={(e) => t.setFilter('module', e.currentTarget.value)}><s-option value="all">All pillars</s-option><s-option value="seo">SEO</s-option><s-option value="content">Content</s-option><s-option value="speed">Speed</s-option><s-option value="ai">AI Discovery</s-option></s-select>
            <s-select label="Category" labelAccessibilityVisibility="exclusive" value={t.filters.category ?? 'all'} onChange={(e) => t.setFilter('category', e.currentTarget.value)}><s-option value="all">All categories</s-option><s-option value="metadata">Metadata</s-option><s-option value="approved-content">Approved content</s-option><s-option value="image-descriptions">Image descriptions</s-option><s-option value="factual-fields">Factual fields</s-option><s-option value="structured-data">Structured data</s-option><s-option value="redirects">Redirects</s-option></s-select>
          </FilterBar>
            <s-stack direction="inline" gap="small" justifyContent="space-between" alignItems="center"><PageInfo page={t.page} pageCount={t.pageCount} total={t.filtered.length} pageSize={t.pageSize} noun="items" />{sel.length > 0 && <s-stack direction="inline" gap="small-200" alignItems="center"><s-text>{sel.length} selected</s-text><s-button variant="primary" onClick={() => { sel.forEach((id) => dispatch({ type: 'APPROVE', approvalId: id, apply: apply.ok })); toast(apply.ok ? `${sel.length} approved and applying` : `${sel.length} approved (not applied in Analysis only)`); t.clear(); }}>{apply.ok ? 'Approve and apply' : 'Approve'}</s-button><s-button onClick={() => { sel.forEach((id) => dispatch({ type: 'REJECT', approvalId: id })); toast(`${sel.length} rejected`); t.clear(); }}>Reject</s-button><s-button variant="tertiary" onClick={t.clear}>Clear</s-button></s-stack>}</s-stack></s-stack>}
        />
      </Section>
    </Page>
  );
}

export function ApprovalDetail() {
  const { id } = useParams();
  const { state, dispatch } = useStore();
  const toast = useToast();
  const a = state.approvals.find((x) => x.id === id);
  if (!a) return <Page heading="Approval not found"><Crumb href="/content/approvals">Approvals</Crumb><Empty heading="This approval does not exist" /></Page>;
  const batch = state.batches.find((b) => b.id === a.batchId);
  const apply = canApply(state, a.actionCategory);
  const issue = a.issueId ? state.issueTypes.find((r) => r.id === a.issueId) : undefined;
  return (
    <Page heading={a.title}>
      <Crumb href="/content/approvals">Approvals</Crumb>
      <PageSub>{`${pillarLabel(a.pillar)} · ${a.changes.length} exact change${a.changes.length === 1 ? '' : 's'} · created ${fmtDateTime(a.createdAt)}`}</PageSub>
      {a.status === 'waiting' && <s-button slot="primary-action" variant="primary" onClick={() => { dispatch({ type: 'APPROVE', approvalId: a.id, apply: apply.ok }); toast(apply.ok ? 'Approved. Applying now.' : 'Approved. Not applied in Analysis only mode.'); }}>{apply.ok ? 'Approve and apply' : 'Approve'}</s-button>}
      {a.status === 'waiting' && <s-button slot="secondary-actions" tone="critical" onClick={() => { dispatch({ type: 'REJECT', approvalId: a.id }); toast('Rejected'); }}>Reject</s-button>}
      {a.status === 'approved' && batch?.status === 'approved' && apply.ok && <s-button slot="primary-action" variant="primary" onClick={() => { dispatch({ type: 'APPLY', batchId: batch.id }); toast('Applying…'); }}>Apply now</s-button>}
      {batch && a.status !== 'waiting' && <s-button slot="secondary-actions" href={`/content/history/${batch.id}`}>Change batch</s-button>}
      {issue && <s-button slot="secondary-actions" href={`/issue/${issue.id}`}>Source issue</s-button>}
      {!apply.ok && a.status !== 'rejected' && a.status !== 'applied' && <Notice slot="supplemental-start" tone="info" heading="This change cannot be applied in the current mode"><s-paragraph>{apply.reason}</s-paragraph><s-button slot="primary-action" href="/automation/rules">Change mode</s-button></Notice>}
      <RGrid cols="2fr 1fr" bp={820}>
        <s-stack direction="block" gap="base">
          <Section heading="Summary"><s-paragraph>{a.summary}</s-paragraph></Section>
          <Section heading="Exact changes" subheading="Every field that will be written, with the current value" padding="none">
            <s-table variant="list">
              <s-table-header-row><s-table-header listSlot="primary">Resource</s-table-header><s-table-header listSlot="kicker">Field</s-table-header><s-table-header listSlot="secondary">Before</s-table-header><s-table-header listSlot="secondary">After</s-table-header></s-table-header-row>
              <s-table-body>{a.changes.map((c, i) => <s-table-row key={i}><s-table-cell>{c.resourceTitle}</s-table-cell><s-table-cell>{c.fieldLabel ?? c.field}</s-table-cell><s-table-cell>{c.before || <s-text color="subdued">(empty)</s-text>}</s-table-cell><s-table-cell>{c.after}</s-table-cell></s-table-row>)}</s-table-body>
            </s-table>
          </Section>
          <Section heading="Preview of the first change">{a.changes[0] && <BeforeAfter label={`${a.changes[0].resourceTitle} · ${a.changes[0].fieldLabel ?? a.changes[0].field}`} before={a.changes[0].before} after={a.changes[0].after} />}</Section>
        </s-stack>
        <s-stack direction="block" gap="base">
          <Section heading="Status"><KeyValue items={[['Approval', <ApprovalBadge status={a.status} />], ['Batch', batch ? <BatchBadge status={batch.status} /> : '—'], ['Policy', a.policy], ['Decided', a.decidedAt ? fmtDateTime(a.decidedAt) : '—'], ['Mode', state.permissions.mode]]} /></Section>
          <Section heading="Evidence"><s-unordered-list>{a.evidence.map((e) => <s-list-item key={e}>{e}</s-list-item>)}</s-unordered-list></Section>
          <Section heading="Permission"><s-text>{a.permissionNote}</s-text><s-box paddingBlockStart="small"><PolicyNote>Approving records your decision. Applying writes the fields; a separate verification re-fetches each resource before the finding and score change. Undo is available from History after verification.</PolicyNote></s-box></Section>
        </s-stack>
      </RGrid>
    </Page>
  );
}
