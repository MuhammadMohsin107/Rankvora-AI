import { useState } from 'react';
import { SRC } from '../../state/sources';
import { useStore } from '../../state/store';
import { Card, Pill, Notice } from '../../components/viz';
import { ModelLogo } from '../../components/ModelLogo';
import { AI_CRAWLERS, PURPOSE } from '../../data/aiCrawlers';
import { AreaPanel } from './shared';
import { useToast } from '../../host/Toast';
import { fmtNum, fmtRelative } from '../../lib/format';

/** The crawlers the server can really send a request as. Google-Extended, anthropic-ai and the rest are robots.txt tokens only. */
const PROBEABLE = ['GPTBot', 'OAI-SearchBot', 'ChatGPT-User', 'ClaudeBot', 'Claude-User', 'PerplexityBot', 'Perplexity-User', 'Googlebot', 'Bingbot', 'CCBot'];

/** Every AI crawler in one scrolling list, with the result of the merchant's own last test of it. */
function CrawlerReference() {
  const { state } = useStore(); const [q, setQ] = useState('');
  const shown = AI_CRAWLERS.filter((c) => !q || `${c.id} ${c.company} ${c.shownIn}`.toLowerCase().includes(q.toLowerCase()));
  const lastTest = (id: string) => state.botTests.find((b) => b.crawler.split(' — ')[0] === id);
  return (
    <Card source="Published crawler names, and your own tests below" title="AI crawlers" subtitle="Which crawlers exist and what each one is for. Rankvora does not edit your robots.txt, so there is no switch here, and it does not read your server logs, so it cannot say how often each crawler visits.">
      <div className="rv-col" style={{ gap: 12 }}>
        <Notice tone="info" heading="Allowing or blocking a crawler"><s-paragraph>Your storefront&rsquo;s robots.txt decides this and Shopify manages it. Use Test as a crawler below to see, for any of the crawlers it can send, whether robots.txt allows it and what your store really answers.</s-paragraph></Notice>
        <s-search-field label="Search crawlers" labelAccessibilityVisibility="exclusive" placeholder="Search by crawler, company or assistant" value={q} onInput={(e) => setQ(e.currentTarget.value)} />
        <ul className="rv-crawlers" aria-label={`AI crawlers, ${shown.length} listed`}>
          {shown.map((c) => { const [label, tone] = PURPOSE[c.purpose]; const t = lastTest(c.id);
            return (
              <li key={c.id}>
                <ModelLogo company={c.company} />
                <span className="rv-col" style={{ gap: 2, minWidth: 0 }}>
                  <span className="rv-row" style={{ gap: 8 }}><span className="rv-strong">{c.id}</span><span className="rv-muted">{c.company} · {c.shownIn}</span><Pill tone={tone}>{label}</Pill></span>
                  <span className="rv-muted" style={{ fontSize: 12.5 }}>{c.note}</span>
                </span>
                <span className="rv-row" style={{ gap: 8, flexWrap: 'nowrap' }}>{t ? <Pill tone={t.allowed ? 'success' : 'critical'}>{t.allowed ? 'Last test: reached' : 'Last test: blocked'}</Pill> : <Pill tone="neutral">{PROBEABLE.includes(c.id) ? 'Not tested' : 'Cannot be tested'}</Pill>}</span>
              </li>
            ); })}
          {shown.length === 0 && <li className="rv-muted" style={{ display: 'block' }}>No crawler matches “{q}”.</li>}
        </ul>
      </div>
    </Card>
  );
}

const FILE_STATE: Record<string, [string, 'success' | 'warning' | 'neutral' | 'critical']> = {
  generated: ['Serving a Rankvora file', 'success'], customised: ['Serving your own file', 'success'], 'shopify-default': ['Shopify’s default file', 'neutral'],
  missing: ['Not served', 'critical'], password: ['Hidden by the storefront password', 'warning'], html: ['A web page answered', 'warning'], unreadable: ['Could not be read', 'warning'],
};
/** The real state of the files on the storefront, and the real files Rankvora builds from the catalogue for the merchant to paste into the theme. */
function AiFiles() {
  const { state, dispatch } = useStore(); const toast = useToast(); const ai = state.aiSettings; const files = ai.agentFiles ?? []; const templates = ai.agentTemplates ?? null; const [open, setOpen] = useState<string | null>(null);
  const copy = (text: string, what: string) => { const done = () => toast(`${what} copied`); const failed = () => toast('Copy is blocked here. Open the file and select the text.', { error: true }); if (navigator.clipboard?.writeText) navigator.clipboard.writeText(text).then(done).catch(failed); else failed(); };
  return (
    <Card source="Your storefront, read just now, and Rankvora templates built from your catalogue" title="llms.txt and agents.md" subtitle="Plain-text guides for AI assistants. Shopify serves its own default of each. Rankvora can build better ones from your catalogue, but it cannot write to your theme: you paste them in." actions={<s-button variant="primary" icon="wand" onClick={() => dispatch({ type: 'AI_GENERATE_LLMS' })}>{templates ? 'Rebuild from my store' : 'Build the files from my store'}</s-button>}>
      <div className="rv-col" style={{ gap: 14 }}>
        {files.length === 0 ? <div className="rv-empty">The storefront could not be read, so the state of these files is not known.</div> : <ul className="rv-list">{files.map((f) => { const [label, tone] = FILE_STATE[f.state] ?? ['Unknown', 'neutral']; return (
          <li key={f.path} style={{ alignItems: 'flex-start' }}><span className="rv-col" style={{ gap: 2 }}><span className="rv-strong">{f.path}</span><span className="rv-muted" style={{ fontSize: 12 }}>{f.detail}{f.state === 'generated' && f.upToDate === false ? ' It no longer matches your catalogue; rebuild and paste it again.' : ''}</span></span><Pill tone={tone}>{label}</Pill></li>); })}</ul>}
        {templates && templates.map((f) => { const isOpen = open === f.filename; return (
          <div key={f.filename} className="rv-file">
            <div className="rv-row rv-between"><span className="rv-col" style={{ gap: 2 }}><span className="rv-strong" style={{ fontSize: 14 }}>{f.filename}</span><span className="rv-muted">Theme template for {f.path}{f.includes.length ? ` · covers ${f.includes.join(', ')}` : ''}{f.omitted.length ? ` · leaves out ${f.omitted.join(', ')}` : ''}</span></span></div>
            <div className="rv-linkrow"><s-button variant="primary" icon="duplicate" onClick={() => copy(f.content, f.filename)}>Copy contents</s-button><s-button variant="tertiary" onClick={() => setOpen(isOpen ? null : f.filename)}>{isOpen ? 'Hide file' : 'View file'}</s-button></div>
            {isOpen && <pre className="rv-pre" aria-label={`${f.filename} contents`}>{f.content}</pre>}
          </div>); })}
        {templates && <div className="rv-hero-tint" style={{ padding: 14 }}>
          <span className="rv-strong">Where to paste them</span>
          <ol style={{ margin: '8px 0 0', paddingLeft: 18, display: 'grid', gap: 4 }}>
            <li>In Shopify admin open <b>Online Store › Themes › Edit code</b>.</li>
            <li>Add a template named as shown above (for example <code>llms.txt.liquid</code>) and paste the copied contents.</li>
            <li>Save, then press <b>Check what my store serves</b>.</li>
          </ol>
        </div>}
        <div className="rv-row rv-between"><span className="rv-muted" style={{ fontSize: 12 }}>{ai.llmsGeneratedAt ? `Storefront read ${fmtRelative(ai.llmsGeneratedAt)}.` : ''}</span><s-button icon="refresh" onClick={() => dispatch({ type: 'AI_SET_LLMS_PUBLISHED', published: true })}>Check what my store serves</s-button></div>
      </div>
    </Card>
  );
}

function BotTest() {
  const { state, dispatch } = useStore();
  const crawlers = AI_CRAWLERS.filter((c) => PROBEABLE.includes(c.id));
  const paths = ['/', ...state.products.slice(0, 4).map((p) => `/products/${p.handle}`), ...state.collections.slice(0, 3).map((c) => `/collections/${c.handle}`)];
  const [crawler, setCrawler] = useState(crawlers[0].id); const [path, setPath] = useState(paths[0]);
  return (
    <Card source={SRC.liveTest} title="Test as a crawler" subtitle="Fetches one of your pages the way a crawler would and shows what it receives">
      <div className="rv-col" style={{ gap: 12 }}>
        <s-select label="Crawler" value={crawler} onChange={(e) => setCrawler(e.currentTarget.value)}>{crawlers.map((c) => <s-option key={c.id} value={c.id}>{c.id} ({c.company})</s-option>)}</s-select>
        <s-select label="Page on your store" value={path} onChange={(e) => setPath(e.currentTarget.value)}>{paths.map((p) => <s-option key={p} value={p}>{p}</s-option>)}</s-select>
        <div className="rv-row"><s-button variant="primary" onClick={() => dispatch({ type: 'BOT_TEST', crawler, path })}>Run test</s-button></div>
        <ul className="rv-list">{state.botTests.slice(0, 4).map((b, i) => <li key={i} style={{ alignItems: 'flex-start' }}><span className="rv-col" style={{ gap: 2 }}><span className="rv-strong">{b.crawler.split(' — ')[0]} · {b.path}</span><span className="rv-muted" style={{ fontSize: 12 }}>{b.note} {fmtNum(b.bytes)} bytes · {fmtRelative(b.at)}{b.title ? ` · page title “${b.title}”` : ''}</span></span><Pill tone={b.allowed ? 'success' : 'critical'}>HTTP {b.status}</Pill></li>)}{state.botTests.length === 0 && <li><span className="rv-muted">No test has been run in this session. Results are never filled in for you.</span></li>}</ul>
      </div>
    </Card>
  );
}

export function Crawlers() {
  return (
    <AreaPanel areaId="agents-llms">
      <CrawlerReference />
      <AiFiles />
      <BotTest />
    </AreaPanel>
  );
}
