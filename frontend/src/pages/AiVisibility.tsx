import { useSearchParams } from 'react-router-dom';
import AppPage from '../components/polaris/AppPage';
import Button from '../components/polaris/Button';
import Tabs from '../components/ui/Tabs';
import FanoutTab from '../components/ai-visibility/FanoutTab';
import SentimentTab from '../components/ai-visibility/SentimentTab';
import TrackingTab from '../components/ai-visibility/TrackingTab';

type View = 'tracking' | 'sentiment' | 'fanout';

const VIEWS: Array<{ id: View; label: string }> = [
  { id: 'tracking', label: 'Prompt tracking' },
  { id: 'sentiment', label: 'Brand sentiment' },
  { id: 'fanout', label: 'Query fan-out' },
];

/** What assistants say: whether they name the store, what they say about it, and what they search for. */
export default function AiVisibility() {
  const [params, setParams] = useSearchParams();
  const view = VIEWS.find((entry) => entry.id === params.get('view'))?.id ?? 'tracking';
  return (
    <AppPage
      heading="AI visibility"
      description="See whether AI assistants name your store, what they say about it and what they search for."
      actions={<Button variant="secondary" to="/research?view=competitors">Manage competitors</Button>}
    >
      <div>
        <Tabs<View> label="AI visibility view" active={view} onChange={(next) => setParams({ view: next }, { replace: true })} tabs={VIEWS} />
      </div>
      {view === 'tracking' && <TrackingTab />}
      {view === 'sentiment' && <SentimentTab />}
      {view === 'fanout' && <FanoutTab />}
    </AppPage>
  );
}
