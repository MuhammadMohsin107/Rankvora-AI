import { useSearchParams } from 'react-router-dom';
import AppPage from '../components/polaris/AppPage';
import Tabs from '../components/ui/Tabs';
import CompetitorsPanel from '../components/research/CompetitorsPanel';
import KeywordsPanel from '../components/research/KeywordsPanel';

type View = 'keywords' | 'competitors';

/** Keywords and competitors, one tab each. The tab is in the address, so it survives a reload. */
export default function Research() {
  const [params, setParams] = useSearchParams();
  const view: View = params.get('view') === 'competitors' ? 'competitors' : 'keywords';
  return (
    <AppPage heading="Research" description="See the searches your store appears for and how you compare with competitors.">
      <div>
        <Tabs<View>
          label="Research view"
          active={view}
          onChange={(next) => setParams({ view: next }, { replace: true })}
          tabs={[{ id: 'keywords', label: 'Keywords' }, { id: 'competitors', label: 'Competitors' }]}
        />
      </div>
      {view === 'keywords' ? <KeywordsPanel /> : <CompetitorsPanel />}
    </AppPage>
  );
}
