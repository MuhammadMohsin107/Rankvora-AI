import { useStore } from '../../state/store';
import { SRC } from '../../state/sources';
import { ModelLogo } from '../../components/ModelLogo';
import { companyOf } from '../../fixtures/crawlers';
import { findings } from '../../state/selectors';
import { Card, StatTile, Pill, Meter, type Tone } from '../../components/viz';
import { ListTable } from '../../components/table';
import { FindingsList } from './shared';
import { fmtDate, fmtNum, daysAgo } from '../../fixtures/util';

const MENTIONS: { source: string; kind: string; about: string; tone: 'Positive' | 'Neutral' | 'Negative'; linked: boolean; age: number }[] = [
  { source: 'apartment-therapy-like.test', kind: 'Roundup', about: 'Best dining tables for small apartments', tone: 'Positive', linked: false, age: 6 },
  { source: 'reddit-thread-furniture', kind: 'Forum', about: 'Thread: solid wood furniture that lasts', tone: 'Positive', linked: false, age: 9 },
  { source: 'brooklyn-design-weekly.test', kind: 'Press', about: 'Feature on the Brooklyn showroom', tone: 'Positive', linked: true, age: 4 },
  { source: 'trusted-reviews-like.test', kind: 'Review site', about: 'Mercer Linen Sofa review, 4.6 of 5', tone: 'Positive', linked: true, age: 21 },
  { source: 'design-roundup.test', kind: 'Roundup', about: 'Ten American furniture makers', tone: 'Neutral', linked: false, age: 33 },
  { source: 'slow-home-podcast.test', kind: 'Podcast notes', about: 'Episode on repairable furniture', tone: 'Positive', linked: false, age: 40 },
  { source: 'consumer-forum.test', kind: 'Forum', about: 'Complaint about a delayed delivery', tone: 'Negative', linked: false, age: 52 },
  { source: 'nyc-gift-guide.test', kind: 'Gift guide', about: 'Harbor Cotton Throw in a holiday list', tone: 'Positive', linked: false, age: 58 },
  { source: 'made-in-america-list.test', kind: 'Directory', about: 'Listing under American-made furniture', tone: 'Neutral', linked: true, age: 120 },
];
const VOICE: [string, number][] = [['Northline Home', 40], ['oakandlinen.test', 71], ['hearthfurniture.test', 96], ['smallspace-living.test', 28], ['brooklyn-woodworks.test', 17]];

/** GEO: what the rest of the web says about the brand. */
export function Mentions() {
  const { state, isLive } = useStore();
  if (isLive) return (
    <>
      <Card source={SRC.mentions} title="Brand mentions around the web" subtitle="Reviews, press, forums and lists that name your brand">
        <div className="rv-empty">Mentions on other websites are not measured yet. Rankvora does not read the rest of the web for your brand, so it shows no counts, no competitors and no list of sources here. Nothing on this tab is an estimate.</div>
      </Card>
      <Card source={SRC.mentions} title="Mention findings"><FindingsList items={findings(state, { subArea: 'brand-mentions' })} /></Card>
    </>
  );
  const toneOf: Record<string, Tone> = { Positive: 'success', Neutral: 'neutral', Negative: 'critical' }; const max = Math.max(...VOICE.map((v) => v[1]));
  return (
    <>
      <div className="rv-tiles">
        <StatTile icon="globe" tone="info" label="Independent mentions (90 d)" value={40} sub="Reviews, press, forums and lists" />
        <StatTile icon="heart" tone="success" label="Positive" value={MENTIONS.filter((m) => m.tone === 'Positive').length} valueTone="success" sub={`of the ${MENTIONS.length} most recent`} />
        <StatTile icon="link" tone="warning" label="Without a link to you" value={MENTIONS.filter((m) => !m.linked).length} />
        <StatTile icon="alert-triangle" tone="critical" label="Negative" value={MENTIONS.filter((m) => m.tone === 'Negative').length} />
      </div>
      <div className="rv-grid rv-split">
        <Card source={SRC.mentions} title="Recent mentions" subtitle="Where the brand was written about by someone else" flush>
          <ListTable rows={MENTIONS} getId={(m) => m.source} noun="mentions" exportName="brand-mentions" search={(m) => `${m.source} ${m.about} ${m.kind}`} placeholder="Search mentions" pageSize={8}
            columns={[
              { key: 'source', title: 'Source', listSlot: 'primary', render: (m) => m.source },
              { key: 'kind', title: 'Type', listSlot: 'kicker', render: (m) => m.kind },
              { key: 'about', title: 'What it says', listSlot: 'secondary', render: (m) => m.about },
              { key: 'tone', title: 'Tone', listSlot: 'inline', text: (m) => m.tone, render: (m) => <Pill tone={toneOf[m.tone]}>{m.tone}</Pill> },
              { key: 'linked', title: 'Links to you', listSlot: 'inline', text: (m) => (m.linked ? 'Yes' : 'No'), render: (m) => <s-badge tone={m.linked ? 'success' : 'neutral'}>{m.linked ? 'Yes' : 'No'}</s-badge> },
              { key: 'date', title: 'Seen', listSlot: 'labeled', render: (m) => fmtDate(daysAgo(m.age)) },
            ]} />
        </Card>
        <Card source={SRC.mentions} title="Share of mentions" subtitle="Independent mentions in the last 90 days, you and your competitors"><div className="rv-meters">{VOICE.map(([name, v]) => <Meter key={name} label={name} value={v} max={max} tone={name === state.store.name ? 'info' : 'neutral'} suffix={fmtNum(v)} />)}</div><p className="rv-muted" style={{ margin: '12px 0 0', fontSize: 12 }}>Mention counts and competitor names are fictional demo data.</p></Card>
      </div>
      <Card source={SRC.mentions} title="Mention findings"><FindingsList items={findings(state, { subArea: 'brand-mentions' })} /></Card>
    </>
  );
}

/** Share of voice, cited sources and wrong facts across every recorded assistant answer. */
export function AnswerQuality() {
  const { state, isLive } = useStore(); const obs = state.prompts.flatMap((p) => p.observations);
  if (!obs.length) return null;
  const brand = obs.filter((o) => o.brandMentioned).length; const comps = new Map<string, number>(); obs.forEach((o) => o.competitors.forEach((c) => comps.set(c, (comps.get(c) ?? 0) + 1)));
  const top = [...comps.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4); const max = Math.max(brand, ...top.map((t) => t[1]), 1);
  const cited = new Map<string, number>(); obs.forEach((o) => o.citedUrls.forEach((u) => { const host = u.replace(/^https?:\/\//, '').split('/')[0]; cited.set(host, (cited.get(host) ?? 0) + 1); }));
  const wrong = state.results.find((r) => r.issueId === 'facts-wrong-in-answers');
  return (
    <div className="rv-grid rv-g3">
      <Card source={SRC.ai} title="Share of voice" subtitle={`Across ${obs.length} recorded answers`}><div className="rv-meters"><Meter label={state.store.name} value={brand} max={max} tone="info" suffix={`${brand} answers`} />{top.map(([c, v]) => <Meter key={c} label={c} value={v} max={max} tone="neutral" suffix={`${v} answers`} />)}</div></Card>
      <Card source={SRC.ai} title="Most cited sources" subtitle="Sites assistants point to for your questions">{isLive && cited.size === 0 ? <div className="rv-empty">The recorded answers do not include the pages assistants cited, so no sources are listed.</div> : <ul className="rv-list">{[...cited.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([h, v]) => <li key={h}><span>{h}</span><Pill tone={h.includes(state.store.domain) ? 'success' : 'neutral'}>{v} citation{v === 1 ? '' : 's'}</Pill></li>)}</ul>}</Card>
      <Card source={`${SRC.ai}, compared with your Shopify data`} title="What assistants got wrong" subtitle="Answers that state a fact your store contradicts" actions={<s-link href="/ai/products">Conflicting facts</s-link>}>{isLive ? <div className="rv-empty">Not measured. Rankvora does not compare what assistants said with the facts in your store yet, so it lists no wrong answers.</div> : <ul className="rv-list">{(wrong?.status === 'open' ? [['Perplexity', 'Hudson Oak Dining Table is 72 in wide', 'Your metafield says 78 in'], ['Gemini', 'Returns accepted within 14 days', 'Your policy says 30 days']] : []).map(([who, said, truth]) => <li key={said} style={{ alignItems: 'flex-start' }}><span className="rv-col" style={{ gap: 2 }}><span className="rv-strong">{who}: “{said}”</span><span className="rv-muted" style={{ fontSize: 12 }}>{truth}</span></span><Pill tone="critical">Wrong</Pill></li>)}{wrong?.status !== 'open' && <li><span className="rv-muted">No wrong facts found in the recorded answers.</span></li>}</ul>}</Card>
    </div>
  );
}

const VISITS: { bot: string; pages: number; last: number; top: string; status: number }[] = [
  { bot: 'OAI-SearchBot', pages: 412, last: 0.2, top: '/products/hudson-oak-dining-table', status: 200 }, { bot: 'GPTBot', pages: 388, last: 0.6, top: '/collections/living-room', status: 200 },
  { bot: 'PerplexityBot', pages: 176, last: 1.1, top: '/blogs/journal/oak-vs-walnut-which-wood-is-right-for-your-home', status: 200 }, { bot: 'ClaudeBot', pages: 143, last: 0.9, top: '/pages/shipping', status: 200 },
  { bot: 'Bingbot', pages: 1260, last: 0.1, top: '/', status: 200 }, { bot: 'Google-Extended', pages: 0, last: 0, top: 'Uses Googlebot’s crawl', status: 0 }, { bot: 'CCBot', pages: 22, last: 3.4, top: '/robots.txt', status: 403 },
];
export function CrawlerVisits() {
  return (
    <Card source={SRC.requests} title="AI crawler visits" subtitle="Requests from each crawler in the last 7 days, from your storefront logs" flush>
      <ListTable rows={VISITS} getId={(v) => v.bot} noun="crawlers" exportName="ai-crawler-visits" columns={[
        { key: 'bot', title: 'Crawler', listSlot: 'primary', text: (v) => v.bot, render: (v) => <span className="rv-res"><ModelLogo company={companyOf(v.bot)} size={24} /><span>{v.bot}</span></span> },
        { key: 'pages', title: 'Pages fetched', format: 'numeric', render: (v) => fmtNum(v.pages) },
        { key: 'top', title: 'Most fetched', listSlot: 'secondary', render: (v) => v.top },
        { key: 'last', title: 'Last visit', listSlot: 'labeled', render: (v) => (v.pages ? fmtDate(daysAgo(v.last), { month: 'short', day: 'numeric', hour: 'numeric' }) : '—') },
        { key: 'status', title: 'Response', listSlot: 'inline', text: (v) => String(v.status || ''), render: (v) => (v.status ? <s-badge tone={v.status === 200 ? 'success' : 'warning'}>HTTP {v.status}</s-badge> : '—') },
      ]} />
    </Card>
  );
}

export function FeedStatus() {
  const { state, isLive } = useStore(); const gmc = state.connections.find((c) => c.id === 'gmc'); const n = state.products.length;
  return (
    <Card source={SRC.gmc} title="Product feed" subtitle="Google Merchant Center: what Shopping and AI shopping surfaces receive" actions={<Pill tone={gmc?.status === 'connected' ? 'success' : 'neutral'}>{gmc?.status === 'connected' ? 'Connected' : 'Not connected'}</Pill>}>
      {isLive ? <div className="rv-empty">{gmc?.status === 'connected' ? 'Merchant Center is connected, but Rankvora does not read product approvals from it yet, so no counts are shown.' : 'Merchant Center is not connected. Rankvora does not read product approvals from it yet, so no counts are shown.'}</div> : gmc?.status === 'connected' ? <div className="rv-meters"><Meter label="Approved" value={n - 31} max={n} tone="success" suffix={`${n - 31} of ${n}`} /><Meter label="Limited: missing GTIN or category" value={24} max={n} tone="warning" suffix="24" /><Meter label="Disapproved: price or stock mismatch" value={7} max={n} tone="critical" suffix="7" /></div> : <div className="rv-empty">Connect Merchant Center to see which products are approved, limited or disapproved in your feed.<div style={{ marginTop: 12 }}><s-button href="/integrations/gmc">Connect Merchant Center</s-button></div></div>}
    </Card>
  );
}

export function BrandFacts() {
  const { state, isLive } = useStore(); const s = state.onboarding.setup;
  if (isLive) {
    const given: [string, string][] = [['Brand name', s.brandName || state.store.name || 'Not set'], ['Description', s.brandDescription || 'Not set'], ['Official profiles', s.socialProfiles.join(', ') || 'None chosen'], ['Showroom addresses', s.locations.join(', ') || 'None given']];
    return (
      <Card source="Your setup answers" title="Brand facts" subtitle="What you told Rankvora about the brand. Rankvora has not compared these with your storefront, markup or public profiles yet." actions={<s-button href="/onboarding/store">Edit in Setup</s-button>}>
        <ul className="rv-list">{given.map(([fact, value]) => <li key={fact}><span className="rv-strong">{fact}: <span style={{ fontWeight: 450 }}>{value}</span></span></li>)}</ul>
      </Card>
    );
  }
  const rows: [string, string, 'ok' | 'differs' | 'missing', string][] = [
    ['Brand name', s.brandName || state.store.name, 'ok', 'Same in titles, Organization markup and llms.txt'],
    ['Description', s.brandDescription || 'Not set', s.brandDescription ? 'differs' : 'missing', s.brandDescription ? 'Homepage meta description uses different wording' : 'Add a one-line description in Setup'],
    ['Official profiles', s.socialProfiles.join(', ') || 'None chosen', s.socialProfiles.length ? 'differs' : 'missing', s.socialProfiles.length ? 'Not yet listed as sameAs in Organization markup' : 'Choose your profiles in Setup'],
    ['Showroom addresses', s.locations.join(', ') || 'Online only', s.locations.length ? 'differs' : 'ok', s.locations.length ? 'Two listings show a different address or phone' : 'Nothing to check'],
    ['Return window', '30 days', 'ok', 'Same on the policy page and product pages'],
  ];
  return (
    <Card source={'Shopify, Google Business Profile and your public profiles'} title="Brand facts" subtitle="The same check for the brand itself: one name, one description, one set of profiles and addresses everywhere" actions={<s-button href="/onboarding/store">Edit in Setup</s-button>}>
      <ul className="rv-list">{rows.map(([fact, value, st, note]) => <li key={fact} style={{ alignItems: 'flex-start' }}><span className="rv-col" style={{ gap: 2 }}><span className="rv-strong">{fact}: <span style={{ fontWeight: 450 }}>{value}</span></span><span className="rv-muted" style={{ fontSize: 12 }}>{note}</span></span><Pill tone={st === 'ok' ? 'success' : st === 'differs' ? 'warning' : 'caution'}>{st === 'ok' ? 'Consistent' : st === 'differs' ? 'Differs' : 'Missing'}</Pill></li>)}</ul>
    </Card>
  );
}
