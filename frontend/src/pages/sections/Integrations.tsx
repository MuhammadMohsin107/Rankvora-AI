import { useState } from 'react';
import { SRC } from '../../state/sources';
import { useParams } from 'react-router-dom';
import { Dialog } from '../../components/Dialog';
import { ModelLogo } from '../../components/ModelLogo';
import { OptionFields } from '../../components/OptionFields';
import type { OptionDef } from '../../state/rules';
import { ListTable } from '../../components/table';
import { useStore } from '../../state/store';
import { Page, Card, StatTile, Pill, Meter, Donut, KV, Bar, type Tone, Notice } from '../../components/viz';
import { LineChart } from '../../components/charts';
import { SECTION_TABS } from '../../routes';
import { useToast } from '../../host/Toast';
import { fmtRelative, fmtNum, fmtMoney } from '../../fixtures/util';
import type { Connection } from '../../state/types';


function ClarityData() {
  const { state } = useStore(); const d = state.clarity; const sum = (k: 'sessions' | 'rage' | 'dead' | 'quickBack') => d.daily.reduce((a, x) => a + x[k], 0);
  const sessions = sum('sessions'); const pct = (v: number) => +((v / sessions) * 100).toFixed(1); const scroll = Math.round(d.pages.reduce((a, p) => a + p.scroll * p.sessions, 0) / d.pages.reduce((a, p) => a + p.sessions, 0));
  const maxRage = Math.max(...d.pages.map((p) => p.rage / p.sessions));
  return (
    <>
      <div className="rv-tiles">
        <StatTile icon="person" tone="info" label="Recorded sessions (28 d)" value={sessions} spark={d.daily.map((x) => x.sessions)} />
        <StatTile icon="alert-diamond" tone="critical" label="Rage-click sessions" value={pct(sum('rage'))} unit="%" valueTone="critical" spark={d.daily.map((x) => x.rage)} sub={`${fmtNum(sum('rage'))} sessions`} />
        <StatTile icon="cursor" tone="warning" label="Dead-click sessions" value={pct(sum('dead'))} unit="%" valueTone="warning" sub={`${fmtNum(sum('dead'))} sessions`} />
        <StatTile icon="redo" tone="caution" label="Quick backs" value={pct(sum('quickBack'))} unit="%" sub={`${fmtNum(sum('quickBack'))} sessions`} />
        <StatTile icon="arrow-down" tone="success" label="Average scroll depth" value={scroll} unit="%" />
      </div>
      <div className="rv-grid rv-split">
        <Card source={SRC.clarity} title="Frustration signals per day" subtitle="Sessions with rage clicks, dead clicks and quick backs"><LineChart title="Frustration signals per day" xLabel="Day" yLabel="Sessions" height={230} series={[{ name: 'Dead clicks', points: d.daily.map((x) => ({ x: x.date, y: x.dead })) }, { name: 'Quick backs', points: d.daily.map((x) => ({ x: x.date, y: x.quickBack })) }, { name: 'Rage clicks', points: d.daily.map((x) => ({ x: x.date, y: x.rage })) }]} summary={`${fmtNum(sum('rage'))} rage-click sessions out of ${fmtNum(sessions)} in 28 days.`} /></Card>
        <Card source={SRC.clarity} title="What the recordings show" subtitle="Summarized from sessions, most severe first"><ul className="rv-list">{d.insights.map((i) => <li key={i.title} style={{ alignItems: 'flex-start' }}><span className="rv-row" style={{ gap: 10, flexWrap: 'nowrap', alignItems: 'flex-start' }}><span className={`rv-chip ${i.tone}`}><s-icon type={i.tone === 'info' ? 'info' : i.tone === 'critical' ? 'alert-diamond' : 'alert-triangle'} size="small" /></span><span className="rv-col" style={{ gap: 2 }}><span className="rv-strong">{i.title}</span><span className="rv-muted" style={{ fontSize: 12 }}>{i.detail}</span></span></span></li>)}</ul></Card>
      </div>
      <Card source={SRC.clarity} title="Pages by frustration" subtitle="Share of sessions with a rage click, and how far visitors scroll" flush>
        <ListTable rows={[...d.pages].sort((a, b) => b.rage / b.sessions - a.rage / a.sessions)} getId={(p) => p.url} noun="pages" exportName="clarity-pages" search={(p) => `${p.url} ${p.template}`} placeholder="Search pages"
          columns={[
            { key: 'url', title: 'Page', listSlot: 'primary', render: (p) => p.url },
            { key: 'tpl', title: 'Template', listSlot: 'kicker', render: (p) => p.template },
            { key: 'sessions', title: 'Sessions', format: 'numeric', render: (p) => fmtNum(p.sessions) },
            { key: 'rage', title: 'Rage clicks', listSlot: 'labeled', text: (p) => `${((p.rage / p.sessions) * 100).toFixed(1)}%`, render: (p) => { const r = p.rage / p.sessions; return <span className="rv-row" style={{ gap: 8, flexWrap: 'nowrap', minWidth: 130 }}><span style={{ width: 70, display: 'inline-block' }}><Bar value={r} max={maxRage} tone={r > 0.04 ? 'critical' : r > 0.02 ? 'warning' : 'success'} size="thin" /></span>{(r * 100).toFixed(1)}%</span>; } },
            { key: 'dead', title: 'Dead clicks', format: 'numeric', render: (p) => p.dead },
            { key: 'scroll', title: 'Scroll depth', listSlot: 'labeled', text: (p) => `${p.scroll}%`, render: (p) => <span className="rv-row" style={{ gap: 8, flexWrap: 'nowrap', minWidth: 130 }}><span style={{ width: 70, display: 'inline-block' }}><Bar value={p.scroll} tone={p.scroll >= 60 ? 'success' : p.scroll >= 45 ? 'warning' : 'critical'} size="thin" /></span>{p.scroll}%</span> },
          ]} />

      </Card>
    </>
  );
}

function GscData() {
  const { state, dispatch } = useStore(); const toast = useToast(); const d = state.traffic.slice(-28); const prev = state.traffic.slice(-56, -28);
  const clicks = d.reduce((a, x) => a + x.organicClicks, 0); const imps = d.reduce((a, x) => a + x.impressions, 0); const pClicks = prev.reduce((a, x) => a + x.organicClicks, 0);
  const q = state.queries; const pos = q.reduce((a, x) => a + x.position * x.impressions, 0) / (q.reduce((a, x) => a + x.impressions, 0) || 1);
  return (
    <>
      <div className="rv-tiles">
        <StatTile icon="cursor" tone="info" label="Clicks (28 d)" value={clicks} spark={d.map((x) => x.organicClicks)} delta={pClicks ? Math.round(((clicks - pClicks) / pClicks) * 100) : null} sub="change in % vs previous 28 days" />
        <StatTile icon="view" tone="accent" label="Impressions (28 d)" value={imps} spark={d.map((x) => x.impressions)} />
        <StatTile icon="target" tone="success" label="Click-through rate" value={+((clicks / imps) * 100).toFixed(1)} unit="%" />
        <StatTile icon="sort" tone="warning" label="Average position" value={+pos.toFixed(1)} sub="Weighted by impressions" />
      </div>
      <div className="rv-grid rv-split">
        <Card source={SRC.gsc} title="Search clicks per day" subtitle="Google Search Console, web search"><LineChart area title="Search clicks per day" xLabel="Day" yLabel="Clicks" height={230} series={[{ name: 'Clicks', points: d.map((x) => ({ x: x.date, y: x.organicClicks })) }]} summary={`${fmtNum(clicks)} clicks from ${fmtNum(imps)} impressions in 28 days.`} /></Card>
        <Card source={SRC.gsc} title="Clicks by page type" subtitle="From the top queries"><Donut label="Clicks by page type" center={fmtNum(q.reduce((a, x) => a + x.clicks, 0))} sub="clicks" segments={[{ label: 'Home', value: q.filter((x) => x.url === '/').reduce((a, x) => a + x.clicks, 0), color: '#3b63d6' }, { label: 'Products', value: q.filter((x) => x.url.startsWith('/products')).reduce((a, x) => a + x.clicks, 0), color: '#1f8a5b' }, { label: 'Collections', value: q.filter((x) => x.url.startsWith('/collections')).reduce((a, x) => a + x.clicks, 0), color: '#e8830c' }, { label: 'Articles and pages', value: q.filter((x) => x.url.startsWith('/blogs') || x.url.startsWith('/pages')).reduce((a, x) => a + x.clicks, 0), color: '#8f7bf2' }]} /></Card>
      </div>
      <Card source={SRC.gsc} title="Top queries" subtitle="Position now against the previous 28 days. Lower is better." flush>
        <ListTable rows={q} getId={(x) => x.query} noun="queries" exportName="search-queries" search={(x) => `${x.query} ${x.url}`} placeholder="Search queries or pages"
          bulkActions={[{ label: 'Add to content plan', icon: 'plus', onAction: (ids, clear) => { const fresh = ids.filter((k) => !state.plans.some((p) => p.keyword === k)); fresh.forEach((k) => dispatch({ type: 'PLAN_CREATE', keyword: k })); toast(fresh.length ? `${fresh.length} content plan${fresh.length === 1 ? '' : 's'} built in AI Content Studio` : 'Each selected query already has a content plan.'); clear(); } }]}
          columns={[
            { key: 'query', title: 'Query', listSlot: 'primary', render: (x) => x.query },
            { key: 'url', title: 'Landing page', listSlot: 'secondary', render: (x) => x.url },
            { key: 'clicks', title: 'Clicks', format: 'numeric', render: (x) => fmtNum(x.clicks) },
            { key: 'imps', title: 'Impressions', format: 'numeric', render: (x) => fmtNum(x.impressions) },
            { key: 'pos', title: 'Position', format: 'numeric', render: (x) => x.position.toFixed(1) },
            { key: 'change', title: 'Change', listSlot: 'inline', text: (x) => String(+(x.previous - x.position).toFixed(1)), render: (x) => { const ch = +(x.previous - x.position).toFixed(1); return ch === 0 ? <s-badge tone="neutral">No change</s-badge> : <s-badge tone={ch > 0 ? 'success' : 'critical'}>{ch > 0 ? `▲ ${ch}` : `▼ ${Math.abs(ch)}`}</s-badge>; } },
          ]} />

      </Card>
    </>
  );
}

function Ga4Data() {
  const { state } = useStore(); const d = state.traffic.slice(-28); const s = (k: 'search' | 'referral' | 'aiReferral' | 'direct' | 'engagedSessions' | 'conversions' | 'revenue') => d.reduce((a, x) => a + x[k], 0);
  const sessions = s('search') + s('referral') + s('aiReferral') + s('direct');
  return (
    <>
      {state.trafficPartialFrom && <Notice tone="warning" heading="Recent days are incomplete"><s-paragraph>Data after {state.trafficPartialFrom} is still being processed by Google Analytics.</s-paragraph></Notice>}
      <div className="rv-tiles">
        <StatTile icon="person" tone="info" label="Sessions (28 d)" value={sessions} spark={d.map((x) => x.search + x.referral + x.aiReferral + x.direct)} />
        <StatTile icon="heart" tone="accent" label="Engaged sessions" value={Math.round((s('engagedSessions') / sessions) * 100)} unit="%" sub={fmtNum(s('engagedSessions'))} />
        <StatTile icon="cart" tone="success" label="Purchases" value={s('conversions')} spark={d.map((x) => x.conversions)} />
        <StatTile icon="receipt" tone="success" label="Revenue" value={fmtMoney(s('revenue'))} />
        <StatTile icon="wand" tone="warning" label="AI referral visits" value={s('aiReferral')} spark={d.map((x) => x.aiReferral)} sub={`${((s('aiReferral') / sessions) * 100).toFixed(1)}% of sessions`} />
      </div>
      <div className="rv-grid rv-split">
        <Card source={SRC.ga4} title="Sessions by channel" subtitle="Last 28 days"><LineChart title="Sessions by channel per day" xLabel="Day" yLabel="Sessions" height={230} series={[{ name: 'Organic search', points: d.map((x) => ({ x: x.date, y: x.search })) }, { name: 'Direct', points: d.map((x) => ({ x: x.date, y: x.direct })) }, { name: 'Referral', points: d.map((x) => ({ x: x.date, y: x.referral })) }, { name: 'AI assistants', points: d.map((x) => ({ x: x.date, y: x.aiReferral })) }]} summary={`${fmtNum(sessions)} sessions in 28 days; ${fmtNum(s('search'))} from organic search.`} /></Card>
        <Card source={SRC.ga4} title="Channel mix"><Donut label="Sessions by channel" center={fmtNum(sessions)} sub="sessions" segments={[{ label: 'Organic search', value: s('search'), color: '#3b63d6' }, { label: 'Direct', value: s('direct'), color: '#1f8a5b' }, { label: 'Referral', value: s('referral'), color: '#e8830c' }, { label: 'AI assistants', value: s('aiReferral'), color: '#8f7bf2' }]} /></Card>
      </div>
    </>
  );
}

function BingData() {
  const { state } = useStore(); const d = state.traffic.slice(-28); const clicks = Math.round(d.reduce((a, x) => a + x.organicClicks, 0) * 0.07); const ai = state.aiSettings;
  return (
    <>
      <div className="rv-tiles">
        <StatTile icon="cursor" tone="info" label="Bing clicks (28 d)" value={clicks} spark={d.map((x) => Math.round(x.organicClicks * 0.07))} />
        <StatTile icon="page" tone="success" label="Pages indexed by Bing" value={261} sub={`of ${state.store.counts.publicUrls} public URLs`} />
        <StatTile icon="key" tone={ai.indexNowPublished ? 'success' : 'warning'} label="IndexNow" value={ai.indexNowPublished ? 'Live' : 'Not set up'} valueTone={ai.indexNowPublished ? 'success' : 'warning'} href="/ai/visibility" sub="Instant change submission" />
        <StatTile icon="alert-triangle" tone="warning" label="Crawl errors" value={4} sub="404 responses in the last crawl" />
      </div>
      <Card source={SRC.bing} title="Coverage in Bing" subtitle="Bing also powers Copilot answers, so its index matters for AI discovery"><div className="rv-meters"><Meter label="Indexed" value={261} max={state.store.counts.publicUrls} tone="success" suffix={`261 of ${state.store.counts.publicUrls}`} /><Meter label="Discovered, not crawled" value={18} max={state.store.counts.publicUrls} tone="warning" suffix="18" /><Meter label="Blocked or erroring" value={6} max={state.store.counts.publicUrls} tone="critical" suffix="6" /></div></Card>
    </>
  );
}

function GmcData() {
  const { state } = useStore(); const n = state.products.length;
  const errors: [string, number, 'critical' | 'warning'][] = [['Price on page differs from feed', 4, 'critical'], ['Out of stock on page, in stock in feed', 3, 'critical'], ['Missing GTIN', 16, 'warning'], ['Missing product category', 8, 'warning']];
  return (
    <>
      <div className="rv-tiles">
        <StatTile icon="check-circle" tone="success" label="Approved products" value={n - 31} valueTone="success" sub={`of ${n} in the feed`} />
        <StatTile icon="alert-triangle" tone="warning" label="Limited" value={24} valueTone="warning" sub="Shown less often" />
        <StatTile icon="alert-diamond" tone="critical" label="Disapproved" value={7} valueTone="critical" sub="Not shown" />
        <StatTile icon="refresh" tone="info" label="Feed last fetched" value="6 hr ago" />
      </div>
      <Card source={SRC.gmc} title="Feed issues" subtitle="Grouped by cause, most serious first"><div className="rv-meters">{errors.map(([label, v, tone]) => <Meter key={label} label={label} value={v} max={16} tone={tone} suffix={`${v} products`} />)}</div><div className="rv-row" style={{ marginTop: 14 }}><s-button href="/ai/products">Open Catalog readiness</s-button></div></Card>
    </>
  );
}
function GbpData() {
  return (
    <>
      <div className="rv-tiles">
        <StatTile icon="star" tone="success" label="Average rating" value={4.7} sub="212 reviews across two showrooms" />
        <StatTile icon="view" tone="info" label="Profile views (28 d)" value={3840} />
        <StatTile icon="cursor" tone="accent" label="Website clicks (28 d)" value={412} />
        <StatTile icon="chat" tone="warning" label="Reviews without a reply" value={9} valueTone="warning" />
      </div>
      <Card source={SRC.gbp} title="Listings" subtitle="What each profile shows"><KV items={[['Manhattan', '214 Mercer Street · open today 10 to 7 · 4.8 from 131 reviews'], ['Brooklyn', '88 Wythe Avenue · open today 11 to 6 · 4.6 from 81 reviews'], ['Categories', 'Furniture store, Home goods store'], ['Checks', <s-link href="/seo/local-seo">Open Local SEO</s-link>]]} /></Card>
    </>
  );
}

const sw = (id: string, label: string, def = true, details?: string): OptionDef => ({ id, label, type: 'switch', default: def, details });
const sel = (id: string, label: string, choices: [string, string][], def: string): OptionDef => ({ id, label, type: 'select', choices, default: def });
const SYNC = sel('sync', 'Refresh data', [['daily', 'Every day'], ['weekly', 'Every week']], 'daily');
/** What each integration lets the merchant adjust. Everything has a default, so the settings page works untouched. */
const SETTINGS: Record<string, OptionDef[]> = {
  gsc: [sel('type', 'Search type', [['web', 'Web search'], ['all', 'Web, image and video']], 'web'), sel('country', 'Countries', [['all', 'All countries'], ['market', 'My target markets only']], 'all'), SYNC, sw('keywords', 'Use my search queries for keyword suggestions'), sw('index', 'Check index status of new pages', true, 'Uses the daily URL inspection allowance.')],
  ga4: [sel('conversion', 'Count as a conversion', [['purchase', 'Purchase'], ['add_to_cart', 'Add to cart'], ['begin_checkout', 'Begin checkout']], 'purchase'), SYNC, sw('ai', 'Track visits from AI assistants', true, 'ChatGPT, Gemini, Perplexity, Copilot and Claude.'), sw('revenue', 'Show revenue next to traffic')],
  gmc: [sel('country', 'Target country', [['US', 'United States'], ['CA', 'Canada']], 'US'), SYNC, sw('issues', 'Show feed issues on Product data'), sw('alerts', 'Alert me when a product is disapproved')],
  gbp: [sel('locations', 'Locations', [['all', 'Manhattan and Brooklyn'], ['gbp-man', 'Manhattan only'], ['gbp-bk', 'Brooklyn only']], 'all'), SYNC, sw('reviews', 'Alert me about reviews without a reply'), sw('nap', 'Compare name, address and phone with my store details')],
  bing: [SYNC, sw('indexnow', 'Send changed pages to Bing straight away', true, 'Uses IndexNow.'), sw('crawl', 'Alert me about new crawl errors')],
  clarity: [sel('window', 'Look back', [['3', 'Last 3 days'], ['7', 'Last 7 days'], ['28', 'Last 28 days']], '28'), sw('product', 'Show frustration signals on product pages'), sw('bots', 'Leave out bot sessions')],
  shopify: [sel('sync', 'Keep in step with Shopify', [['live', 'As soon as something changes'], ['hourly', 'Every hour'], ['daily', 'Every day']], 'live'), sw('products', 'Products and collections'), sw('pages', 'Pages'), sw('articles', 'Blog posts'), sw('drafts', 'Include draft products', false)],
  psi: [sel('device', 'Test on', [['mobile', 'Mobile'], ['both', 'Mobile and desktop']], 'mobile'), sel('frequency', 'Test', [['audit', 'With every audit'], ['daily', 'Every day']], 'audit'), sw('field', 'Use real-visitor data when there is enough of it')],
  ai: [sel('frequency', 'Ask the assistants', [['weekly', 'Every week'], ['daily', 'Every day'], ['monthly', 'Every month']], 'weekly'), sw('chatgpt', 'ChatGPT'), sw('gemini', 'Gemini'), sw('perplexity', 'Perplexity'), sw('claude', 'Claude'), sw('copilot', 'Copilot', false)],
  kw: [sel('country', 'Country', [['US', 'United States'], ['CA', 'Canada']], 'US'), sel('language', 'Language', [['en', 'English'], ['fr', 'French']], 'en'), sel('device', 'Track rankings on', [['mobile', 'Mobile'], ['desktop', 'Desktop'], ['both', 'Mobile and desktop']], 'mobile'), sel('rank', 'Check rankings', [['daily', 'Every day'], ['weekly', 'Every week']], 'daily')],
};
const stateOf = (c: Connection): [Tone, string] => (c.builtIn ? ['info', 'Included'] : c.status === 'connected' ? ['success', 'Connected'] : c.paused ? ['neutral', 'Disabled'] : c.status === 'expired' ? ['warning', 'Needs reconnecting'] : c.status === 'failed' ? ['critical', 'Failed'] : ['neutral', 'Not connected']);
const needsConnect = (c: Connection) => !c.builtIn && c.status !== 'connected' && !c.paused;

/** Simulated account step: choose the property, then connect. No sign-in window is opened and no credentials are asked for. */
function ConnectDialog({ c, onClose }: { c: Connection | null; onClose: () => void }) {
  const { dispatch } = useStore(); const toast = useToast(); const [prop, setProp] = useState('');
  const value = prop || c?.availableProperties[0]?.id || '';
  return (
    <Dialog open={c !== null} onClose={onClose} heading={c ? `Connect ${c.provider}` : ''} footer={<><s-button onClick={onClose}>Cancel</s-button><s-button variant="primary" onClick={() => { if (!c) return; dispatch({ type: 'CONNECT', id: c.id, propertyId: value }); toast(`${c.provider} connected`); setProp(''); onClose(); }}>Connect</s-button></>}>
      {c && (<>
        <p style={{ margin: 0 }}>{c.description}</p>
        <s-select label={c.id === 'gbp' ? 'Location' : c.id === 'gmc' ? 'Account' : c.id === 'clarity' ? 'Project' : 'Property'} value={value} details="Rankvora only reads from it. Nothing is changed there." onChange={(e) => setProp(e.currentTarget.value)}>{c.availableProperties.map((p) => <s-option key={p.id} value={p.id}>{p.label}</s-option>)}</s-select>
        <p style={{ margin: 0 }} className="rv-muted">Simulated in this preview: no sign-in window opens and no password is requested.</p>
      </>)}
    </Dialog>
  );
}

const HAS_DATA = ['gsc', 'ga4', 'gmc', 'gbp', 'bing', 'clarity'];

/**
 * Settings of one integration in a pop-up on the Integrations page: its connection, its options and Disconnect.
 * Nothing is saved until Save; the merchant never leaves the list.
 */
function SettingsDialog({ c, onClose }: { c: Connection | null; onClose: () => void }) { return c ? <SettingsBody key={c.id} c={c} onClose={onClose} /> : null; }
function SettingsBody({ c, onClose }: { c: Connection; onClose: () => void }) {
  const { state, dispatch } = useStore(); const toast = useToast(); const [confirm, setConfirm] = useState(false);
  const defs = SETTINGS[c.id] ?? []; const on = c.status === 'connected'; const [tone, label] = stateOf(c);
  const saved = Object.fromEntries(defs.map((o) => [o.id, c.settings?.[o.id] ?? o.default])); const savedProp = c.availableProperties.find((p) => p.label === c.property)?.id ?? c.availableProperties[0]?.id ?? '';
  const [draft, setDraft] = useState(saved); const [prop, setProp] = useState(savedProp);
  const dirty = JSON.stringify([draft, prop]) !== JSON.stringify([saved, savedProp]); const set = (id: string, v: string | boolean) => setDraft((d) => ({ ...d, [id]: v }));
  const save = () => { dispatch({ type: 'CONNECTION_SETTINGS', id: c.id, settings: draft, propertyId: prop }); toast(`${c.provider} settings saved`); onClose(); };
  if (confirm) return (
    <Dialog open onClose={onClose} heading={`Disconnect ${c.provider}?`} footer={<><s-button onClick={() => setConfirm(false)}>Back</s-button><s-button variant="primary" tone="critical" onClick={() => { dispatch({ type: 'DISCONNECT', id: c.id }); toast(`${c.provider} disconnected`); onClose(); }}>Disconnect</s-button></>}>
      <p style={{ margin: 0 }}>Rankvora stops reading from {c.provider} and removes the saved account. {c.dependentFeatures.join(', ')} will show no data until you connect again.</p>
      <p style={{ margin: 0 }} className="rv-muted">To pause it and keep the account, close this and use the Enabled switch instead.</p>
    </Dialog>
  );
  return (
    <Dialog open onClose={onClose} wide heading={`${c.provider} settings`} footer={<>
      <span className="rv-dialog-note">{!c.builtIn && <s-button variant="tertiary" tone="critical" onClick={() => setConfirm(true)}>Disconnect</s-button>}{c.id === 'shopify' && <s-button variant="tertiary" icon="refresh" onClick={() => { dispatch({ type: 'SYNC_SHOPIFY' }); toast('Store synced'); }}>Sync now</s-button>}</span>
      <s-button onClick={onClose}>Cancel</s-button><s-button variant="primary" disabled={!dirty} onClick={save}>Save</s-button>
    </>}>
      <div className="rv-int flat">
        <ModelLogo company={c.provider} size={44} />
        <div className="rv-col" style={{ gap: 4, minWidth: 0 }}>
          <span className="rv-row" style={{ gap: 8 }}><span className="rv-strong" style={{ fontSize: 14 }}>{c.provider}</span><Pill tone={tone}>{label}</Pill></span>
          <span className="rv-muted">{c.builtIn ? `Included with Rankvora.${c.lastSync ? ` Updated ${fmtRelative(c.lastSync)}.` : ''}` : `${c.account} · ${c.property}${c.lastSync && on ? ` · updated ${fmtRelative(c.lastSync)}` : ''}`}</span>
          {c.id === 'shopify' && <span className="rv-muted">{state.store.myshopifyDomain}. Rankvora saves only the fixes and edits you confirm.</span>}
        </div>
      </div>
      <div className="rv-row" style={{ gap: 6 }}><span className="rv-muted" style={{ fontSize: 12 }}>Used for</span>{c.dependentFeatures.map((f) => <Pill key={f} tone={on ? 'info' : 'neutral'}>{f}</Pill>)}</div>
      {c.paused && <div className="rv-banner-soft">This integration is disabled. Its settings are kept and apply again when you enable it.</div>}
      <OptionFields defs={defs} values={draft} onChange={set} before={!c.builtIn && c.availableProperties.length > 1 ? <s-select label={c.id === 'gbp' ? 'Location' : 'Property'} value={prop} onChange={(e) => setProp(e.currentTarget.value)}>{c.availableProperties.map((p) => <s-option key={p.id} value={p.id}>{p.label}</s-option>)}</s-select> : undefined} />
      <div><s-button variant="tertiary" onClick={() => setDraft(Object.fromEntries(defs.map((o) => [o.id, o.default])))}>Restore defaults</s-button></div>
    </Dialog>
  );
}

/** One integration as its own card: mark, name, what it does, then the control that fits its state. */
function IntegrationCard({ c, onConnect, onSettings }: { c: Connection; onConnect: (c: Connection) => void; onSettings: (c: Connection) => void }) {
  const { dispatch } = useStore(); const toast = useToast(); const [tone, label] = stateOf(c); const on = c.status === 'connected';
  return (
    <div className={`rv-int${on || c.builtIn ? '' : ' off'}`}>
      <ModelLogo company={c.provider} size={44} />
      <div className="rv-col" style={{ gap: 4, minWidth: 0 }}>
        <span className="rv-row" style={{ gap: 8 }}><span className="rv-strong" style={{ fontSize: 14 }}>{c.provider}</span><Pill tone={tone}>{label}</Pill></span>
        <span className="rv-muted">{c.description}</span>
        {c.account && !needsConnect(c) && <span className="rv-muted" style={{ fontSize: 12 }}>{c.property}{c.lastSync && on ? ` · updated ${fmtRelative(c.lastSync)}` : ''}{on && HAS_DATA.includes(c.id) ? <> · <s-link href={`/integrations/${c.id}`}>View data</s-link></> : null}</span>}
        {c.error && <span className="rv-t-critical" style={{ fontSize: 12 }}>{c.error}</span>}
      </div>
      <div className="rv-int-actions">
        {needsConnect(c) ? <s-button variant="primary" onClick={() => onConnect(c)}>{c.status === 'expired' || c.status === 'failed' ? 'Reconnect' : 'Connect'}</s-button> : (<>
          {!c.builtIn && <span className="rv-row" style={{ gap: 8, flexWrap: 'nowrap' }}><span className="rv-muted" style={{ fontSize: 12 }}>{on ? 'Enabled' : 'Disabled'}</span><s-switch label={`${c.provider}: ${on ? 'enabled' : 'disabled'}`} labelAccessibilityVisibility="exclusive" checked={on} onChange={(e) => { const enabled = e.currentTarget.checked; dispatch({ type: 'CONNECTION_ENABLE', id: c.id, enabled }); toast(`${c.provider} ${enabled ? 'enabled' : 'disabled'}`); }} /></span>}
          <s-button icon="settings" onClick={() => onSettings(c)} accessibilityLabel={`${c.provider} settings`}>Settings</s-button>
        </>)}
      </div>
    </div>
  );
}

/** Data an integration brings in. Opened from "View data"; its settings stay in the pop-up. */
function IntegrationData({ c }: { c: Connection }) {
  const [connect, setConnect] = useState<Connection | null>(null); const [settings, setSettings] = useState<Connection | null>(null);
  const on = c.status === 'connected'; const [tone, label] = stateOf(c);
  const data = c.id === 'clarity' ? <ClarityData /> : c.id === 'gmc' ? <GmcData /> : c.id === 'gbp' ? <GbpData /> : c.id === 'gsc' ? <GscData /> : c.id === 'ga4' ? <Ga4Data /> : c.id === 'bing' ? <BingData /> : null;
  return (
    <Page heading={c.provider} description={c.description} actions={needsConnect(c) ? <s-button variant="primary" onClick={() => setConnect(c)}>Connect</s-button> : <s-button icon="settings" onClick={() => setSettings(c)}>Settings</s-button>}>
      <div className="rv-row" style={{ gap: 8 }}><Pill tone={tone}>{label}</Pill>{c.account && !needsConnect(c) && <span className="rv-muted">{c.property}{c.lastSync && on ? ` · updated ${fmtRelative(c.lastSync)}` : ''}</span>}</div>
      {c.error && <Notice tone={c.status === 'failed' ? 'critical' : 'warning'} heading={c.status === 'failed' ? 'The last update did not complete' : 'This connection needs reconnecting'}><s-paragraph>{c.error}</s-paragraph></Notice>}
      {on && data}
      {on && !data && <Card><div className="rv-empty" style={{ padding: '28px 16px' }}>{c.provider} has no report of its own. Its data appears across the app: {c.dependentFeatures.join(', ').toLowerCase()}.</div></Card>}
      {!on && <Card><div className="rv-empty" style={{ padding: '28px 16px' }}><div className="rv-h3" style={{ color: '#303030' }}>{c.paused ? `${c.provider} is disabled` : `Connect ${c.provider} to see its data here`}</div><p style={{ margin: '6px auto 0', maxWidth: '60ch' }}>{c.paused ? 'Enable it on the Integrations page to see its data again.' : `Until then, ${c.dependentFeatures.join(', ').toLowerCase()} stay empty. Nothing is estimated in their place.`}</p></div></Card>}
      <ConnectDialog c={connect} onClose={() => setConnect(null)} />
      <SettingsDialog c={settings} onClose={() => setSettings(null)} />
    </Page>
  );
}

export function Integrations() {
  const { state } = useStore(); const { tab } = useParams(); const [connect, setConnect] = useState<Connection | null>(null); const [settingsId, setSettingsId] = useState<string | null>(null);
  const conns = state.connections; const current = conns.find((x) => x.id === tab);
  if (current) return <IntegrationData key={current.id} c={current} />;
  const order = SECTION_TABS.integrations.map((t) => t.id); const sorted = [...conns].sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
  const yours = sorted.filter((c) => !c.builtIn); const included = sorted.filter((c) => c.builtIn); const live = yours.filter((c) => c.status === 'connected').length;
  const open = (c: Connection) => setSettingsId(c.id);
  return (
    <Page heading="Integrations" description="The data sources Rankvora works from. Connect the ones you use, switch any of them off, and open Settings to adjust how each one is used.">
      <section className="rv-stack" aria-labelledby="int-yours">
        <div className="rv-row rv-between"><h2 id="int-yours" className="rv-h3">Your accounts</h2><span className="rv-muted">{live} of {yours.length} connected</span></div>
        <div className="rv-ints">{yours.map((c) => <IntegrationCard key={c.id} c={c} onConnect={setConnect} onSettings={open} />)}</div>
      </section>
      <section className="rv-stack" aria-labelledby="int-included">
        <div className="rv-row rv-between"><h2 id="int-included" className="rv-h3">Included with Rankvora</h2><span className="rv-muted">Always on. Nothing to connect.</span></div>
        <div className="rv-ints">{included.map((c) => <IntegrationCard key={c.id} c={c} onConnect={setConnect} onSettings={open} />)}</div>
      </section>
      <div className="rv-banner-soft">Connections are simulated in this preview. No sign-in window opens and no account is reached.</div>
      <ConnectDialog c={connect} onClose={() => setConnect(null)} />
      <SettingsDialog c={conns.find((c) => c.id === settingsId) ?? null} onClose={() => setSettingsId(null)} />
    </Page>
  );
}
