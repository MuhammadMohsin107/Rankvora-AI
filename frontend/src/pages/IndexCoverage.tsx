import { Fragment, useCallback, useEffect, useRef, useState } from 'react';
import { CircleCheck, CircleDashed, CircleHelp, CircleX, ExternalLink, FileSearch, Unplug } from 'lucide-react';
import AppPage, { type PageAction } from '../components/polaris/AppPage';
import Badge from '../components/polaris/Badge';
import Banner from '../components/polaris/Banner';
import Button from '../components/polaris/Button';
import Panel, { Pager } from '../components/dashboard/Panel';
import StatTile from '../components/dashboard/StatTile';
import EmptyState from '../components/layout/EmptyState';
import { cardClass } from '../components/dashboard/scoreTone';
import { formatDateTime, plural } from '../components/dashboard/format';
import { Loading, LoadFailed, messageOf } from '../components/publishing/shared';
import { useLoad } from '../components/reports/useLoad';
import { useToast } from '../components/Toast';
import Tabs from '../components/ui/Tabs';
import { saveFile } from '../data/dashboard/report';
import {
  downloadIndexCoverage,
  fetchIndexCoverage,
  recheckPages,
  runIndexBatch,
  startIndexCheck,
  type BatchOutcome,
  type CoverageCheck,
  type CoverageFilter,
  type CoveragePage,
  type CoverageQuery,
  type CoverageView,
  type PageStatus,
  type RunKind,
} from '../data/indexCoverage.repository';

/**
 * /index-coverage — whether Google has each page in the store's sitemap.
 *
 * Google answers for one page at a time and allows about 2,000 a day, so the server checks a small
 * group per request and this screen keeps asking until none are left. Closing the screen pauses the
 * check; what was answered is saved, and Continue carries on from there.
 */

const STATUS: Record<PageStatus, { label: string; tone: 'success' | 'attention' | 'neutral' | 'info' }> = {
  indexed: { label: 'Indexed', tone: 'success' },
  'not-indexed': { label: 'Not indexed', tone: 'attention' },
  unanswered: { label: 'No answer', tone: 'info' },
  pending: { label: 'Not checked', tone: 'neutral' },
};

const RUN_NAMES: Record<RunKind, string> = {
  all: 'All pages',
  'not-indexed': 'Not-indexed pages',
  unanswered: 'Unanswered pages',
  selected: 'Selected pages',
};

const STOPPED: Record<NonNullable<BatchOutcome['stopped']>, string> = {
  'daily-limit': 'Google allows about 2,000 URL inspections a day for a property, and that many have been used. What was checked is saved. Select Continue tomorrow.',
  'google-limit': 'Google says its URL Inspection limit for this property is reached (other tools that inspect it share the same limit). What was checked is saved. Try again later.',
  'no-answers': 'Google did not answer for any page in the last group. What was checked is saved. Try again in a few minutes.',
};

const path = (url: string) => {
  try {
    const parsed = new URL(url);
    return parsed.pathname + parsed.search;
  } catch {
    return url;
  }
};

const date = (iso: string | null) => (iso ? formatDateTime(iso) : '—');

export default function IndexCoverage() {
  const toast = useToast();
  const [query, setQuery] = useState<CoverageQuery>({ filter: 'all', reason: '', search: '', page: 1 });
  const [searchText, setSearchText] = useState('');
  const { data, error, loading, reload } = useLoad(JSON.stringify(query), () => fetchIndexCoverage(query));
  // The last answer stays on screen while the next one is read, so filtering does not blank the page.
  const [shown, setShown] = useState<CoverageView | null>(null);
  useEffect(() => { if (data) setShown(data); }, [data]);
  const view = data ?? shown;

  const [running, setRunning] = useState(false);
  const [starting, setStarting] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [notice, setNotice] = useState<{ tone: 'warning' | 'critical'; text: string } | null>(null);
  const stop = useRef(false);
  useEffect(() => {
    stop.current = false;
    return () => { stop.current = true; };
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => setQuery((current) => (current.search === searchText.trim() ? current : { ...current, search: searchText.trim(), page: 1 })), 350);
    return () => window.clearTimeout(timer);
  }, [searchText]);

  const wait = async (milliseconds: number) => {
    for (let waited = 0; waited < milliseconds && !stop.current; waited += 500) {
      await new Promise((resolve) => window.setTimeout(resolve, 500));
    }
  };

  const check = useCallback(async () => {
    stop.current = false;
    setRunning(true);
    setNotice(null);
    try {
      for (let calls = 1; !stop.current; calls += 1) {
        const outcome = await runIndexBatch();
        setProgress({ done: outcome.done, total: outcome.total });
        if (outcome.finished) {
          toast('Every queued page has been checked');
          break;
        }
        if (outcome.stopped) {
          setNotice({ tone: 'warning', text: STOPPED[outcome.stopped] });
          break;
        }
        if (outcome.retryAfterMs) await wait(Math.min(outcome.retryAfterMs, 60_000));
        else if (outcome.checked === 0) break;
        // The results are re-read now and then rather than after every group.
        if (calls % 5 === 0) reload();
      }
    } catch (failure) {
      setNotice({ tone: 'critical', text: messageOf(failure) });
    } finally {
      setRunning(false);
      setProgress(null);
      reload();
    }
  }, [reload, toast]);

  const start = async () => {
    setStarting(true);
    setNotice(null);
    try {
      await startIndexCheck();
      setStarting(false);
      reload();
      await check();
    } catch (failure) {
      setStarting(false);
      setNotice({ tone: 'critical', text: messageOf(failure) });
    }
  };

  const again = async (scope: Exclude<RunKind, 'all'>, urls?: string[]) => {
    setNotice(null);
    try {
      await recheckPages(scope, urls);
      await check();
    } catch (failure) {
      setNotice({ tone: 'critical', text: messageOf(failure) });
    }
  };

  const exportCsv = async () => {
    setExporting(true);
    try {
      const file = await downloadIndexCoverage(query);
      saveFile(file.blob, file.filename);
    } catch (failure) {
      toast(messageOf(failure), { error: true });
    } finally {
      setExporting(false);
    }
  };

  const connected = view?.connection.connected && view.connection.siteUrl;
  const results = view?.check ?? null;
  const unfinished = results?.run && !results.propertyChanged ? results.run : null;

  let primaryAction: PageAction | undefined;
  if (running) primaryAction = { label: 'Pause', onClick: () => { stop.current = true; } };
  else if (connected && unfinished) primaryAction = { label: `Continue (${unfinished.remaining.toLocaleString()} left)`, onClick: () => void check() };
  else if (connected && view) primaryAction = { label: results ? 'Check all pages again' : 'Check all pages', onClick: () => void start(), loading: starting };

  const secondaryActions: PageAction[] = [];
  if (results) {
    if (unfinished && !running) secondaryActions.push({ label: 'Start over', onClick: () => void start(), loading: starting });
    secondaryActions.push({ label: 'Export CSV', onClick: () => void exportCsv(), loading: exporting });
  }

  return (
    <AppPage heading="Index coverage" description="Whether Google has each page in your store’s sitemap." back={{ label: 'AI Discovery', to: '/ai-discovery' }} primaryAction={primaryAction} secondaryActions={secondaryActions}>
      <div className="space-y-3">
        {!view && loading && <Loading label="Reading what has been checked…" />}
        {!view && error && <LoadFailed heading="Index coverage could not be read" error={error} onRetry={reload} />}
        {view && error && <div><Banner tone="critical" heading="The list could not be refreshed">{error.message}</Banner></div>}

        {notice && <div><Banner key={notice.text} tone={notice.tone} onDismiss={() => setNotice(null)}>{notice.text}</Banner></div>}

        {view && !connected && (
          <EmptyState
            icon={Unplug}
            title={view.connection.connected ? 'Choose a Search Console property' : 'Connect Google Search Console'}
            action={<Button variant="primary" to="/integrations">Open Integrations</Button>}
          >
            {view.connection.connected
              ? 'Google is connected. Choose which property belongs to this store, then come back to check your pages.'
              : 'Whether a page is in Google’s index can only be read from Search Console. Connect the Google account that has access to your store’s property.'}
          </EmptyState>
        )}

        {view && connected && !results && !running && (
          <EmptyState icon={FileSearch} title="Not checked yet">
            <p>
              Select <strong>Check all pages</strong> to read your sitemap and ask Google about each page in it. Google allows
              about {view.quota.limit.toLocaleString()} of these checks a day, so a larger store takes more than one day. Keep
              this screen open while it runs; if you leave, it pauses and you can continue later.
            </p>
            <p className="mt-2 break-all text-[11px] text-surface-500">Property: {view.connection.siteUrl}</p>
          </EmptyState>
        )}

        {running && (
          <div className={`${cardClass} px-4 py-3`} role="status">
            <p className="text-[12px] font-medium text-surface-900">
              {progress ? `Asking Google: ${progress.done.toLocaleString()} of ${progress.total.toLocaleString()} pages` : 'Asking Google…'}
            </p>
            <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-surface-100">
              <div className="h-full rounded-full bg-brand-500 transition-[width] duration-300" style={{ width: `${progress && progress.total > 0 ? Math.round((progress.done / progress.total) * 100) : 0}%` }} />
            </div>
            <p className="mt-2 text-[11.5px] text-surface-500">Keep this screen open. Pausing or leaving keeps everything checked so far.</p>
          </div>
        )}

        {view && results && (
          <>
            {results.propertyChanged && (
              <div>
                <Banner tone="warning" heading="These results are from another property">
                  They were read from {results.siteUrl}. The property chosen now is {view.connection.siteUrl}. Check all pages again to see
                  results for it.
                </Banner>
              </div>
            )}
            {results.notes.map((note) => <div key={note}><Banner tone="warning">{note}</Banner></div>)}
            <Summary view={view} check={results} />
            <Reasons
              check={results}
              active={query.reason}
              onPick={(reason, status) => setQuery((current) => ({ ...current, filter: status, reason, page: 1 }))}
            />
            <Results
              view={view}
              check={results}
              query={query}
              searchText={searchText}
              busy={running || starting}
              loading={loading}
              onSearch={setSearchText}
              onQuery={(change) => setQuery((current) => ({ ...current, ...change }))}
              onRecheck={(scope, urls) => void again(scope, urls)}
            />
            <History check={results} />
          </>
        )}
      </div>
    </AppPage>
  );
}

function Summary({ view, check }: { view: CoverageView; check: CoverageCheck }) {
  const { indexed, notIndexed, unanswered, pending } = check.counts;
  const answered = indexed + notIndexed;
  const tiles = [
    { label: 'Indexed', value: indexed, detail: answered > 0 ? `${Math.round((indexed / answered) * 100)}% of pages Google answered for` : 'No answers yet', icon: CircleCheck, tint: 'bg-viz-good/10 text-viz-good-ink' },
    { label: 'Not indexed', value: notIndexed, detail: 'Google gives a reason for each', icon: CircleX, tint: 'bg-viz-high/10 text-viz-high-ink' },
    { label: 'No answer', value: unanswered, detail: 'Neither indexed nor not', icon: CircleHelp, tint: 'bg-viz-low/10 text-viz-low-ink' },
    { label: 'Not checked', value: pending, detail: `of ${check.pages.toLocaleString()} sitemap pages`, icon: CircleDashed, tint: 'bg-surface-100 text-surface-600' },
  ];
  return (
    <Panel
      title="What Google says"
      subtitle={`Property ${check.siteUrl}. Sitemap read ${formatDateTime(check.listedAt)}. ${view.quota.used.toLocaleString()} of about ${view.quota.limit.toLocaleString()} daily checks used by Rankvora AI.`}
    >
      <div className="grid grid-cols-2 gap-2.5 px-4 pb-4 pt-3 @2xl:grid-cols-4">
        {tiles.map((tile) => (
          <StatTile key={tile.label} icon={tile.icon} iconClass={tile.tint} label={tile.label} value={tile.value.toLocaleString()} caption={tile.detail} />
        ))}
      </div>
      {check.outsideProperty > 0 && (
        <p className="px-4 pb-3 text-[11.5px] text-surface-500">
          {check.outsideProperty.toLocaleString()} {plural(check.outsideProperty, 'sitemap page')} outside this property {check.outsideProperty === 1 ? 'is' : 'are'} not checked.
        </p>
      )}
    </Panel>
  );
}

function Reasons({ check, active, onPick }: { check: CoverageCheck; active: string; onPick: (reason: string, status: PageStatus) => void }) {
  if (check.reasons.length === 0) return null;
  return (
    <Panel title="Reasons" subtitle="Google’s own wording. Select one to see those pages.">
      <ul className="grid gap-1.5 px-4 pb-4 pt-3">
        {check.reasons.map((entry) => (
          <li key={`${entry.status}:${entry.reason}`}>
            <button
              type="button"
              aria-pressed={active === entry.reason}
              onClick={() => (active === entry.reason ? onPick('', 'pending') : onPick(entry.reason, entry.status))}
              className={`flex w-full cursor-pointer items-center justify-between gap-3 rounded-lg border px-2.5 py-1.5 text-left text-[12px] hover:bg-surface-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 ${active === entry.reason ? 'border-brand-500 bg-surface-50' : 'border-surface-200'}`}
            >
              <span className="flex min-w-0 items-center gap-2">
                <Badge tone={STATUS[entry.status].tone}>{STATUS[entry.status].label}</Badge>
                <span className="min-w-0 text-surface-800">{entry.reason}</span>
              </span>
              <span className="tabular-nums text-surface-500">{entry.count.toLocaleString()}</span>
            </button>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

function Results({
  view,
  check,
  query,
  searchText,
  busy,
  loading,
  onSearch,
  onQuery,
  onRecheck,
}: {
  view: CoverageView;
  check: CoverageCheck;
  query: CoverageQuery;
  searchText: string;
  busy: boolean;
  loading: boolean;
  onSearch: (value: string) => void;
  onQuery: (change: Partial<CoverageQuery>) => void;
  onRecheck: (scope: Exclude<RunKind, 'all'>, urls?: string[]) => void;
}) {
  const [open, setOpen] = useState<string | null>(null);
  const { counts } = check;
  const tabs: Array<{ id: CoverageFilter; label: string; count: number }> = [
    { id: 'all', label: 'All', count: check.pages },
    { id: 'not-indexed', label: 'Not indexed', count: counts.notIndexed },
    { id: 'indexed', label: 'Indexed', count: counts.indexed },
    { id: 'unanswered', label: 'No answer', count: counts.unanswered },
    { id: 'pending', label: 'Not checked', count: counts.pending },
  ];
  const { items, total, page, pageSize } = view.results;
  const canRecheck = !busy && !check.propertyChanged;

  return (
    <Panel title="Pages" subtitle={`${total.toLocaleString()} ${plural(total, 'page')} shown by this filter`}>
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 pt-3">
        <Tabs tabs={tabs} active={query.filter} onChange={(filter) => onQuery({ filter, reason: '', page: 1 })} label="Filter pages by Google’s answer" />
        <input
          type="search"
          value={searchText}
          onChange={(event) => onSearch(event.target.value)}
          placeholder="Search addresses"
          aria-label="Search addresses"
          className="h-8 w-56 max-w-full rounded-lg border border-surface-200 bg-surface-0 px-2.5 text-[12px] text-surface-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
        />
      </div>
      <div className="flex flex-wrap items-center gap-2 px-4 pt-2">
        {query.reason && (
          <Button variant="ghost" onClick={() => onQuery({ reason: '', filter: 'all', page: 1 })}>Clear reason: {query.reason}</Button>
        )}
        {counts.notIndexed > 0 && (
          <Button variant="secondary" disabled={!canRecheck} onClick={() => onRecheck('not-indexed')}>
            Check not-indexed pages again
          </Button>
        )}
        {counts.unanswered > 0 && (
          <Button variant="secondary" disabled={!canRecheck} onClick={() => onRecheck('unanswered')}>
            Retry unanswered pages
          </Button>
        )}
      </div>

      {items.length === 0 ? (
        <p className="px-4 py-8 text-center text-[12px] text-surface-500">{loading ? 'Reading…' : 'No pages match this filter.'}</p>
      ) : (
        <div className={`mt-2 overflow-x-auto ${loading ? 'opacity-60' : ''}`}>
          <table className="w-full min-w-[40rem] text-left text-[12px]">
            <thead>
              <tr className="border-b border-surface-200 text-[11px] text-surface-500">
                <th scope="col" className="px-4 py-1.5 font-medium">Page</th>
                <th scope="col" className="px-2 py-1.5 font-medium">Google’s answer</th>
                <th scope="col" className="px-2 py-1.5 font-medium">Last crawled</th>
                <th scope="col" className="px-2 py-1.5 font-medium">Checked</th>
                <th scope="col" className="px-4 py-1.5 font-medium"><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody>
              {items.map((item) => (
                <Fragment key={item.url}>
                  <tr className="border-b border-surface-200/60 align-top">
                    <td className="max-w-[360px] break-all px-4 py-1.5 text-surface-900">{path(item.url)}</td>
                    <td className="px-2 py-1.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Badge tone={STATUS[item.status].tone}>{STATUS[item.status].label}</Badge>
                        {item.change === 'now-indexed' && <Badge tone="success">Newly indexed</Badge>}
                        {item.change === 'dropped' && <Badge tone="attention">Dropped out</Badge>}
                        {item.due && <span className="text-[11px] text-surface-500">Waiting to be checked</span>}
                      </div>
                      <p className="mt-0.5 text-surface-600">{item.reason ?? item.error ?? ''}</p>
                    </td>
                    <td className="whitespace-nowrap px-2 py-1.5 tabular-nums text-surface-500">{date(item.lastCrawlTime)}</td>
                    <td className="whitespace-nowrap px-2 py-1.5 tabular-nums text-surface-500">{date(item.checkedAt)}</td>
                    <td className="whitespace-nowrap px-4 py-1.5 text-right">
                      <Button variant="ghost" onClick={() => setOpen(open === item.url ? null : item.url)} accessibilityLabel={`Details for ${path(item.url)}`}>
                        {open === item.url ? 'Hide' : 'Details'}
                      </Button>
                      <Button variant="ghost" disabled={!canRecheck} onClick={() => onRecheck('selected', [item.url])} accessibilityLabel={`Check ${path(item.url)} again`}>
                        Check
                      </Button>
                    </td>
                  </tr>
                  {open === item.url && (
                    <tr className="border-b border-surface-200/60 bg-surface-50">
                      <td colSpan={5} className="px-4 py-2.5"><Details page={item} /></td>
                    </tr>
                  )}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="flex items-center justify-between gap-2 px-4 py-2.5">
        <span className="text-[11.5px] text-surface-500">
          {total > 0 && `${((page - 1) * pageSize + 1).toLocaleString()}–${((page - 1) * pageSize + items.length).toLocaleString()} of ${total.toLocaleString()}`}
        </span>
        <Pager page={page - 1} pages={Math.ceil(total / pageSize)} onChange={(next) => onQuery({ page: next + 1 })} label="pages" />
      </div>
    </Panel>
  );
}

function Details({ page }: { page: CoveragePage }) {
  const rows: Array<[string, string | null]> = [
    ['Google’s canonical', page.googleCanonical],
    ['Your canonical', page.userCanonical],
    ['Robots.txt', page.robotsTxtState],
    ['Indexing allowed', page.indexingState],
    ['Page fetch', page.pageFetchState],
    ['Last attempt', page.error],
  ];
  const link = 'inline-flex items-center gap-1 font-medium text-brand-700 hover:underline';
  return (
    <div className="space-y-2 text-[12px]">
      <p className="flex flex-wrap items-center gap-3">
        <a href={page.url} target="_blank" rel="noreferrer" className={link}>Open the page <ExternalLink size={12} aria-hidden="true" /></a>
        {page.inspectionLink && (
          <a href={page.inspectionLink} target="_blank" rel="noreferrer" className={link}>
            Open in Search Console <ExternalLink size={12} aria-hidden="true" />
          </a>
        )}
      </p>
      <dl className="grid gap-x-4 gap-y-1 @md:grid-cols-[max-content_1fr]">
        {rows.filter(([, value]) => value).map(([label, value]) => (
          <Fragment key={label}>
            <dt className="text-surface-500">{label}</dt>
            <dd className="break-all text-surface-800">{value}</dd>
          </Fragment>
        ))}
      </dl>
      {page.changes.length > 1 && (
        <div>
          <p className="font-medium text-surface-700">Changes</p>
          <ul className="text-surface-600">
            {page.changes.map((change) => (
              <li key={change.at}>{formatDateTime(change.at)}: {change.reason ?? STATUS[change.status].label}</li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

function History({ check }: { check: CoverageCheck }) {
  if (check.history.length === 0) return null;
  return (
    <Panel title="History" subtitle="Each finished check, and where the whole sitemap stood after it.">
      <div className="overflow-x-auto pb-2">
        <table className="mt-2 w-full min-w-[34rem] text-left text-[12px]">
          <thead>
            <tr className="border-b border-surface-200 text-[11px] text-surface-500">
              <th scope="col" className="px-4 py-1.5 font-medium">Finished</th>
              <th scope="col" className="px-2 py-1.5 font-medium">What was checked</th>
              <th scope="col" className="px-2 py-1.5 text-right font-medium">Asked</th>
              <th scope="col" className="px-2 py-1.5 text-right font-medium">Indexed</th>
              <th scope="col" className="px-2 py-1.5 text-right font-medium">Not indexed</th>
              <th scope="col" className="px-4 py-1.5 text-right font-medium">No answer</th>
            </tr>
          </thead>
          <tbody className="tabular-nums text-surface-700">
            {check.history.map((run) => (
              <tr key={run.finishedAt} className="border-b border-surface-200/60 last:border-0">
                <td className="whitespace-nowrap px-4 py-1.5">{formatDateTime(run.finishedAt)}</td>
                <td className="px-2 py-1.5">{RUN_NAMES[run.kind]}</td>
                <td className="px-2 py-1.5 text-right">{run.checked.toLocaleString()}</td>
                <td className="px-2 py-1.5 text-right">{run.indexed.toLocaleString()} of {run.pages.toLocaleString()}</td>
                <td className="px-2 py-1.5 text-right">{run.notIndexed.toLocaleString()}</td>
                <td className="px-4 py-1.5 text-right">{run.unanswered.toLocaleString()}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Panel>
  );
}
