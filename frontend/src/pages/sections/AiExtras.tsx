import { useStore } from '../../state/store';
import { SRC } from '../../state/sources';
import { findings } from '../../state/selectors';
import { Card, Pill, Meter } from '../../components/viz';
import { FindingsList } from './shared';

/** GEO: what the rest of the web says about the brand. */
export function Mentions() {
  const { state } = useStore();
  return (
    <>
      <Card source={SRC.mentions} title="Brand mentions around the web" subtitle="Reviews, press, forums and lists that name your brand">
        <div className="rv-empty">Mentions on other websites are not measured yet. Rankvora does not read the rest of the web for your brand, so it shows no counts, no competitors and no list of sources here. Nothing on this tab is an estimate.</div>
      </Card>
      <Card source={SRC.mentions} title="Mention findings"><FindingsList items={findings(state, { subArea: 'brand-mentions' })} /></Card>
    </>
  );
}

/** Share of voice, cited sources and wrong facts across every recorded assistant answer. */
export function AnswerQuality() {
  const { state } = useStore(); const obs = state.prompts.flatMap((p) => p.observations);
  if (!obs.length) return null;
  const brand = obs.filter((o) => o.brandMentioned).length; const comps = new Map<string, number>(); obs.forEach((o) => o.competitors.forEach((c) => comps.set(c, (comps.get(c) ?? 0) + 1)));
  const top = [...comps.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4); const max = Math.max(brand, ...top.map((t) => t[1]), 1);
  const cited = new Map<string, number>(); obs.forEach((o) => o.citedUrls.forEach((u) => { const host = u.replace(/^https?:\/\//, '').split('/')[0]; cited.set(host, (cited.get(host) ?? 0) + 1); }));
  return (
    <div className="rv-grid rv-g3">
      <Card source={SRC.ai} title="Share of voice" subtitle={`Across ${obs.length} recorded answers`}><div className="rv-meters"><Meter label={state.store.name} value={brand} max={max} tone="info" suffix={`${brand} answers`} />{top.map(([c, v]) => <Meter key={c} label={c} value={v} max={max} tone="neutral" suffix={`${v} answers`} />)}</div></Card>
      <Card source={SRC.ai} title="Most cited sources" subtitle="Sites assistants point to for your questions">{cited.size === 0 ? <div className="rv-empty">The recorded answers do not include the pages assistants cited, so no sources are listed.</div> : <ul className="rv-list">{[...cited.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([h, v]) => <li key={h}><span>{h}</span><Pill tone={h.includes(state.store.domain) ? 'success' : 'neutral'}>{v} citation{v === 1 ? '' : 's'}</Pill></li>)}</ul>}</Card>
      <Card source={`${SRC.ai}, compared with your Shopify data`} title="What assistants got wrong" subtitle="Answers that state a fact your store contradicts" actions={<s-link href="/ai/products">Conflicting facts</s-link>}><div className="rv-empty">Not measured. Rankvora does not compare what assistants said with the facts in your store yet, so it lists no wrong answers.</div></Card>
    </div>
  );
}

export function FeedStatus() {
  const { state } = useStore(); const gmc = state.connections.find((c) => c.id === 'gmc');
  return (
    <Card source={SRC.gmc} title="Product feed" subtitle="Google Merchant Center: what Shopping and AI shopping surfaces receive" actions={<Pill tone={gmc?.status === 'connected' ? 'success' : 'neutral'}>{gmc?.status === 'connected' ? 'Connected' : 'Not connected'}</Pill>}>
      <div className="rv-empty">{gmc?.status === 'connected' ? 'Merchant Center is connected, but Rankvora does not read product approvals from it yet, so no counts are shown.' : 'Merchant Center is not connected. Rankvora does not read product approvals from it yet, so no counts are shown.'}</div>
    </Card>
  );
}

export function BrandFacts() {
  const { state } = useStore(); const s = state.onboarding.setup;
  const given: [string, string][] = [['Brand name', s.brandName || state.store.name || 'Not set'], ['Description', s.brandDescription || 'Not set'], ['Official profiles', s.socialProfiles.join(', ') || 'None chosen'], ['Showroom addresses', s.locations.join(', ') || 'None given']];
  return (
    <Card source="Your setup answers" title="Brand facts" subtitle="What you told Rankvora about the brand. Rankvora has not compared these with your storefront, markup or public profiles yet." actions={<s-button href="/onboarding/store">Edit in Setup</s-button>}>
      <ul className="rv-list">{given.map(([fact, value]) => <li key={fact}><span className="rv-strong">{fact}: <span style={{ fontWeight: 450 }}>{value}</span></span></li>)}</ul>
    </Card>
  );
}
