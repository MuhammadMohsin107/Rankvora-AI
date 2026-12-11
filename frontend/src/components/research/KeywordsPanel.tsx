import { useState } from 'react';
import {
  REPORT_DAYS,
  fetchQueries,
  fetchTracked,
  normalizeKeyword,
  trackKeywords,
  untrackKeyword,
  type ConsoleInfo,
  type KeywordSource,
  type ReportDays,
  type TrackedKeyword,
} from '../../data/keywords.repository';
import Banner from '../polaris/Banner';
import Button from '../polaris/Button';
import { SelectField } from '../polaris/fields';
import { LoadFailed, Loading } from '../publishing/shared';
import { useLoad } from '../reports/useLoad';
import { useToast } from '../Toast';
import Tabs from '../ui/Tabs';
import KeywordIdeas, { type Ideas } from './KeywordIdeas';
import QueryTable from './QueryTable';
import TrackedKeywords from './TrackedKeywords';
import { formatDate } from './keywordShared';

type View = 'queries' | 'opportunities' | 'tracked' | 'ideas';

const NOT_READY: Record<Exclude<ConsoleInfo['state'], 'ready'>, { heading: string; body: string }> = {
  not_configured: { heading: 'Search Console is not set up on this server', body: 'Search queries and positions need it.' },
  not_connected: { heading: 'Connect Google Search Console', body: 'Connect it to see the searches your store appears in, and where it ranks.' },
  no_property: { heading: 'Choose your Search Console property', body: 'Pick which property this store reports on to see its searches.' },
  access_denied: { heading: 'Google did not allow the request', body: 'Reconnect Google Search Console.' },
};

function ConsoleNotice({ info }: { info: ConsoleInfo }) {
  if (info.state === 'ready') return null;
  const { heading, body } = NOT_READY[info.state];
  // The box is what takes the spacing around it: Polaris elements ignore margins.
  return (
    <div>
      <Banner key={info.state} tone={info.state === 'access_denied' ? 'warning' : 'info'} heading={heading}>
        {info.message ?? body}
        <Button slot="secondary-actions" variant="secondary" to="/integrations">Open Integrations</Button>
      </Banner>
    </div>
  );
}

/** Keyword research: what the store is found for, what is worth working on, what it follows. */
export default function KeywordsPanel() {
  const toast = useToast();
  const [view, setView] = useState<View>('queries');
  const [days, setDays] = useState<ReportDays>('28');
  const [ideas, setIdeas] = useState<Ideas | null>(null);
  const [busy, setBusy] = useState(false);

  const tracked = useLoad(`tracked:${days}`, () => fetchTracked(days));
  // Asked of Google only when a view that shows queries is open.
  const showsQueries = view === 'queries' || view === 'opportunities';
  const queries = useLoad(showsQueries ? `queries:${days}` : null, () => fetchQueries(days));

  const trackedSet = new Set((tracked.data?.keywords ?? []).map((item) => item.keyword));

  const add = async (keyword: string, source: KeywordSource): Promise<boolean> => {
    setBusy(true);
    try {
      await trackKeywords([keyword], source);
      toast(trackedSet.has(normalizeKeyword(keyword)) ? 'Already on your list' : `Tracking “${normalizeKeyword(keyword)}”`);
      tracked.reload();
      return true;
    } catch (error) {
      toast(error instanceof Error ? error.message : 'Please try again.', { error: true });
      return false;
    } finally {
      setBusy(false);
    }
  };

  const remove = async (item: TrackedKeyword) => {
    setBusy(true);
    try {
      await untrackKeyword(item.keyword);
      tracked.reload();
      // Nothing is lost with it (the history is Google's), so undo rather than "are you sure?".
      toast(`Stopped tracking “${item.keyword}”`, { action: { label: 'Undo', onAction: () => void add(item.keyword, item.source) } });
    } catch (error) {
      toast(error instanceof Error ? error.message : 'Please try again.', { error: true });
    } finally {
      setBusy(false);
    }
  };

  const info = (showsQueries ? queries.data?.console : tracked.data?.console) ?? null;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <Tabs<View>
          label="Keyword views"
          active={view}
          onChange={setView}
          tabs={[
            { id: 'queries', label: 'Search queries' },
            { id: 'opportunities', label: 'Opportunities' },
            { id: 'tracked', label: 'Tracked', count: tracked.data?.keywords.length },
            { id: 'ideas', label: 'Ideas' },
          ]}
        />
        {view !== 'ideas' && (
          <div className="w-44">
            <SelectField label="Period" labelHidden value={days} options={REPORT_DAYS} optionLabel={(value) => `Last ${value} days`} onChange={setDays} />
          </div>
        )}
      </div>

      {view !== 'ideas' && info && <ConsoleNotice info={info} />}
      {view !== 'ideas' && info?.state === 'ready' && info.startDate && info.endDate && (
        <p className="text-[11.5px] text-surface-500">
          {formatDate(info.startDate)} to {formatDate(info.endDate)} for {info.siteUrl}. Search Console runs about three days behind.
        </p>
      )}

      {showsQueries ? (
        queries.error ? <LoadFailed heading="This could not be loaded" error={queries.error} onRetry={queries.reload} />
          : !queries.data ? <Loading label="Loading your searches…" />
            : queries.data.console.state === 'ready' && (
              <QueryTable
                key={view}
                report={queries.data}
                opportunities={view === 'opportunities'}
                tracked={trackedSet}
                onTrack={(keyword) => void add(keyword, 'search-console')}
              />
            )
      ) : tracked.error ? (
        <LoadFailed heading="This could not be loaded" error={tracked.error} onRetry={tracked.reload} />
      ) : !tracked.data ? (
        <Loading label="Loading your keywords…" />
      ) : view === 'tracked' ? (
        <TrackedKeywords report={tracked.data} busy={busy} onAdd={add} onRemove={(item) => void remove(item)} />
      ) : (
        <KeywordIdeas
          aiConfigured={tracked.data.aiConfigured}
          result={ideas}
          onResult={setIdeas}
          tracked={trackedSet}
          onTrack={(keyword) => void add(keyword, 'idea')}
        />
      )}

      <p className="text-[11px] leading-snug text-surface-500">
        Search volume (how often anyone searches a phrase) is not shown: it needs a paid keyword data source, which Rankvora AI does not have, and it is not estimated.
      </p>
    </div>
  );
}
