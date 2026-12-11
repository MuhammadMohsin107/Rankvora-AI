import { useState } from 'react';
import { Link } from 'react-router-dom';
import { FilePen, FileText, FolderOpen, Newspaper, Package, Trash2 } from 'lucide-react';
import { deleteDraft, fetchDrafts, type DraftSummary, type DraftType } from '../../data/contentStudio.repository';
import Panel, { Pager } from '../dashboard/Panel';
import { formatDateTime } from '../dashboard/format';
import ConfirmBar from '../notifications/ConfirmBar';
import AppPage from '../polaris/AppPage';
import Badge from '../polaris/Badge';
import Banner from '../polaris/Banner';
import { SearchField } from '../polaris/fields';
import { useLoad } from '../reports/useLoad';
import { useToast } from '../Toast';
import Tabs from '../ui/Tabs';
import { DRAFT_TYPES, TYPE_HINT, TYPE_LABEL, messageOf, statusOf } from './studio';

const PAGE_SIZE = 10;
const ICONS = { blog: Newspaper, page: FileText, product: Package, collection: FolderOpen } as const;

type Filter = 'all' | DraftType;

const nameOf = (draft: DraftSummary) => draft.title.trim() || draft.targetTitle || 'Untitled';

export default function DraftList({ maxDrafts }: { maxDrafts: number | null }) {
  const toast = useToast();
  const drafts = useLoad('content-drafts', fetchDrafts);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [page, setPage] = useState(0);
  const [removing, setRemoving] = useState<DraftSummary | null>(null);
  const [busy, setBusy] = useState(false);

  const all = drafts.data ?? [];
  const needle = query.trim().toLowerCase();
  const found = all.filter((draft) =>
    (filter === 'all' || draft.type === filter)
    && (!needle || `${nameOf(draft)} ${draft.keyword}`.toLowerCase().includes(needle)));
  const pages = Math.max(1, Math.ceil(found.length / PAGE_SIZE));
  const current = Math.min(page, pages - 1);
  const rows = found.slice(current * PAGE_SIZE, (current + 1) * PAGE_SIZE);

  const remove = async () => {
    if (!removing) return;
    setBusy(true);
    try {
      await deleteDraft(removing.id);
      toast('Draft deleted');
      setRemoving(null);
      drafts.reload();
    } catch (error) {
      toast(messageOf(error), { error: true });
    } finally {
      setBusy(false);
    }
  };

  return (
    <AppPage heading="Content studio" description="Write blog posts, pages and descriptions, then publish them to your store.">
      <Panel title="Write something new" subtitle="A draft stays in Rankvora AI until you publish it.">
        <ul className="grid gap-2.5 px-4 pb-4 pt-3 @md:grid-cols-2 @4xl:grid-cols-4">
          {DRAFT_TYPES.map((type) => {
            const Icon = ICONS[type];
            return (
              <li key={type}>
                <Link
                  to={`/content-studio?new=${type}`}
                  className="flex h-full items-start gap-2.5 rounded-lg border border-surface-200 px-3 py-2.5 transition-colors hover:border-surface-300 hover:bg-surface-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
                >
                  <span className="flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-md bg-brand-50 text-brand-700" aria-hidden="true">
                    <Icon size={14} />
                  </span>
                  <span className="min-w-0">
                    <span className="block text-[12px] font-semibold text-surface-950">{TYPE_LABEL[type]}</span>
                    <span className="block text-[11px] leading-snug text-surface-500">{TYPE_HINT[type]}</span>
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      </Panel>

      <Panel title="Your drafts" subtitle={maxDrafts && drafts.data ? `${all.length} of ${maxDrafts} drafts` : undefined}>
        {drafts.error ? (
          <div className="px-4 pb-4 pt-3">
            <Banner tone="critical" heading="The drafts could not be loaded">
              {drafts.error.message}
              <s-button slot="secondary-actions" onClick={drafts.reload}>Try again</s-button>
            </Banner>
          </div>
        ) : drafts.loading && !drafts.data ? (
          <div className="space-y-2 px-4 pb-4 pt-3" role="status" aria-busy="true">
            <span className="sr-only">Loading your drafts…</span>
            {[0, 1, 2].map((line) => <div key={line} className="skeleton h-9 w-full rounded-lg" />)}
          </div>
        ) : all.length === 0 ? (
          <div className="flex flex-col items-center px-4 py-8 text-center">
            <span className="mb-2.5 flex h-9 w-9 items-center justify-center rounded-lg bg-brand-50 text-brand-700" aria-hidden="true">
              <FilePen size={18} />
            </span>
            <p className="text-[12px] text-surface-600">No drafts yet. Choose what to write above.</p>
          </div>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-2 px-4 pt-3">
              <div className="min-w-0 flex-1 basis-48">
                <SearchField label="Search drafts" placeholder="Search by title or keyword" value={query} onChange={(value) => { setQuery(value); setPage(0); }} />
              </div>
              <Tabs<Filter>
                label="Filter drafts by type"
                active={filter}
                onChange={(next) => { setFilter(next); setPage(0); }}
                tabs={[
                  { id: 'all', label: 'All', count: all.length },
                  ...DRAFT_TYPES.map((type) => ({ id: type as Filter, label: TYPE_LABEL[type], count: all.filter((draft) => draft.type === type).length })),
                ]}
              />
            </div>
            {removing && (
              <div className="px-4 pt-2">
                <ConfirmBar
                  question={removing.status === 'draft'
                    ? `Delete “${nameOf(removing)}”? This cannot be undone.`
                    : `Delete “${nameOf(removing)}” from this list? Nothing in your Shopify store is removed.`}
                  confirmLabel="Delete"
                  busy={busy}
                  onConfirm={() => void remove()}
                  onCancel={() => setRemoving(null)}
                />
              </div>
            )}
            <div className="overflow-x-auto px-4 pt-2">
              <table className="w-full min-w-[30rem] text-left text-[12px]">
                <thead>
                  <tr className="border-b border-surface-200 text-[11px] text-surface-500">
                    <th scope="col" className="py-1.5 pr-2 font-medium">Title</th>
                    <th scope="col" className="py-1.5 pr-2 font-medium">Type</th>
                    <th scope="col" className="py-1.5 pr-2 font-medium">Status</th>
                    <th scope="col" className="py-1.5 pr-2 font-medium">Last saved</th>
                    <th scope="col" className="py-1.5 font-medium"><span className="sr-only">Actions</span></th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((draft) => {
                    const status = statusOf(draft.status, draft.visible);
                    return (
                      <tr key={draft.id} className="border-b border-surface-200/60 last:border-0">
                        <td className="py-2 pr-2">
                          <Link to={`/content-studio?draft=${draft.id}`} className="font-medium text-brand-700 hover:underline">{nameOf(draft)}</Link>
                          {draft.keyword && <span className="block text-[10.5px] text-surface-500">Keyword: {draft.keyword}</span>}
                        </td>
                        <td className="py-2 pr-2 text-surface-600">{TYPE_LABEL[draft.type]}</td>
                        <td className="py-2 pr-2"><Badge tone={status.tone}>{status.label}</Badge></td>
                        <td className="whitespace-nowrap py-2 pr-2 tabular-nums text-surface-600">{formatDateTime(draft.updatedAt)}</td>
                        <td className="py-2 text-right">
                          <button
                            type="button"
                            onClick={() => setRemoving(draft)}
                            aria-label={`Delete ${nameOf(draft)}`}
                            className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-md text-surface-500 hover:bg-surface-100 hover:text-critical-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
                          >
                            <Trash2 size={13} aria-hidden="true" />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                  {rows.length === 0 && (
                    <tr><td colSpan={5} className="py-6 text-center text-surface-500">No draft matches.</td></tr>
                  )}
                </tbody>
              </table>
            </div>
            <div className="flex justify-end px-4 pb-3 pt-2">
              <Pager page={current} pages={pages} onChange={setPage} label="drafts" />
            </div>
          </>
        )}
      </Panel>
    </AppPage>
  );
}
