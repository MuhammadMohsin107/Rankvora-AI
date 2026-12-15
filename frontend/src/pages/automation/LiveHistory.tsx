import { useCallback, useEffect, useState } from 'react';
import { Page, Section, Notice } from '../../components/viz';
import { Crumb } from '../../components/nav';
import { PageSub, Empty, ErrorState } from '../../components/ui';
import { DataTable, PageInfo, FilterBar } from '../../components/table';
import { useStore } from '../../state/store';
import { describeFailure } from '../../state/backendSync';
import { fetchFixHistory, HISTORY_PAGE_SIZE, revertFix, type FixHistoryItem, type FixHistoryPage, type FixHistoryStatus } from '../../data/fixCenter.repository';
import { reauditNote, undoMessage } from '../../components/liveFixText';
import { fmtRelative } from '../../fixtures/util';

type Filter = FixHistoryStatus | 'all';
type Load = { state: 'loading' } | { state: 'error'; message: string } | { state: 'ready'; data: FixHistoryPage };

const STATUS_LABEL: Record<FixHistoryStatus, [string, 'success' | 'critical' | 'neutral']> = { applied: ['Saved to your store', 'success'], failed: ['Could not be saved', 'critical'], reverted: ['Undone', 'neutral'] };

/**
 * History for a connected store: every change Rankvora AI saved to the store, was refused, or undid, read from the
 * server page by page. Undo is offered only where the server says it can go through, and where it cannot the server's
 * reason is shown instead.
 */
export function LiveHistory() {
  const { refreshLive } = useStore();
  const [status, setStatus] = useState<Filter>('all');
  const [page, setPage] = useState(1);
  const [load, setLoad] = useState<Load>({ state: 'loading' });
  const [reload, setReload] = useState(0);
  const [working, setWorking] = useState<number | null>(null);
  const [outcome, setOutcome] = useState<{ tone: 'success' | 'critical'; text: string } | null>(null);

  useEffect(() => {
    let alive = true;
    setLoad((prev) => (prev.state === 'ready' ? prev : { state: 'loading' }));
    fetchFixHistory({ status, page })
      .then((data) => {
        if (!alive) return;
        // Past the last page (after the last row of a page was undone out of a filter): go back to the last one that exists.
        if (data.items.length === 0 && page > 1 && data.pagination.totalPages >= 1) { setPage(Math.max(1, Math.min(page - 1, data.pagination.totalPages))); return; }
        setLoad({ state: 'ready', data });
      })
      .catch((error) => { if (alive) setLoad({ state: 'error', message: describeFailure(error) }); });
    return () => { alive = false; };
  }, [status, page, reload]);

  const undo = useCallback(async (item: FixHistoryItem) => {
    setWorking(item.id); setOutcome(null);
    try {
      const r = await revertFix(item.id);
      setOutcome({ tone: 'success', text: [undoMessage(r), reauditNote(r.reaudit)].filter(Boolean).join(' ') });
      refreshLive();
    } catch (error) {
      setOutcome({ tone: 'critical', text: `Not undone: ${describeFailure(error)}` });
    } finally {
      setWorking(null);
      setReload((n) => n + 1);
    }
  }, [refreshLive]);

  const data = load.state === 'ready' ? load.data : null;
  return (
    <Page heading="History">
      <Crumb href="/content">Content Optimization</Crumb>
      <PageSub>{data ? `Changes Rankvora AI saved to your store, was refused, or undid · ${data.pagination.total} in total` : 'Changes Rankvora AI saved to your store, was refused, or undid'}</PageSub>
      {outcome && <Notice tone={outcome.tone} heading={outcome.text} />}
      {load.state === 'error' && <ErrorState heading="History could not be loaded" onRetry={() => setReload((n) => n + 1)}>{load.message}</ErrorState>}
      {data && data.pagination.total === 0 && status === 'all' && <Empty heading="Nothing has been saved to your store yet" action={<s-button variant="primary" href="/seo">Open SEO</s-button>}>When you review and save a fix, it is recorded here with the value it replaced, so you can undo it.</Empty>}
      {(load.state !== 'ready' || data!.pagination.total > 0 || status !== 'all') && load.state !== 'error' && (
        <Section heading="Saved changes" padding="none">
          <DataTable<FixHistoryItem>
            selectable={false}
            loading={load.state === 'loading'}
            columns={[
              { key: 'change', title: 'Change', listSlot: 'primary', render: (i) => `${i.findingTitle}: ${i.resourceName || `${i.resourceType} ${i.resourceId}`}` },
              { key: 'field', title: 'Field', listSlot: 'kicker', render: (i) => i.fieldLabel },
              { key: 'status', title: 'Status', listSlot: 'inline', render: (i) => <s-badge tone={STATUS_LABEL[i.status][1]}>{STATUS_LABEL[i.status][0]}</s-badge> },
              { key: 'before', title: 'Before', listSlot: 'secondary', render: (i) => i.before || <s-text color="subdued">(empty)</s-text> },
              { key: 'after', title: 'After', listSlot: 'secondary', render: (i) => i.after || <s-text color="subdued">(empty)</s-text> },
              { key: 'detail', title: 'Note', listSlot: 'labeled', render: (i) => (i.status === 'applied' ? (i.beforeSource === 'store' ? 'Previous value read from your store just before saving' : 'Previous value is the one from the analysis') : i.detail || '') },
              { key: 'undo', title: 'Undo', listSlot: 'labeled', render: (i) => (
                i.status !== 'applied' ? '—'
                  : i.canRevert ? <s-button disabled={working !== null} loading={working === i.id} onClick={() => void undo(i)} accessibilityLabel={`Undo ${i.findingTitle}`}>Undo</s-button>
                    : <s-text color="subdued">{i.revertBlockedReason ?? 'Undo is not available.'}</s-text>
              ) },
              { key: 'at', title: 'When', listSlot: 'labeled', render: (i) => fmtRelative(i.at) },
            ]}
            rows={data?.items ?? []} getId={(i) => String(i.id)}
            page={page - 1} pageCount={Math.max(1, data?.pagination.totalPages ?? 1)} onPage={(p) => setPage(p + 1)}
            emptyHeading="No changes match" emptyBody="Choose a different status."
            filters={<s-stack direction="block" gap="small"><FilterBar>
              <s-select label="Status" labelAccessibilityVisibility="exclusive" value={status} onChange={(e) => { setStatus(e.currentTarget.value as Filter); setPage(1); }}><s-option value="all">All changes</s-option><s-option value="applied">Saved to your store</s-option><s-option value="failed">Could not be saved</s-option><s-option value="reverted">Undone</s-option></s-select>
            </FilterBar>{data && <PageInfo page={page - 1} pageCount={Math.max(1, data.pagination.totalPages)} total={data.pagination.total} pageSize={HISTORY_PAGE_SIZE} noun="changes" />}</s-stack>}
          />
        </Section>
      )}
    </Page>
  );
}
