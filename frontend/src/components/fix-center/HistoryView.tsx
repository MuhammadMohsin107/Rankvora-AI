/**
 * ─── What Rankvora AI changed in the store ───────────────────────────
 *
 * Every fix saved, refused or undone, with its before and after, a page at a time from the server.
 * A saved fix can be undone, which writes the previous value back after a confirmation.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { History as HistoryIcon, Undo2 } from 'lucide-react';
import {
  fetchFixHistory,
  revertFix,
  type FixHistoryItem,
  type FixHistoryPage,
  type FixHistoryStatus,
} from '../../data/fixCenter.repository';
import type { PillarKey } from '../../data/dashboard/dashboard.types';
import { followAuditRun, useAuditCompletion } from '../../data/useAuditRun';
import { ApiError } from '../../lib/api';
import Panel, { Pager } from '../dashboard/Panel';
import Badge, { type BadgeTone } from '../polaris/Badge';
import Banner from '../polaris/Banner';
import { useToast } from '../Toast';
import Tabs from '../ui/Tabs';
import TextDiff from '../ui/TextDiff';
import { ConfirmDialog, secondaryButton } from './Modal';
import { areaLabel } from './model';

const STATUS: Record<FixHistoryStatus, { label: string; tone: BadgeTone; caption: string }> = {
  applied: { label: 'Saved', tone: 'success', caption: 'Changed' },
  failed: { label: 'Failed', tone: 'critical', caption: 'Not saved. The change that was tried' },
  reverted: { label: 'Undone', tone: 'neutral', caption: 'Was changed, then put back' },
};

const KIND: Record<string, string> = { product: 'Product', collection: 'Collection', page: 'Page', article: 'Article', productImage: 'Product image' };

/** What the merchant knows the item as; its number only when the analysis recorded no name. */
const nameOf = (item: FixHistoryItem) => item.resourceName ?? `${KIND[item.resourceType] ?? 'Item'} ${item.resourceId.split('/')[0]}`;

const messageOf = (error: unknown) => (error instanceof ApiError ? error.message : 'Check your connection and try again.');

export default function HistoryView() {
  const toast = useToast();
  const [status, setStatus] = useState<FixHistoryStatus | 'all'>('all');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<FixHistoryPage | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [asked, setAsked] = useState<FixHistoryItem | null>(null);
  const [busy, setBusy] = useState(false);
  const [undoError, setUndoError] = useState<string | null>(null);
  const loads = useRef(0);

  const load = useCallback(async () => {
    const mine = ++loads.current;
    setLoading(true);
    setLoadError(null);
    try {
      const next = await fetchFixHistory({ status, page });
      if (mine !== loads.current) return;
      // Undoing the last row of the last page leaves nothing there to show.
      if (next.items.length === 0 && page > 1) {
        setPage(Math.max(1, next.pagination.totalPages));
        return;
      }
      setData(next);
    } catch (error) {
      if (mine === loads.current) setLoadError(messageOf(error));
    } finally {
      if (mine === loads.current) setLoading(false);
    }
  }, [status, page]);

  useEffect(() => { void load(); }, [load]);
  useAuditCompletion(load);

  const close = () => {
    setAsked(null);
    setUndoError(null);
  };

  const undo = async () => {
    if (!asked) return;
    setBusy(true);
    setUndoError(null);
    try {
      const result = await revertFix(asked.id);
      close();
      toast(result.written ? 'The previous value is back in your store' : 'Your store already held the previous value. Marked as undone.');
      if (result.reauditJobId) followAuditRun(result.reauditJobId);
    } catch (error) {
      // The dialog stays open: why nothing was changed is the thing to read.
      setUndoError(messageOf(error));
    } finally {
      setBusy(false);
      void load();
    }
  };

  const items = data?.items ?? [];

  return (
    <div className="space-y-3">
      {loadError && (
        <div>
          <Banner tone="critical" heading="The history could not be loaded">
            {loadError}
            <s-button slot="secondary-actions" onClick={() => void load()}>Try again</s-button>
          </Banner>
        </div>
      )}

      <Panel
        title="Fix history"
        subtitle="What Rankvora AI saved to your store, and what it could not"
        actions={(
          <Tabs
            label="Filter the history by result"
            active={status}
            // The rows of the other filter are dropped at once, not shown under the new tab while it loads.
            onChange={(value) => { if (value === status) return; setStatus(value); setPage(1); setData(null); }}
            tabs={[
              { id: 'all', label: 'All' },
              { id: 'applied', label: 'Saved' },
              { id: 'failed', label: 'Failed' },
              { id: 'reverted', label: 'Undone' },
            ]}
          />
        )}
      >
        {!data && loading ? (
          <div className="space-y-3 p-4" role="status" aria-busy="true" aria-label="Loading history">
            {[0, 1, 2].map((line) => <div key={line} className="skeleton h-16 w-full rounded-lg" />)}
          </div>
        ) : items.length === 0 ? (
          !loadError && (
            <div className="flex flex-col items-center px-4 py-10 text-center">
              <span className="mb-2.5 flex h-9 w-9 items-center justify-center rounded-lg bg-brand-50 text-brand-700" aria-hidden="true">
                <HistoryIcon size={18} />
              </span>
              <p className="max-w-md text-[12px] leading-relaxed text-surface-600">
                {status === 'all'
                  ? 'Nothing has been saved to your store from Rankvora AI yet. Fixes you apply appear here, and can be undone.'
                  : 'No fixes with this result.'}
              </p>
            </div>
          )
        ) : (
          <>
            <ul aria-label="Fix history" aria-busy={loading} className="mt-3 divide-y divide-surface-200/70 border-t border-surface-200/70">
              {items.map((item) => (
                <li key={item.id} className="px-4 py-3">
                  <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
                    <div className="min-w-0">
                      <h3 className="truncate text-[12.5px] font-semibold text-surface-950">{nameOf(item)}</h3>
                      <p className="text-[11.5px] text-surface-500">
                        {item.fieldLabel} · {areaLabel({ pillar: item.pillar as PillarKey, subPillar: item.subPillar })}
                        {item.resourcePath && <> · <span className="break-all">{item.resourcePath}</span></>}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <time dateTime={item.at} className="text-[11px] text-surface-400">{new Date(item.at).toLocaleString()}</time>
                      <Badge tone={STATUS[item.status].tone}>{STATUS[item.status].label}</Badge>
                    </div>
                  </div>
                  <div className="mt-2 rounded-lg border border-surface-200 bg-surface-50 px-2.5 py-2">
                    <p className="text-[11px] font-medium text-surface-500">
                      {STATUS[item.status].caption}
                      {item.before === '' && ' · the field was empty'}
                    </p>
                    <TextDiff before={item.before} after={item.after} className="mt-1 break-words" />
                  </div>
                  {item.status === 'failed' && item.detail && <p className="mt-1.5 text-[11.5px] text-critical-700">{item.detail}</p>}
                  {item.canRevert && (
                    <button type="button" className={`${secondaryButton} mt-2 gap-1.5`} onClick={() => setAsked(item)} aria-label={`Undo the ${item.fieldLabel} of ${nameOf(item)}`}>
                      <Undo2 size={13} aria-hidden="true" />
                      Undo
                    </button>
                  )}
                  {item.revertBlockedReason && <p className="mt-1.5 text-[11.5px] text-surface-500">Cannot be undone here: {item.revertBlockedReason}</p>}
                </li>
              ))}
            </ul>
            {data && data.pagination.totalPages > 1 && (
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-surface-200/70 px-4 py-2.5">
                <p className="text-[11.5px] text-surface-500" aria-live="polite">
                  Page {data.pagination.page} of {data.pagination.totalPages} · {data.pagination.total.toLocaleString()} entries
                </p>
                <Pager page={page - 1} pages={data.pagination.totalPages} onChange={(next) => setPage(next + 1)} label="history" />
              </div>
            )}
          </>
        )}
        {data && data.pagination.total > 0 && (
          <p className="border-t border-surface-200/70 px-4 py-2.5 text-[11px] leading-relaxed text-surface-500">
            The history keeps one entry for each item, field and issue. Saving the same one again replaces its entry.
          </p>
        )}
      </Panel>

      {asked && (
        <ConfirmDialog
          title={`Undo this change to ${nameOf(asked)}?`}
          confirmLabel="Undo change"
          busy={busy}
          error={undoError}
          onCancel={close}
          onConfirm={() => void undo()}
        >
          <p>
            {asked.before === ''
              ? `The ${asked.fieldLabel} was empty before, so it will be cleared.`
              : `The ${asked.fieldLabel} will go back to what it was before:`}
          </p>
          <div className="mt-2 rounded-md bg-surface-50 px-2.5 py-2">
            <TextDiff before={asked.after} after={asked.before} className="break-words" />
          </div>
          {asked.beforeSource === 'analysis' && (
            <p className="mt-2">The earlier text is the one the analysis recorded, which may differ from what the field itself held.</p>
          )}
          <p className="mt-2">Nothing is changed if this text has been edited in Shopify since Rankvora AI saved it.</p>
        </ConfirmDialog>
      )}
    </div>
  );
}
