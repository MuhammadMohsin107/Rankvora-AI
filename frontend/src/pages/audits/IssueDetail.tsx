import { useState } from 'react';
import { areaSource } from '../../state/sources';
import { areaHref } from '../../routes';
import { Page, Section, Notice } from '../../components/viz';
import { useParams } from 'react-router-dom';
import { useStore } from '../../state/store';
import { settingForIssue } from '../../state/rules';
import { FixDialog, type FixItem } from '../../components/FixDialog';
import { settingsHref } from '../sections/shared';
import { buildChangeLines, resourceOf } from '../../state/generators';
import { PILLARS } from '../../fixtures/pillars';
import { resourceHref } from '../../state/selectors';
import { Crumb } from '../../components/nav';
import { SeverityBadge, BeforeAfter, Empty, PageSub, RGrid, KeyValue, PolicyNote } from '../../components/ui';
import { useTableState, DataTable, PageInfo, FilterBar } from '../../components/table';
import { fmtDateTime, thumb } from '../../fixtures/util';

export function IssueDetail() {
  const { issueId } = useParams();
  const { state, isLive } = useStore();
  const issue = state.issueTypes.find((r) => r.id === issueId);
  const result = state.results.find((r) => r.issueId === issueId);
  const [limitToSelection, setLimitToSelection] = useState(false); const [fix, setFix] = useState<FixItem[] | null>(null);
  const affected = (result?.affectedIds ?? []).map((id) => { const r = resourceOf(state, id); return { id, type: r?.type ?? 'store', title: r?.title ?? id, handle: r?.handle ?? '' }; });
  const t = useTableState(affected, { pageSize: 8, getId: (r) => r.id, match: (r, _f, q) => !q || r.title.toLowerCase().includes(q) });
  if (!issue || !result) return <Page heading="Issue not found"><Crumb href="/dashboard">Dashboard</Crumb><Empty heading="This issue does not exist" /></Page>;
  const def = PILLARS.find((p) => p.id === issue.pillar)!; const area = state.subAreas.find((a) => a.id === issue.subArea)!;
  const severity = result.severityOverride ?? issue.severity; const open = result.status === 'open';
  const batch = state.batches.find((b) => b.issueId === issue.id && ['awaiting-approval', 'approved', 'applying', 'verifying', 'failed'].includes(b.status)) ?? state.batches.find((b) => b.issueId === issue.id && b.status === 'verified');
  const approval = batch?.approvalId ? state.approvals.find((a) => a.id === batch.approvalId) : undefined;
  const setting = open ? settingForIssue(issue.id) : null;
  const preview = open && issue.supportedAction !== 'none' && !setting ? buildChangeLines(state, issue, result, limitToSelection && t.selected.size ? [...t.selected] : undefined) : null;
  const canFix = open && !setting && result.fixAvailable && ['open', 'failed'].includes(result.findingStatus) && !(batch && ['awaiting-approval', 'approved', 'applying', 'verifying'].includes(batch.status));
  const count = preview?.lines.length ?? 0;
  // A connected store is told by the server which findings can be written; the demo's issue catalogue says it for itself.
  const rankvoraCanFix = isLive ? (result.liveFix?.findingIds.length ?? 0) > 0 : issue.supportedAction !== 'none';
  const verification = result.findingStatus === 'resolved' && result.verifiedAt ? `Verified ${fmtDateTime(result.verifiedAt)}` : result.findingStatus === 'verifying' ? 'Checking now' : result.findingStatus === 'applying' ? 'Saving now' : result.findingStatus === 'failed' ? 'Last save could not be confirmed' : result.findingStatus === 'awaiting-approval' ? 'Waiting in Approvals' : result.status === 'passed' ? 'Passed on the last audit' : result.status === 'unknown' ? 'Not measured' : 'Open: nothing changed yet';
  return (
    <Page heading={issue.title}>
      <Crumb href={def.href}>{def.label}</Crumb>
      <Crumb href={areaHref(area.id)}>{area.name}</Crumb>
      <PageSub>{`${def.label}${issue.alsoIn.length ? ` · also ${issue.alsoIn.map((p) => PILLARS.find((x) => x.id === p)?.label).join(', ')}` : ''} · ${area.name} · ${result.affectedCount} ${issue.unit} affected`}</PageSub>
      {canFix && (isLive || count > 0) && <s-button slot="primary-action" variant="primary" onClick={() => setFix([{ issueId: issue.id, resourceIds: isLive ? undefined : limitToSelection && t.selected.size ? [...t.selected] : undefined }])}>{isLive ? 'Review and fix' : `Fix ${count} ${issue.unit}`}</s-button>}
      {setting && <s-button slot="primary-action" variant="primary" href={settingsHref(setting.areaId)}>Turn on in settings</s-button>}
      {approval && approval.status === 'waiting' && <s-button slot="primary-action" variant="primary" href={`/content/approvals/${approval.id}`}>Review approval</s-button>}
      {batch && ['applying', 'verifying', 'failed', 'approved'].includes(batch.status) && <s-button slot="primary-action" variant="primary" href={`/content/history/${batch.id}`}>{batch.status === 'failed' ? 'See failed batch' : 'Track change'}</s-button>}
      {batch?.status === 'verified' && <s-button slot="secondary-actions" href={`/content/history/${batch.id}`}>Verified batch</s-button>}
      {open && severity === 'critical' && <Notice slot="supplemental-start" tone="critical" heading="Critical: this finding overrides the pillar status"><s-paragraph>{result.observed}</s-paragraph></Notice>}
      {result.findingStatus === 'failed' && <Notice slot="supplemental-start" tone="critical" heading="Verification failed"><s-paragraph>{batch?.failureReason}</s-paragraph>{batch && <s-button slot="primary-action" href={`/content/history/${batch.id}`}>Retry from History</s-button>}</Notice>}
      {setting && <Notice slot="supplemental-start" tone="info" heading={`Fixed by the “${setting.feature.title}” setting`}><s-paragraph>{setting.feature.description} Switch it on in {state.subAreas.find((a) => a.id === setting.areaId)?.name} settings and press Save; this check passes for as long as it stays on.</s-paragraph></Notice>}
      <RGrid cols="2fr 1fr" bp={860}>
        <s-stack direction="block" gap="base">
          <Section heading="What was found">
            <RGrid cols="1fr 1fr" bp={560}>
              <s-box padding="base" background="subdued" borderRadius="base"><s-stack direction="block" gap="small-300"><s-stack direction="inline" gap="small" alignItems="center"><s-text type="strong">Observed</s-text><s-badge tone={open ? 'critical' : result.status === 'passed' ? 'success' : 'neutral'}>{open ? 'Open' : result.status === 'passed' ? 'Passed' : 'Not measured'}</s-badge></s-stack><s-text>{result.observed}</s-text></s-stack></s-box>
              <s-box padding="base" background="subdued" borderRadius="base"><s-stack direction="block" gap="small-300"><s-text type="strong">Why it matters</s-text><s-text>{issue.why}</s-text></s-stack></s-box>
            </RGrid>
          </Section>
          <Section source={areaSource(issue.subArea)} heading="Evidence" subheading={result.lastAssessedAt ? `Collected ${fmtDateTime(result.lastAssessedAt)}` : 'Not assessed yet'}>{result.evidence.length ? <s-unordered-list>{result.evidence.map((e, i) => <s-list-item key={i}>{e}</s-list-item>)}</s-unordered-list> : <s-text color="subdued">No evidence collected. Run an audit to assess this check.</s-text>}</Section>
          {affected.length > 0 && (
            <Section source={areaSource(issue.subArea)} heading={`Affected ${issue.unit}`} subheading={`${affected.length} affected${preview ? ' · tick rows to fix only some of them' : ''}`} padding="none">
              <DataTable columns={[
                { key: 'title', title: 'Resource', listSlot: 'primary', render: (r) => <s-stack direction="inline" gap="small" alignItems="center">{r.type === 'product' && (() => { const p = state.products.find((x) => x.id === r.id); return p ? <s-thumbnail src={thumb(p.color, p.title, 'box')} alt="" size="small" /> : null; })()}<s-text>{r.title}</s-text></s-stack> },
                { key: 'type', title: 'Type', listSlot: 'kicker', render: (r) => r.type },
                { key: 'current', title: 'Current value', listSlot: 'secondary', render: (r) => { const line = preview?.lines.find((l) => l.resourceId === r.id); return line ? (line.before || <s-text color="subdued">(empty)</s-text>) : r.handle || '—'; } },
                { key: 'open', title: 'Detail', listSlot: 'inline', render: (r) => r.type === 'store' ? '—' : <s-link href={resourceHref(r.type, r.id)}>Open</s-link> },
              ]} rows={t.pageRows} getId={(r) => r.id} page={t.page} pageCount={t.pageCount} onPage={t.setPage} selectable={!!preview} selected={t.selected} onToggle={t.toggle} onTogglePage={t.togglePage}
                filters={<FilterBar><s-search-field label="Search affected" labelAccessibilityVisibility="exclusive" placeholder="Search affected resources" value={t.query} onInput={(e) => t.setQuery(e.currentTarget.value)} />{preview && <s-checkbox label={`Fix only the selected rows (${t.selected.size})`} checked={limitToSelection} onChange={(e) => setLimitToSelection(e.currentTarget.checked)} />}<PageInfo page={t.page} pageCount={t.pageCount} total={t.filtered.length} pageSize={t.pageSize} /></FilterBar>} />
            </Section>
          )}
          <Section heading="Recommendation"><s-paragraph>{issue.recommendation}</s-paragraph>{!rankvoraCanFix && open && <s-box paddingBlockStart="small"><PolicyNote>{result.liveFix?.note ?? 'Rankvora cannot change this in your store.'} What to change is described above; it is re-measured on every audit.</PolicyNote></s-box>}</Section>
          {preview && preview.lines.length > 0 && (
            <Section heading="What the fix will change" subheading={preview.title}>
              <s-stack direction="block" gap="base">
                <s-paragraph>{preview.summary} Nothing is written until you press Fix, check the values and confirm with Save.</s-paragraph>
                {preview.lines.slice(0, 3).map((l) => <BeforeAfter key={l.resourceId + l.field} label={`${l.resourceTitle} · ${l.fieldLabel ?? l.field}`} before={l.before} after={l.after} />)}
                {preview.lines.length > 3 && <s-text color="subdued">…and {preview.lines.length - 3} more, written the same way.</s-text>}
              </s-stack>
            </Section>
          )}
        </s-stack>
        <s-stack direction="block" gap="base">
          <Section heading="Summary"><KeyValue items={[['Severity', <SeverityBadge severity={severity} />], ['Pillars', [def.label, ...issue.alsoIn.map((p) => PILLARS.find((x) => x.id === p)?.label)].join(', ')], ['Area', <s-link href={areaHref(area.id)}>{area.name}</s-link>], ['Affected', `${result.affectedCount} ${issue.unit}`], ['Finding status', result.findingStatus.replace('-', ' ')], ['Verification', verification]]} /></Section>
          <Section heading="How fixing works"><s-paragraph>{setting ? 'This check is controlled by a setting. Switch the setting on and it passes; switch it off and it opens again.' : rankvoraCanFix ? (isLive ? 'Press Review and fix. Rankvora AI drafts the values only when you ask, you check and edit them, and nothing is written to your store until you press Save. Undo is offered right after saving, and later under Content Optimization › History.' : 'Press Fix, check the new values in the dialog and confirm with Save. The values are written to your store straight away. Undo appears right after saving, and later under Content Optimization › History.') : 'Rankvora cannot change this for you. Change it in your theme or Shopify admin, then re-analyze.'}</s-paragraph></Section>
        </s-stack>
      </RGrid>
      <FixDialog items={fix} onClose={() => setFix(null)} />
    </Page>
  );
}
