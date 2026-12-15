import { useStore } from '../../state/store';
import { SRC } from '../../state/sources';
import { findings } from '../../state/selectors';
import { Card, Pill, KV } from '../../components/viz';
import { FindingsList } from './shared';
import { useToast } from '../../host/Toast';
import { fmtDate } from '../../fixtures/util';

/** IndexNow key and Google index coverage. Shown on SEO › Sitemap & indexing, where the other indexing controls live. */
export function IndexingTools() {
  const { state, dispatch, isLive } = useStore(); const toast = useToast(); const ai = state.aiSettings; const check = ai.indexNowCheck;
  const gsc = state.connections.find((c) => c.id === 'gsc');
  const copy = (text: string) => { navigator.clipboard?.writeText(text).then(() => toast('Copied')).catch(() => toast('Copy not available here', { error: true })); };
  const extra = [...findings(state, { subArea: 'realtime-indexing' }), ...findings(state, { subArea: 'indexnow' })];
  return (
    <>
      <div className="rv-grid rv-split-even">
        <Card source={SRC.indexnow} title="IndexNow key" subtitle="Tells Bing, Yandex, Naver, Seznam and Yep the moment a page changes. Ownership is proved by a key file at the storefront root." actions={<Pill tone={ai.indexNowPublished ? 'success' : ai.indexNowKey ? 'warning' : 'neutral'}>{ai.indexNowPublished ? (isLive ? 'Key file found' : 'Published') : ai.indexNowKey ? (isLive ? (check ? 'Key file not found' : 'Not checked yet') : 'Not published yet') : 'No key'}</Pill>}>
          <div className="rv-col" style={{ gap: 12 }}>
            {!ai.indexNowKey && <><span className="rv-muted">No key is set for this store, so nothing can be submitted and the audit reports IndexNow as not measured.</span><div className="rv-row"><s-button variant="primary" icon="key" onClick={() => { dispatch({ type: 'AI_GENERATE_INDEXNOW_KEY' }); toast('Key generated'); }}>Generate a key</s-button></div></>}
            {ai.indexNowKey && <><KV items={[['Key', ai.indexNowKey], ['Key file URL', (isLive ? ai.indexNowKeyFileUrl : null) || `https://${state.store.domain}/${ai.indexNowKey}.txt`], ['Status', isLive ? (check ? `${check.usable ? 'Found' : 'Not found'} ${fmtDate(check.checkedAt)}: ${check.explanation}` : 'Not checked yet in this session. Press the button to look for the file on your storefront.') : ai.indexNowPublished ? 'Verified: the file was fetched from the storefront root.' : 'Publish the file in your theme assets, then confirm below.']]} />
              <div className="rv-row"><s-button icon="duplicate" onClick={() => copy(ai.indexNowKey!)}>Copy key</s-button>{!ai.indexNowPublished || isLive ? <s-button variant="primary" onClick={() => { dispatch({ type: 'AI_SET_INDEXNOW_PUBLISHED', published: true }); toast('Key file verified on the storefront'); }}>{isLive ? 'Check my storefront for the file' : 'I published the file: verify'}</s-button> : <s-button tone="critical" onClick={() => { dispatch({ type: 'AI_SET_INDEXNOW_PUBLISHED', published: false }); toast('IndexNow marked unpublished'); }}>Mark unpublished</s-button>}<s-button variant="tertiary" onClick={() => { dispatch({ type: 'AI_GENERATE_INDEXNOW_KEY' }); toast('New key generated'); }}>New key</s-button></div></>}
          </div>
        </Card>
        <Card source={SRC.gsc} title="Index coverage" subtitle="Asks Google, URL by URL, whether it has indexed pages from your sitemap" actions={<s-button variant="primary" disabled={gsc?.status !== 'connected'} onClick={() => { dispatch({ type: 'INSPECT_URLS', count: 10 }); toast('Inspected 10 URLs'); }}>{isLive ? 'Check pages with Google' : 'Inspect 10 URLs'}</s-button>} flush={gsc?.status === 'connected' && state.indexInspections.length > 0}>
          {gsc?.status !== 'connected' ? <div className="rv-empty">Needs Google Search Console.<div style={{ marginTop: 12 }}><s-button href="/integrations/gsc">Connect it</s-button></div></div> : state.indexInspections.length === 0 ? <div className="rv-empty">Nothing inspected yet. Each URL uses one unit of your Search Console quota, so Rankvora only asks when you press the button.</div> : <s-table variant="auto"><s-table-header-row><s-table-header listSlot="primary">URL</s-table-header><s-table-header listSlot="inline">Verdict</s-table-header><s-table-header listSlot="labeled">Last crawl</s-table-header></s-table-header-row><s-table-body>{state.indexInspections.slice(0, 8).map((i) => <s-table-row key={i.url}><s-table-cell>{i.url}</s-table-cell><s-table-cell><s-badge tone={i.verdict === 'Indexed' ? 'success' : i.verdict === 'Excluded by noindex' ? 'critical' : 'warning'}>{i.verdict}</s-badge></s-table-cell><s-table-cell>{fmtDate(i.lastCrawl)}</s-table-cell></s-table-row>)}</s-table-body></s-table>}
        </Card>
      </div>
      {extra.length > 0 && <Card source={SRC.audit} title="Instant indexing checks" subtitle="IndexNow and real-time indexing"><FindingsList items={extra} /></Card>}
    </>
  );
}
