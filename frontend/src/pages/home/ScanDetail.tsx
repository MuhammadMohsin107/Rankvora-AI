import { useParams } from 'react-router-dom';
import { Page, Section, Notice } from '../../components/viz';
import { useStore } from '../../state/store';
import { Crumb } from '../../components/nav';
import { Empty, PageSub, RGrid } from '../../components/ui';
import { fmtDateTime } from '../../lib/format';
import { PILLARS } from '../../state/catalog';

export function ScanDetail() {
  const { scanId } = useParams();
  const { state } = useStore();
  const scan = state.scans.find((s) => s.id === scanId);
  if (!scan) return <Page heading="Scan not found"><Crumb href="/dashboard">Dashboard</Crumb><Empty heading="This scan does not exist">There is no audit with this number in your store’s history.</Empty></Page>;
  const done = scan.phases.filter((p) => p.status === 'done').length;
  const running = scan.status === 'running';
  // Phases are shown only when the server reported some; with none there is no progress to calculate.
  const hasPhases = scan.phases.length > 0;
  const overall = hasPhases ? Math.round(scan.phases.reduce((a, p) => a + p.progress, 0) / scan.phases.length) : 0;
  return (
    <Page heading={running ? 'Audit in progress' : `Audit ${scan.id}`}>
      <PageSub>{[`Started ${fmtDateTime(scan.startedAt)}`, scan.trigger, scan.urlsPlanned === null ? null : `${scan.urlsPlanned} URLs planned`].filter(Boolean).join(' · ')}</PageSub>
      <Crumb href="/dashboard">Dashboard</Crumb>
      {!running && <s-button slot="primary-action" variant="primary" href="/dashboard">View dashboard</s-button>}
      {scan.status === 'partial' && <Notice slot="supplemental-start" tone="warning" heading="Assessment incomplete"><s-paragraph>{scan.notes[0]}</s-paragraph></Notice>}
      {scan.crawlNote && <Notice slot="supplemental-start" tone="info" heading="Storefront pages"><s-paragraph>{scan.crawlNote}</s-paragraph></Notice>}
      <Section heading={running ? (hasPhases ? `Running · ${overall}%` : 'Running') : scan.status === 'complete' ? 'Complete' : 'Partial'} subheading={`${hasPhases ? `${done} of ${scan.phases.length} phases done · ` : ''}${scan.urlsCrawled === null || scan.urlsPlanned === null ? 'Pages read: not recorded' : `${scan.urlsCrawled} of ${scan.urlsPlanned} URLs crawled`} · ${scan.areasMeasured === null ? 'Sub-areas measured: not recorded' : `${scan.areasMeasured} of ${scan.areasTotal} sub-areas measured`}`}>
        {hasPhases && <s-progress value={overall} max={100} accessibilityLabel={`Scan progress ${overall}%`} tone={scan.status === 'partial' ? 'warning' : 'auto'} />}
        {hasPhases && <s-box paddingBlockStart="base">
          <s-stack direction="block" gap="base">
            {scan.phases.map((p) => (
              <s-stack key={p.id} direction="block" gap="small-300">
                <s-stack direction="inline" justifyContent="space-between" alignItems="center" gap="small">
                  <s-stack direction="inline" gap="small" alignItems="center">
                    {p.status === 'running' && <s-spinner accessibilityLabel="Running" size="base" />}
                    <s-text fontWeight="semibold">{p.name}</s-text>
                  </s-stack>
                  <s-badge tone={p.status === 'done' ? 'success' : p.status === 'running' ? 'info' : p.status === 'skipped' ? 'warning' : 'neutral'}>{p.status === 'done' ? 'Done' : p.status === 'running' ? 'Running' : p.status === 'skipped' ? 'Skipped' : 'Pending'}</s-badge>
                </s-stack>
                <s-progress value={p.progress} max={100} accessibilityLabel={`${p.name} ${p.progress}%`} />
                <s-text color="subdued">{p.detail}</s-text>
              </s-stack>
            ))}
          </s-stack>
        </s-box>}
      </Section>
      {!running && scan.scoresAfter && Object.keys(scan.scoresAfter).length > 0 && (
        <Section heading="Scores after this scan">
          <RGrid cols="repeat(5, 1fr)" bp={700} gap="small" narrowCols="repeat(3, 1fr)">
            {[{ id: 'overall' as const, label: 'Overall' }, ...PILLARS].map((m) => <s-box key={m.id} padding="small" background="subdued" borderRadius="base"><s-stack direction="block" gap="small-400"><s-text color="subdued">{m.label}</s-text><s-text fontWeight="semibold">{scan.scoresAfter?.[m.id] ?? 'Not measured'}</s-text></s-stack></s-box>)}
          </RGrid>
        </Section>
      )}
      {scan.notes.length > 0 && <Section heading="Notes"><s-unordered-list>{scan.notes.map((n, i) => <s-list-item key={i}>{n}</s-list-item>)}</s-unordered-list></Section>}
      {running && <Section heading="What happens next"><s-paragraph>When the audit finishes, findings and scores update across the Dashboard, Audits, Catalog and History. Areas that are not reached stay Not measured and are excluded from scores.</s-paragraph></Section>}
    </Page>
  );
}
