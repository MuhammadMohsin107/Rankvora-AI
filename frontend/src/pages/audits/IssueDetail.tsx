import { useState } from 'react';
import { areaSource } from '../../state/sources';
import { areaHref } from '../../routes';
import { Page, Section, Notice } from '../../components/viz';
import { useParams } from 'react-router-dom';
import { useStore } from '../../state/store';
import { FixDialog, type FixItem } from '../../components/FixDialog';
import { PILLARS } from '../../state/catalog';
import { resourceHref } from '../../state/selectors';
import { Crumb } from '../../components/nav';
import { SeverityBadge, Empty, PageSub, RGrid, KeyValue, PolicyNote } from '../../components/ui';
import { useTableState, DataTable, PageInfo, FilterBar } from '../../components/table';
import { fmtDateTime } from '../../lib/format';
import type { StoreState, ResourceType } from '../../state/types';

/** A resource of the connected store by id, or null when the id is not a product, collection, page or article. */
function resourceOf(state: StoreState, id: string): { type: ResourceType; title: string; handle: string } | null {
  const p = state.products.find((x) => x.id === id); if (p) return { type: 'product', title: p.title, handle: `/products/${p.handle}` };
  const c = state.collections.find((x) => x.id === id); if (c) return { type: 'collection', title: c.title, handle: `/collections/${c.handle}` };
  const g = state.pages.find((x) => x.id === id); if (g) return { type: 'page', title: g.title, handle: `/pages/${g.handle}` };
  const a = state.articles.find((x) => x.id === id); if (a) return { type: 'article', title: a.title, handle: '' };
  return null;
}

export function IssueDetail() {
  const { issueId } = useParams();
  const { state } = useStore();
  const issue = state.issueTypes.find((r) => r.id === issueId);
  const result = state.results.find((r) => r.issueId === issueId);
  const [fix, setFix] = useState<FixItem[] | null>(null);
  const affected = (result?.affectedIds ?? []).map((id) => { const r = resourceOf(state, id); return { id, type: r?.type ?? 'store', title: r?.title ?? id, handle: r?.handle ?? '' }; });
  const t = useTableState(affected, { pageSize: 8, getId: (r) => r.id, match: (r, _f, q) => !q || r.title.toLowerCase().includes(q) });
  if (!issue || !result) return <Page heading="Issue not found"><Crumb href="/dashboard">Dashboard</Crumb><Empty heading="This issue does not exist" /></Page>;
  const def = PILLARS.find((p) => p.id === issue.pillar)!; const area = state.subAreas.find((a) => a.id === issue.subArea)!;
  const severity = result.severityOverride ?? issue.severity; const open = result.status === 'open';
  const canFix = open && result.fixAvailable && ['open', 'failed'].includes(result.findingStatus);
  // The server says which findings can be written; where it does not, the recommendation below is for the merchant to follow.
  const rankvoraCanFix = (result.liveFix?.findingIds.length ?? 0) > 0;
  const verification = result.findingStatus === 'resolved' && result.verifiedAt ? `Verified ${fmtDateTime(result.verifiedAt)}` : result.findingStatus === 'verifying' ? 'Checking now' : result.findingStatus === 'applying' ? 'Saving now' : result.findingStatus === 'failed' ? 'Last save could not be confirmed' : result.status === 'passed' ? 'Passed on the last audit' : result.status === 'unknown' ? 'Not measured' : 'Open: nothing changed yet';
  return (
    <Page heading={issue.title}>
      <Crumb href={def.href}>{def.label}</Crumb>
      <Crumb href={areaHref(area.id)}>{area.name}</Crumb>
      <PageSub>{`${def.label}${issue.alsoIn.length ? ` · also ${issue.alsoIn.map((p) => PILLARS.find((x) => x.id === p)?.label).join(', ')}` : ''} · ${area.name} · ${result.affectedCount} ${issue.unit} affected`}</PageSub>
      {canFix && <s-button slot="primary-action" variant="primary" onClick={() => setFix([{ issueId: issue.id }])}>Review and fix</s-button>}
      {open && severity === 'critical' && <Notice slot="supplemental-start" tone="critical" heading="Critical: this finding overrides the pillar status"><s-paragraph>{result.observed}</s-paragraph></Notice>}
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
            <Section source={areaSource(issue.subArea)} heading={`Affected ${issue.unit}`} subheading={`${affected.length} affected`} padding="none">
              <DataTable columns={[
                { key: 'title', title: 'Resource', listSlot: 'primary', render: (r) => <s-text>{r.title}</s-text> },
                { key: 'type', title: 'Type', listSlot: 'kicker', render: (r) => r.type },
                { key: 'current', title: 'Address', listSlot: 'secondary', render: (r) => r.handle || '—' },
                { key: 'open', title: 'Detail', listSlot: 'inline', render: (r) => r.type === 'store' ? '—' : <s-link href={resourceHref(r.type, r.id)}>Open</s-link> },
              ]} rows={t.pageRows} getId={(r) => r.id} page={t.page} pageCount={t.pageCount} onPage={t.setPage}
                filters={<FilterBar><s-search-field label="Search affected" labelAccessibilityVisibility="exclusive" placeholder="Search affected resources" value={t.query} onInput={(e) => t.setQuery(e.currentTarget.value)} /><PageInfo page={t.page} pageCount={t.pageCount} total={t.filtered.length} pageSize={t.pageSize} /></FilterBar>} />
            </Section>
          )}
          <Section heading="Recommendation"><s-paragraph>{issue.recommendation}</s-paragraph>{!rankvoraCanFix && open && <s-box paddingBlockStart="small"><PolicyNote>{result.liveFix?.note ?? 'Rankvora cannot change this in your store.'} What to change is described above; it is re-measured on every audit.</PolicyNote></s-box>}</Section>
        </s-stack>
        <s-stack direction="block" gap="base">
          <Section heading="Summary"><KeyValue items={[['Severity', <SeverityBadge severity={severity} />], ['Pillars', [def.label, ...issue.alsoIn.map((p) => PILLARS.find((x) => x.id === p)?.label)].join(', ')], ['Area', <s-link href={areaHref(area.id)}>{area.name}</s-link>], ['Affected', `${result.affectedCount} ${issue.unit}`], ['Finding status', result.findingStatus.replace('-', ' ')], ['Verification', verification]]} /></Section>
          <Section heading="How fixing works"><s-paragraph>{rankvoraCanFix ? 'Press Review and fix. Rankvora AI drafts the values only when you ask, you check and edit them, and nothing is written to your store until you press Save. Undo is offered right after saving, and later under Content Optimization › History.' : 'Rankvora cannot change this for you. Change it in your theme or Shopify admin, then re-analyze.'}</s-paragraph></Section>
        </s-stack>
      </RGrid>
      <FixDialog items={fix} onClose={() => setFix(null)} />
    </Page>
  );
}
