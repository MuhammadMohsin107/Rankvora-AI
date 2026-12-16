import { useEffect, useMemo, useState } from 'react';
import { Page, Section, Notice } from '../../components/viz';
import { Crumb } from '../../components/nav';
import { PageSub, Empty, Loading, ErrorState } from '../../components/ui';
import { FixDialog, type FixItem } from '../../components/FixDialog';
import { useStore } from '../../state/store';
import { describeFailure } from '../../state/backendSync';
import { fetchAiFixProposals } from '../../data/findings.repository';
import { pillarLabel } from '../../fixtures/pillars';

interface Waiting { issueId: string; title: string; pillar: Parameters<typeof pillarLabel>[0]; drafts: number; failed: number }
type Load = { state: 'loading' } | { state: 'error'; message: string } | { state: 'ready'; waiting: Waiting[] };

/**
 * Approvals for a connected store. Rankvora AI keeps no separate approval queue: a drafted value is approved by pressing
 * Save in the review, which is also what writes it. What can genuinely be waiting is a draft the server holds for a
 * decision, and that is all this page lists, read from the server.
 */
export function LiveApprovals() {
  const { state, syncStatus } = useStore();
  const [load, setLoad] = useState<Load>({ state: 'loading' });
  const [reload, setReload] = useState(0);
  const [fix, setFix] = useState<FixItem[] | null>(null);

  const fixable = useMemo(
    () => state.results.flatMap((r) => {
      const issue = state.issueTypes.find((i) => i.id === r.issueId);
      return issue && r.status === 'open' && r.liveFix && r.liveFix.findingIds.length > 0 ? [{ issue, findingIds: r.liveFix.findingIds }] : [];
    }),
    [state.results, state.issueTypes],
  );
  const key = fixable.map((f) => `${f.issue.id}:${f.findingIds.join(',')}`).join('|');

  useEffect(() => {
    if (syncStatus === 'loading') return;
    let alive = true;
    setLoad({ state: 'loading' });
    Promise.all(fixable.map(async (f) => {
      const lists = await Promise.all(f.findingIds.map((id) => fetchAiFixProposals(String(id))));
      const all = lists.flat();
      return { issueId: f.issue.id, title: f.issue.title, pillar: f.issue.pillar, drafts: all.filter((p) => p.status === 'proposed' || p.status === 'approved').length, failed: all.filter((p) => p.status === 'failed').length };
    }))
      .then((rows) => { if (alive) setLoad({ state: 'ready', waiting: rows.filter((r) => r.drafts + r.failed > 0) }); })
      .catch((error) => { if (alive) setLoad({ state: 'error', message: describeFailure(error) }); });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `key` stands for the fixable issues
  }, [key, syncStatus, reload]);

  const waiting = load.state === 'ready' ? load.waiting : [];
  return (
    <Page heading="Approvals">
      <Crumb href="/content">Content Optimization</Crumb>
      <PageSub>Drafted changes that have not been saved to your store yet</PageSub>
      <Notice tone="info" heading="Saving a change is the approval">
        <s-paragraph>Rankvora AI never changes your store on its own. It drafts a value only when you ask, you check or edit it, and pressing Save in that review is what approves it and writes it to Shopify. There is no separate queue to clear. Drafts you wrote but did not save wait here until you do.</s-paragraph>
        <s-button slot="secondary-actions" href="/seo">Find something to fix</s-button>
        <s-button slot="secondary-actions" href="/content/history">History</s-button>
      </Notice>
      {load.state === 'loading' && <Loading label="Checking for drafts" variant="table" />}
      {load.state === 'error' && <ErrorState heading="Drafts could not be read" onRetry={() => setReload((n) => n + 1)}>{load.message}</ErrorState>}
      {load.state === 'ready' && waiting.length === 0 && <Empty heading="No drafts are waiting for a decision">{fixable.length === 0 ? 'None of the issues found in the latest audit can be written to your store by Rankvora AI right now.' : 'Open an issue that can be fixed, press Review and fix, and the drafts you do not save stay here.'}</Empty>}
      {load.state === 'ready' && waiting.length > 0 && (
        <Section heading="Waiting for your decision" padding="none">
          <s-table variant="list">
            <s-table-header-row><s-table-header listSlot="primary">Issue</s-table-header><s-table-header listSlot="kicker">Pillar</s-table-header><s-table-header listSlot="inline">Drafts</s-table-header><s-table-header listSlot="secondary">Status</s-table-header><s-table-header listSlot="labeled">Review</s-table-header></s-table-header-row>
            <s-table-body>
              {waiting.map((w) => (
                <s-table-row key={w.issueId}>
                  <s-table-cell>{w.title}</s-table-cell>
                  <s-table-cell>{pillarLabel(w.pillar)}</s-table-cell>
                  <s-table-cell>{w.drafts}</s-table-cell>
                  <s-table-cell>{w.failed ? `${w.failed} could not be saved on the last try` : 'Not saved'}</s-table-cell>
                  <s-table-cell><s-button onClick={() => setFix([{ issueId: w.issueId }])}>Review and save</s-button></s-table-cell>
                </s-table-row>
              ))}
            </s-table-body>
          </s-table>
        </Section>
      )}
      <FixDialog items={fix} onClose={() => { setFix(null); setReload((n) => n + 1); }} />
    </Page>
  );
}
