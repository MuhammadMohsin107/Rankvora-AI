import { useSearchParams } from 'react-router-dom';
import HistoryView from '../components/fix-center/HistoryView';
import IssuesView from '../components/fix-center/IssuesView';
import AppPage from '../components/polaris/AppPage';
import Tabs from '../components/ui/Tabs';

/**
 * ─── Fix Center ──────────────────────────────────────────────────────
 *
 * The issues of the latest analysis, and the history of what has been saved to the store. The tab is
 * in the address (`?tab=history`), so either can be linked to and survives a reload.
 */
export default function FixCenter() {
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') === 'history' ? 'history' : 'issues';

  return (
    <AppPage heading="Fix Center" description="Every issue from your latest analysis, and what has been saved to your store.">
      <div className="space-y-3">
        <Tabs
          label="Fix Center view"
          active={tab}
          onChange={(next) => setParams((previous) => {
            const query = new URLSearchParams(previous);
            if (next === 'history') query.set('tab', 'history');
            else query.delete('tab');
            return query;
          }, { replace: true })}
          tabs={[{ id: 'issues', label: 'Issues' }, { id: 'history', label: 'History' }]}
        />
        {tab === 'history' ? <HistoryView /> : <IssuesView />}
      </div>
    </AppPage>
  );
}
