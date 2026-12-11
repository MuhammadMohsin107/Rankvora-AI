import { useSearchParams } from 'react-router-dom';
import AppPage from '../components/polaris/AppPage';
import Tabs from '../components/ui/Tabs';
import AgentFilesPanel from '../components/publishing/AgentFilesPanel';
import IndexNowPanel from '../components/publishing/IndexNowPanel';
import SchemaPublishPanel from '../components/publishing/SchemaPublishPanel';

/**
 * ─── Publishing ──────────────────────────────────────────────────────
 * Getting Rankvora AI's output onto the storefront: telling search engines about changed pages,
 * replacing the agent files Shopify serves, and printing schema through the theme app extension.
 * The tab is in the address (`?tab=`), so other pages can link straight to one.
 */

const TABS = [
  { id: 'indexnow', label: 'IndexNow' },
  { id: 'agent-files', label: 'llms.txt and agents.md' },
  { id: 'schema', label: 'Schema' },
] as const;

type TabId = (typeof TABS)[number]['id'];

export default function Publishing() {
  const [params, setParams] = useSearchParams();
  const tab: TabId = TABS.find((entry) => entry.id === params.get('tab'))?.id ?? 'indexnow';

  const select = (id: TabId) => {
    // Other parameters (the Shopify admin's own) are kept.
    const next = new URLSearchParams(params);
    next.set('tab', id);
    setParams(next, { replace: true });
  };

  return (
    <AppPage heading="Publishing" description="Send your changes to search engines, assistants and your storefront.">
      <div className="space-y-3">
        <Tabs tabs={TABS} active={tab} onChange={select} label="What to publish" />
        {tab === 'indexnow' && <IndexNowPanel />}
        {tab === 'agent-files' && <AgentFilesPanel />}
        {tab === 'schema' && <SchemaPublishPanel />}
      </div>
    </AppPage>
  );
}
