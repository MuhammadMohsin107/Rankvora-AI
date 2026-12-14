import { useEffect, useState } from 'react';
import { SRC } from '../../state/sources';
import { useStore } from '../../state/store';
import { Card, Pill, Notice } from '../../components/viz';
import { ModelLogo } from '../../components/ModelLogo';
import { AI_CRAWLERS, PURPOSE, blockedCrawlers } from '../../fixtures/crawlers';
import { AreaPanel } from './shared';
import { CrawlerVisits } from './AiExtras';
import { useToast } from '../../host/Toast';
import { fmtNum, fmtRelative } from '../../fixtures/util';

const PATHS = ['/', '/products/hudson-oak-dining-table', '/collections/living-room', '/pages/shipping', '/blogs/journal/caring-for-oiled-wood-furniture'];

/** Every AI crawler in one scrolling list, each with a switch. Nothing is written to robots.txt until Save. */
function CrawlerList() {
  const { state, dispatch } = useStore(); const toast = useToast();
  const saved = blockedCrawlers(state.aiSettings.blockedCrawlers, state.onboarding.setup.crawlerPolicy); const key = [...saved].sort().join('|');
  const [blocked, setBlocked] = useState<string[]>(saved); const [q, setQ] = useState('');
  useEffect(() => setBlocked(key ? key.split('|') : []), [key]);
  const dirty = [...blocked].sort().join('|') !== key; const allowed = AI_CRAWLERS.length - blocked.length;
  const toggle = (id: string, on: boolean) => setBlocked((b) => (on ? b.filter((x) => x !== id) : [...b, id]));
  const hiddenFrom = [...new Set(AI_CRAWLERS.filter((c) => c.purpose === 'search' && blocked.includes(c.id)).map((c) => c.shownIn))];
  const shown = AI_CRAWLERS.filter((c) => !q || `${c.id} ${c.company} ${c.shownIn}`.toLowerCase().includes(q.toLowerCase()));
  const save = () => { dispatch({ type: 'CRAWLERS_SAVE', blocked }); toast(`Crawler access saved. ${allowed} of ${AI_CRAWLERS.length} allowed.`); };
  return (
    <Card source={SRC.robots} title="AI crawler access" subtitle="Switch a crawler on if you want your store to appear in that assistant’s results. Rankvora writes your choices to robots.txt when you save." actions={<><s-button variant="tertiary" onClick={() => setBlocked([])}>Allow all</s-button><s-button variant="tertiary" onClick={() => setBlocked(AI_CRAWLERS.filter((c) => c.purpose === 'training').map((c) => c.id))}>Block training only</s-button></>}>
      <div className="rv-col" style={{ gap: 12 }}>
        <s-search-field label="Search crawlers" labelAccessibilityVisibility="exclusive" placeholder="Search by crawler, company or assistant" value={q} onInput={(e) => setQ(e.currentTarget.value)} />
        {hiddenFrom.length > 0 && <Notice tone="warning" heading={`Your store will not appear in ${hiddenFrom.join(', ')}`}><s-paragraph>A search crawler that is switched off cannot read your pages, so that assistant has nothing to show or cite.</s-paragraph></Notice>}
        <ul className="rv-crawlers" tabIndex={0} aria-label={`AI crawlers, ${shown.length} listed`}>
          {shown.map((c) => { const on = !blocked.includes(c.id); const [label, tone] = PURPOSE[c.purpose];
            return (
              <li key={c.id}>
                <ModelLogo company={c.company} />
                <span className="rv-col" style={{ gap: 2, minWidth: 0 }}>
                  <span className="rv-row" style={{ gap: 8 }}><span className="rv-strong">{c.id}</span><span className="rv-muted">{c.company} · {c.shownIn}</span><Pill tone={tone}>{label}</Pill></span>
                  <span className="rv-muted" style={{ fontSize: 12.5 }}>{c.note}</span>
                </span>
                <span className="rv-row" style={{ gap: 8, flexWrap: 'nowrap' }}><Pill tone={on ? 'success' : 'neutral'}>{on ? 'Allowed' : 'Blocked'}</Pill><s-switch label={`${c.id}: ${on ? 'allowed' : 'blocked'}`} labelAccessibilityVisibility="exclusive" checked={on} onChange={(e) => toggle(c.id, e.currentTarget.checked)} /></span>
              </li>
            ); })}
          {shown.length === 0 && <li className="rv-muted" style={{ display: 'block' }}>No crawler matches “{q}”.</li>}
        </ul>
        <div className={`rv-savebar inline${dirty ? ' dirty' : ''}`} role="group" aria-label="Save crawler access">
          <span className="rv-muted">{dirty ? `Unsaved changes. ${allowed} of ${AI_CRAWLERS.length} will be allowed.` : `All changes saved. ${allowed} of ${AI_CRAWLERS.length} allowed.`}</span>
          <span className="rv-row"><s-button disabled={!dirty} onClick={() => setBlocked(saved)}>Discard</s-button><s-button variant="primary" disabled={!dirty} onClick={save}>Save</s-button></span>
        </div>
      </div>
    </Card>
  );
}

/** llms.txt and agents.md: generate, then copy the hosted link of each file and add it to the store. */
function AiFiles() {
  const { state, dispatch } = useStore(); const toast = useToast(); const ai = state.aiSettings; const [open, setOpen] = useState<string | null>(null);
  // Clipboard API first; where the browser refuses it (an embedded frame, no permission), fall back to a selected text area.
  const fallback = (text: string) => { const ta = document.createElement('textarea'); ta.value = text; ta.setAttribute('readonly', ''); ta.style.position = 'fixed'; ta.style.opacity = '0'; document.body.appendChild(ta); ta.select(); let ok = false; try { ok = document.execCommand('copy'); } catch { ok = false; } ta.remove(); return ok; };
  const copy = (text: string, what: string) => { const done = () => toast(`${what} copied`); const failed = () => (fallback(text) ? done() : toast('Copy is blocked here. Click the link field to select it, then copy.', { error: true })); if (navigator.clipboard?.writeText) navigator.clipboard.writeText(text).then(done).catch(failed); else failed(); };
  const domain = state.store.domain;
  const llms = `# ${state.store.name}\n> Solid-wood furniture, lighting and textiles. ${state.store.counts.products} products in ${state.store.counts.collections} collections. Showrooms in Manhattan and Brooklyn.\n\n## Collections\n${state.collections.map((c) => `- [${c.title}](https://${domain}/collections/${c.handle})`).join('\n')}\n\n## Policies\n- Shipping: https://${domain}/pages/shipping\n- Returns: https://${domain}/pages/returns`;
  const agents = `# agents.md for ${state.store.name}\n\n## What an agent may do\n- Read every product, collection, page and article.\n- Quote prices and availability from the product JSON, never from cached pages.\n- Send shoppers to checkout on https://${domain}; do not complete a purchase on their behalf.\n\n## Facts to rely on\n- Dimensions, materials and care: product metafields (specs.*).\n- Delivery and returns: /pages/shipping and /pages/returns.\n\n## Contact\n- support@northline.example`;
  const files: { name: string; what: string; body: string }[] = [{ name: 'llms.txt', what: 'A short guide to what you sell and where your collections and policies are.', body: llms }, { name: 'agents.md', what: 'Rules for AI shopping agents: what they may do and which facts to rely on.', body: agents }];
  const generated = !!ai.llmsGeneratedAt;
  return (
    <Card source={'Generated by Rankvora from your Shopify catalogue and policy pages'} title="llms.txt and agents.md" subtitle="Plain-text guides for AI assistants, written from your catalogue and policies. Nothing in them is invented." actions={<Pill tone={ai.llmsPublished ? 'success' : generated ? 'warning' : 'neutral'}>{ai.llmsPublished ? 'Live on your store' : generated ? 'Generated, link not added yet' : 'Not generated'}</Pill>}>
      {!generated ? (
        <div className="rv-empty" style={{ padding: '24px 16px' }}><p style={{ margin: '0 auto 12px', maxWidth: '56ch' }}>Rankvora writes both files from your products, collections and policy pages and hosts them for you. You then get a link for each file to add to your store.</p><s-button variant="primary" icon="wand" onClick={() => { dispatch({ type: 'AI_GENERATE_LLMS' }); toast('Both files generated'); }}>Generate both files</s-button></div>
      ) : (
        <div className="rv-col" style={{ gap: 16 }}>
          {files.map((f) => { const link = `https://${domain}/apps/rankvora/${f.name}`; const isOpen = open === f.name;
            return (
              <div key={f.name} className="rv-file">
                <div className="rv-row rv-between"><span className="rv-col" style={{ gap: 2 }}><span className="rv-strong" style={{ fontSize: 14 }}>{f.name}</span><span className="rv-muted">{f.what}</span></span><Pill tone={ai.llmsPublished ? 'success' : 'warning'}>{ai.llmsPublished ? `Live at /${f.name}` : 'Link not added yet'}</Pill></div>
                <div className="rv-linkrow"><input className="rv-input" readOnly value={link} aria-label={`Link to ${f.name}`} onFocus={(e) => e.currentTarget.select()} /><s-button variant="primary" icon="duplicate" onClick={() => copy(link, 'Link')}>Copy link</s-button><s-button onClick={() => copy(f.body, f.name)}>Copy contents</s-button><s-button variant="tertiary" onClick={() => setOpen(isOpen ? null : f.name)}>{isOpen ? 'Hide file' : 'View file'}</s-button></div>
                {isOpen && <pre className="rv-pre" tabIndex={0} aria-label={`${f.name} contents`}>{f.body}</pre>}
              </div>
            ); })}
          <div className="rv-hero-tint" style={{ padding: 14 }}>
            <span className="rv-strong">Where to add the links</span>
            <ol style={{ margin: '8px 0 0', paddingLeft: 18, display: 'grid', gap: 4 }}>
              <li>Copy the link of a file.</li>
              <li>In Shopify admin open <b>Online Store › Navigation › URL redirects</b> and create a redirect.</li>
              <li>Redirect from <code>/llms.txt</code> (or <code>/agents.md</code>) to the copied link, then save.</li>
              <li>Come back here and press <b>Check they are live</b>.</li>
            </ol>
          </div>
          <div className="rv-row rv-between">
            <span className="rv-muted" style={{ fontSize: 12 }}>Generated {fmtRelative(ai.llmsGeneratedAt!)} from {state.collections.length} collections, {fmtNum(state.store.counts.products)} products and 2 policy pages. Links are simulated in this preview.</span>
            <span className="rv-row"><s-button icon="refresh" onClick={() => { dispatch({ type: 'AI_GENERATE_LLMS' }); toast('Both files regenerated from the current catalogue'); }}>Regenerate</s-button>
              {!ai.llmsPublished ? <s-button variant="primary" onClick={() => { dispatch({ type: 'AI_SET_LLMS_PUBLISHED', published: true }); toast('Both files answered at your storefront address'); }}>Check they are live</s-button> : <s-button onClick={() => { dispatch({ type: 'AI_SET_LLMS_PUBLISHED', published: false }); toast('Marked as removed'); }}>I removed the redirects</s-button>}</span>
          </div>
        </div>
      )}
    </Card>
  );
}

function BotTest() {
  const { state, dispatch } = useStore(); const toast = useToast(); const [crawler, setCrawler] = useState(AI_CRAWLERS[0].id); const [path, setPath] = useState(PATHS[1]);
  return (
    <Card source={SRC.liveTest} title="Test as a crawler" subtitle="Fetches one of your pages the way a crawler would and shows what it receives">
      <div className="rv-col" style={{ gap: 12 }}>
        <s-select label="Crawler" value={crawler} onChange={(e) => setCrawler(e.currentTarget.value)}>{AI_CRAWLERS.map((c) => <s-option key={c.id} value={c.id}>{c.id} ({c.company})</s-option>)}</s-select>
        <s-select label="Page on your store" value={path} onChange={(e) => setPath(e.currentTarget.value)}>{PATHS.map((p) => <s-option key={p} value={p}>{p}</s-option>)}</s-select>
        <div className="rv-row"><s-button variant="primary" onClick={() => { dispatch({ type: 'BOT_TEST', crawler, path }); toast(`Fetched as ${crawler}`); }}>Run test</s-button></div>
        <ul className="rv-list">{state.botTests.slice(0, 4).map((b, i) => <li key={i} style={{ alignItems: 'flex-start' }}><span className="rv-col" style={{ gap: 2 }}><span className="rv-strong">{b.crawler.split(' — ')[0]} · {b.path}</span><span className="rv-muted" style={{ fontSize: 12 }}>{b.note} {fmtNum(b.bytes)} bytes · {fmtRelative(b.at)}</span></span><Pill tone={b.allowed ? 'success' : 'critical'}>HTTP {b.status}</Pill></li>)}{state.botTests.length === 0 && <li><span className="rv-muted">No test run yet.</span></li>}</ul>
      </div>
    </Card>
  );
}

export function Crawlers() {
  return (
    <AreaPanel areaId="agents-llms" views={false} collapseSettings>
      <CrawlerList />
      <AiFiles />
      <div className="rv-grid rv-split"><CrawlerVisits /><BotTest /></div>
    </AreaPanel>
  );
}
