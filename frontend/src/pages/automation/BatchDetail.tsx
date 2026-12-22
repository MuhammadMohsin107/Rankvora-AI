import { useParams } from 'react-router-dom';
import { Page, Section, Notice } from '../../components/viz';
import { useStore } from '../../state/store';
import { pillarLabel } from '../../state/catalog';
import { Crumb } from '../../components/nav';
import { PageSub, RGrid, Empty, KeyValue, BatchBadge, Timeline, BeforeAfter, PolicyNote } from '../../components/ui';
import { fmtDateTime } from '../../lib/format';

/** One change Rankvora AI saved to the store (or tried to), as the server's history records it. */
export function BatchDetail() {
  const { id } = useParams();
  const { state, dispatch } = useStore();
  const b = state.batches.find((x) => x.id === id);
  if (!b) return <Page heading="Batch not found"><Crumb href="/content/history">History</Crumb><Empty heading="This batch does not exist" /></Page>;
  const rule = b.issueId ? state.issueTypes.find((r) => r.id === b.issueId) : undefined;
  return (
    <Page heading={b.title}>
      <Crumb href="/content/history">History</Crumb>
      <PageSub>{`${pillarLabel(b.pillar)} · ${b.changes.length} change${b.changes.length === 1 ? '' : 's'} · ${b.actor} · ${b.policy}`}</PageSub>
      {b.status === 'verified' && b.undoEligible && <s-button slot="primary-action" variant="primary" tone="critical" onClick={() => { dispatch({ type: 'UNDO', batchId: b.id }); }}>Undo change</s-button>}
      {rule && <s-button slot="secondary-actions" href={`/issue/${rule.id}`}>Finding</s-button>}
      {b.status === 'failed' && <Notice slot="supplemental-start" tone="critical" heading="This change could not be saved"><s-paragraph>{b.evidence[0] ?? b.failureReason}</s-paragraph><s-paragraph>Nothing was changed in your store for this item. Open the issue and review a new draft to try again.</s-paragraph></Notice>}
      {b.status === 'verified' && !b.undoEligible && <Notice slot="supplemental-start" tone="info" heading="Undo is not available for this change"><s-paragraph>{b.failureReason ?? 'The server did not offer an undo for it.'}</s-paragraph></Notice>}
      {b.status === 'rolled-back' && <Notice slot="supplemental-start" tone="info" heading="Undone"><s-paragraph>The previous value was put back in your store.</s-paragraph></Notice>}
      <RGrid cols="2fr 1fr" bp={820}>
        <s-stack direction="block" gap="base">
          {b.kind === 'change' && <Section heading="Exact changes" padding="none">
            <s-table variant="list"><s-table-header-row><s-table-header listSlot="primary">Resource</s-table-header><s-table-header listSlot="kicker">Field</s-table-header><s-table-header listSlot="secondary">Before</s-table-header><s-table-header listSlot="secondary">After</s-table-header></s-table-header-row><s-table-body>{b.changes.map((c, i) => <s-table-row key={i}><s-table-cell>{c.resourceTitle}</s-table-cell><s-table-cell>{c.fieldLabel ?? c.field}</s-table-cell><s-table-cell>{c.before || <s-text color="subdued">(empty)</s-text>}</s-table-cell><s-table-cell>{c.after}</s-table-cell></s-table-row>)}</s-table-body></s-table>
          </Section>}
          {b.changes[0] && <Section heading="Preview"><BeforeAfter label={`${b.changes[0].resourceTitle} · ${b.changes[0].fieldLabel ?? b.changes[0].field}`} before={b.changes[0].before} after={b.changes[0].after} /></Section>}
          <Section heading="Timeline"><Timeline items={b.timeline.map((e) => ({ at: e.at, title: e.status.replace('-', ' '), note: e.note, actor: e.actor }))} /></Section>
        </s-stack>
        <s-stack direction="block" gap="base">
          <Section heading="Details"><KeyValue items={[['Status', <BatchBadge status={b.status} />], ['Recorded', fmtDateTime(b.createdAt)], ['Actor', b.actor], ['Policy', b.policy], ['Undo', b.undoEligible && b.status === 'verified' ? 'Available' : b.status === 'rolled-back' ? 'Already undone' : 'Not available']]} /></Section>
          {b.evidence.length > 0 && <Section heading="Evidence"><s-unordered-list>{b.evidence.map((e) => <s-list-item key={e}>{e}</s-list-item>)}</s-unordered-list></Section>}
          <Section heading="Undo"><PolicyNote>Undo puts the “before” value back in your store, and only where the server says it can go through.</PolicyNote></Section>
        </s-stack>
      </RGrid>
    </Page>
  );
}
