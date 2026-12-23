import { useEffect, useState } from 'react';
import { SRC } from '../../state/sources';
import { useParams, useSearchParams } from 'react-router-dom';
import { Dialog } from '../../components/Dialog';
import { ModelLogo } from '../../components/ModelLogo';
import { ListTable } from '../../components/table';
import { useStore } from '../../state/store';
import { Page, Card, StatTile, Pill, type Tone, Notice } from '../../components/viz';
import { LineChart } from '../../components/charts';
import { SECTION_TABS } from '../../routes';
import { InlineSkeleton } from '../../components/Skeleton';
import { fmtRelative, fmtNum } from '../../lib/format';
import type { Connection } from '../../state/types';
import { describeGoogleOutcome } from '../../data/google.repository';
import { isPendingReturn } from '../../data/googleReturn';
import { loadConnectableProperties, type ConnectableProperty } from '../../data/connectionProperties';
import { describeFailure } from '../../state/backendSync';
import { BusinessData, MerchantData } from './GoogleFeeds';

/** What a figure says when the server had no reading for it: the server's own sentence, never a 0. */
const NOT_READ = 'Not measured';

function GscData() {
  const { state } = useStore(); const sig = state.dashboardSignals?.searchTraffic; const traffic = sig?.status === 'ready' ? sig.data : null;
  const q = state.queries; const imps = q.reduce((a, x) => a + x.impressions, 0); const pos = imps ? q.reduce((a, x) => a + x.position * x.impressions, 0) / imps : null;
  const daily = traffic?.daily ?? [];
  return (
    <>
      <div className="rv-tiles">
        <StatTile icon="cursor" tone="info" label="Clicks (28 d)" href="/keywords/gsc" value={traffic ? traffic.clicks : null} spark={daily.length > 1 ? daily.map((x) => x.clicks) : undefined} delta={traffic?.changePercent ?? null} sub={traffic ? 'change in % vs previous 28 days' : sig?.status === 'unavailable' ? sig.message : NOT_READ} />
        <StatTile icon="view" tone="accent" label="Impressions (listed queries)" href="/keywords/gsc" value={q.length ? imps : null} sub={q.length ? `Across the ${fmtNum(q.length)} queries below` : NOT_READ} />
        <StatTile icon="sort" tone="warning" label="Average position (listed queries)" href="/keywords/gsc" value={pos === null ? null : +pos.toFixed(1)} sub={pos === null ? NOT_READ : 'Weighted by impressions'} />
      </div>
      {daily.length > 1 && <Card source={SRC.gsc} title="Search clicks per day" subtitle="Google Search Console, web search"><LineChart area title="Search clicks per day" xLabel="Day" yLabel="Clicks" height={230} series={[{ name: 'Clicks', points: daily.map((x) => ({ x: x.date, y: x.clicks })) }]} summary={traffic ? `${fmtNum(traffic.clicks)} clicks in ${traffic.days} days.` : ''} /></Card>}
      <Card source={SRC.gsc} title="Top queries" subtitle="As reported by Google Search Console." flush>
        <ListTable rows={q} getId={(x) => x.query} noun="queries" exportName="search-queries" search={(x) => x.query} placeholder="Search queries" emptyHeading="No queries yet" emptyBody="Google has not reported any queries for this property yet."
          columns={[
            { key: 'query', title: 'Query', listSlot: 'primary', render: (x) => x.query },
            { key: 'clicks', title: 'Clicks', format: 'numeric', render: (x) => fmtNum(x.clicks) },
            { key: 'imps', title: 'Impressions', format: 'numeric', render: (x) => fmtNum(x.impressions) },
            { key: 'pos', title: 'Position', format: 'numeric', render: (x) => x.position.toFixed(1) },
          ]} />
      </Card>
    </>
  );
}

function Ga4Data() {
  const { state } = useStore(); const d = state.analytics; const refSig = state.dashboardSignals?.aiReferrals; const ref = refSig?.status === 'ready' ? refSig.data : null;
  const sessions = d ? d.sessions : null; const engaged = d?.engagedSessions ?? 0; const purchases = d?.conversions ?? 0;
  return (
    <>
      <div className="rv-tiles">
        <StatTile icon="person" tone="info" label="Sessions (28 d)" value={sessions} sub={sessions === null ? NOT_READ : 'Google Analytics 4'} />
        <StatTile icon="heart" tone="accent" label="Engaged sessions" value={sessions ? Math.round((engaged / sessions) * 100) : null} unit={sessions ? '%' : undefined} sub={sessions ? fmtNum(engaged) : NOT_READ} />
        <StatTile icon="cart" tone="success" label="Key events" value={sessions === null ? null : purchases} sub={sessions === null ? NOT_READ : 'Conversions Google Analytics counts'} />
        <StatTile icon="wand" tone="warning" label="AI referral visits (28 d)" value={ref ? ref.sessions : null} sub={ref ? 'A minimum, not a full count' : refSig?.status === 'unavailable' ? refSig.message : NOT_READ} />
      </div>
    </>
  );
}

/** The connections that read through the one Google sign-in. */
const GOOGLE_IDS = ['gsc', 'ga4', 'gmc', 'gbp'];
/** What each one asks the merchant to choose, in the words the dialogs use. */
const CHOICE: Record<string, { noun: string; plural: string; product: string }> = {
  gsc: { noun: 'property', plural: 'properties', product: 'Search Console' },
  ga4: { noun: 'property', plural: 'properties', product: 'Google Analytics 4' },
  gmc: { noun: 'account', plural: 'accounts', product: 'Merchant Center' },
  gbp: { noun: 'location', plural: 'locations', product: 'Business Profile' },
};
/** A Google account is signed in but nothing has been chosen yet: these read nothing until one is. */
const needsProperty = (c: Connection) => GOOGLE_IDS.includes(c.id) && !!c.account && !c.property && c.status === 'skipped';
const stateOf = (c: Connection): [Tone, string] => (c.unavailable ? ['neutral', 'Not available yet'] : needsProperty(c) ? ['warning', `Choose ${/^[aeiou]/.test(CHOICE[c.id]?.noun ?? 'p') ? 'an' : 'a'} ${CHOICE[c.id]?.noun ?? 'property'}`] : c.builtIn ? ['info', 'Included'] : c.status === 'connected' ? ['success', 'Connected'] : c.paused ? ['neutral', 'Disabled'] : c.status === 'expired' ? ['warning', 'Needs reconnecting'] : c.status === 'failed' ? ['critical', 'Failed'] : ['neutral', 'Not connected']);
const needsConnect = (c: Connection) => !c.builtIn && !c.unavailable && c.status !== 'connected' && !c.paused;

/** What the signed-in Google account can read: null while asking, a message when Google refused. */
function useConnectableProperties(id: string, enabled: boolean) {
  const [options, setOptions] = useState<ConnectableProperty[] | null>(null); const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    loadConnectableProperties(id).then((list) => { if (active) setOptions(list); }).catch((e: unknown) => { if (active) setProblem(describeFailure(e)); });
    return () => { active = false; };
  }, [id, enabled]);
  return { options, problem };
}

/**
 * Connecting a real Google account (Search Console and Analytics share one grant).
 *  - No account yet: the merchant goes to Google's consent screen and comes back here (the outcome is read by the page).
 *  - Account signed in, no property chosen: the properties that account can read are loaded and one is saved.
 * Every outcome is reported by the store from the server's answer; nothing is claimed here.
 */
function LiveConnectDialog({ c, onClose }: { c: Connection; onClose: () => void }) {
  const { dispatch } = useStore();
  const picking = needsProperty(c); const { options, problem } = useConnectableProperties(c.id, picking); const [chosen, setProp] = useState('');
  const choice = CHOICE[c.id] ?? CHOICE.gsc!;
  const prop = chosen || options?.[0]?.id || '';
  const blocked = c.connectBlockedReason;
  const reconnect = c.status === 'expired' || c.status === 'failed';
  const confirm = () => { dispatch({ type: 'CONNECT', id: c.id, propertyId: picking ? prop : '' }); onClose(); };
  const footer = blocked
    ? <s-button variant="primary" onClick={onClose}>Close</s-button>
    : <><s-button onClick={onClose}>Cancel</s-button><s-button variant="primary" disabled={picking && !prop} onClick={confirm}>{picking ? `Use this ${choice.noun}` : 'Continue to Google'}</s-button></>;
  return (
    <Dialog open onClose={onClose} heading={picking ? `Choose ${choice.noun === 'account' || choice.noun === 'location' ? (choice.noun === 'account' ? 'an' : 'a') : 'a'} ${choice.noun}` : `${reconnect ? 'Reconnect' : 'Connect'} ${c.provider}`} footer={footer}>
      <p style={{ margin: 0 }}>{c.description}</p>
      {blocked ? <Notice tone="warning" heading="Not available on this server"><s-paragraph>{blocked}</s-paragraph></Notice>
        : picking ? (<>
          <p style={{ margin: 0 }} className="rv-muted">Signed in as {c.account}. Rankvora only reads from the {choice.noun} you choose. Nothing is changed there.</p>
          {problem ? <Notice tone="critical" heading={`Google did not list your ${choice.plural}`}><s-paragraph>{problem}</s-paragraph></Notice>
            : options === null ? <InlineSkeleton label={`Asking Google which ${choice.plural} this account can read`} />
              : options.length === 0 ? <Notice tone="warning" heading={`No ${choice.plural} found`}><s-paragraph>{c.account} has no {choice.product} {choice.noun} Rankvora can read. Add one in Google, or reconnect with another account.</s-paragraph></Notice>
                : <s-select label={choice.noun[0]!.toUpperCase() + choice.noun.slice(1)} value={prop} onChange={(e) => setProp(e.currentTarget.value)}>{options.map((p) => <s-option key={p.id} value={p.id}>{p.label}</s-option>)}</s-select>}
        </>)
          : c.id === 'gmc' || c.id === 'gbp'
            ? <p style={{ margin: 0 }} className="rv-muted">You will go to Google to sign in and allow access, then come back here to choose {choice.noun === 'account' ? 'an account' : 'a location'}. Google’s screen will say Rankvora can “manage” your {choice.product}: that is the only permission Google offers for it, and Rankvora only reads. It never changes anything there. It uses the same Google sign-in as Search Console and Analytics. Nothing is connected until Google confirms it.</p>
            : <p style={{ margin: 0 }} className="rv-muted">You will go to Google to sign in and allow read-only access, then come back here to choose a property. Search Console and Analytics use the same Google sign-in. Nothing is connected until Google confirms it.</p>}
    </Dialog>
  );
}

/** Opens the real Google connection dialog. */
function ConnectDialog({ c, onClose }: { c: Connection | null; onClose: () => void }) {
  return c ? <LiveConnectDialog key={c.id} c={c} onClose={onClose} /> : null;
}

const HAS_DATA = ['gsc', 'ga4', 'gmc', 'gbp'];

/**
 * Settings of one integration in a pop-up on the Integrations page: its connection, its options and Disconnect.
 * Nothing is saved until Save; the merchant never leaves the list.
 */
function SettingsDialog({ c, onClose }: { c: Connection | null; onClose: () => void }) {
  if (!c) return null;
  return <LiveSettingsBody key={c.id} c={c} onClose={onClose} />;
}
/**
 * Settings of a real connection. Only what the server can do is offered: which Google property is read, Sync now for the
 * store, and Disconnect. The per-integration option switches are not shown, because nothing stores them yet.
 */
function LiveSettingsBody({ c, onClose }: { c: Connection; onClose: () => void }) {
  const { state, dispatch } = useStore(); const [confirm, setConfirm] = useState(false); const [tone, label] = stateOf(c);
  const google = GOOGLE_IDS.includes(c.id); const on = c.status === 'connected'; const choice = CHOICE[c.id] ?? CHOICE.gsc!;
  const { options, problem } = useConnectableProperties(c.id, google && on); const [chosen, setProp] = useState<string | null>(null);
  const value = chosen ?? c.property ?? ''; const changed = chosen !== null && chosen !== c.property;
  if (confirm) return (
    <Dialog open onClose={onClose} heading={`Disconnect ${c.provider}?`} footer={<><s-button onClick={() => setConfirm(false)}>Back</s-button><s-button variant="primary" tone="critical" onClick={() => { dispatch({ type: 'DISCONNECT', id: c.id }); onClose(); }}>Disconnect</s-button></>}>
      <p style={{ margin: 0 }}>Rankvora stops reading from Google and removes the saved sign-in. {google ? 'Search Console, Analytics, Merchant Center and Business Profile share this sign-in, so all of them are disconnected. ' : ''}{c.dependentFeatures.join(', ')} will show no data until you connect again.</p>
    </Dialog>
  );
  return (
    <Dialog open onClose={onClose} wide heading={`${c.provider} settings`} footer={<>
      <span className="rv-dialog-note">{!c.builtIn && google && <s-button variant="tertiary" tone="critical" onClick={() => setConfirm(true)}>Disconnect</s-button>}{c.id === 'shopify' && <s-button variant="tertiary" icon="refresh" onClick={() => { dispatch({ type: 'SYNC_SHOPIFY' }); onClose(); }}>Sync now</s-button>}</span>
      <s-button onClick={onClose}>{google ? 'Cancel' : 'Close'}</s-button>{google && <s-button variant="primary" disabled={!changed} onClick={() => { dispatch({ type: 'CONNECT', id: c.id, propertyId: value }); onClose(); }}>Save {choice.noun}</s-button>}
    </>}>
      <div className="rv-int flat">
        <ModelLogo company={c.provider} size={44} />
        <div className="rv-col" style={{ gap: 4, minWidth: 0 }}>
          <span className="rv-row" style={{ gap: 8 }}><span className="rv-strong" style={{ fontSize: 14 }}>{c.provider}</span><Pill tone={tone}>{label}</Pill></span>
          <span className="rv-muted">{[c.account, c.property].filter(Boolean).join(' · ') || 'Included with Rankvora.'}{c.lastSync && on ? ` · updated ${fmtRelative(c.lastSync)}` : ''}</span>
          {c.id === 'shopify' && <span className="rv-muted">{state.store.myshopifyDomain}. Rankvora saves only the fixes and edits you confirm.</span>}
        </div>
      </div>
      <div className="rv-row" style={{ gap: 6 }}><span className="rv-muted" style={{ fontSize: 12 }}>Used for</span>{c.dependentFeatures.map((f) => <Pill key={f} tone={on ? 'info' : 'neutral'}>{f}</Pill>)}</div>
       {google && on && (problem ? <Notice tone="critical" heading={`Google did not list your ${choice.plural}`}><s-paragraph>{problem}</s-paragraph></Notice>
        : options === null ? <InlineSkeleton label={`Asking Google which ${choice.plural} this account can read`} />
          : <s-select label={choice.noun[0]!.toUpperCase() + choice.noun.slice(1)} value={value} details="Rankvora only reads from it. Nothing is changed there." onChange={(e) => setProp(e.currentTarget.value)}>{options.some((p) => p.id === value) ? null : <s-option value={value}>{value}</s-option>}{options.map((p) => <s-option key={p.id} value={p.id}>{p.label}</s-option>)}</s-select>)}
    </Dialog>
  );
}
/** One integration as its own card: mark, name, what it does, then the control that fits its state. */
function IntegrationCard({ c, onConnect, onSettings }: { c: Connection; onConnect: (c: Connection) => void; onSettings: (c: Connection) => void }) {
  const [tone, label] = stateOf(c); const on = c.status === 'connected';
  // In a connected store only what the server can do is offered: no enable switch, and Settings only where it has something real to change.
  const liveSettings = c.id === 'shopify' || GOOGLE_IDS.includes(c.id);
  return (
    <div className={`rv-int${on || c.builtIn ? '' : ' off'}`}>
      <ModelLogo company={c.provider} size={44} />
      <div className="rv-col" style={{ gap: 4, minWidth: 0 }}>
        <span className="rv-row" style={{ gap: 8 }}><span className="rv-strong" style={{ fontSize: 14 }}>{c.provider}</span><Pill tone={tone}>{label}</Pill></span>
        <span className="rv-muted">{c.description}</span>
        {c.account && !needsConnect(c) && <span className="rv-muted" style={{ fontSize: 12 }}>{c.property}{c.lastSync && on ? ` · updated ${fmtRelative(c.lastSync)}` : ''}{on && HAS_DATA.includes(c.id) ? <> · <s-link href={`/integrations/${c.id}`}>View data</s-link></> : null}</span>}
        {c.account && needsProperty(c) && <span className="rv-muted" style={{ fontSize: 12 }}>Signed in as {c.account}. Choose which {CHOICE[c.id]?.noun ?? 'property'} to read.</span>}
        {c.unavailable && <span className="rv-muted" style={{ fontSize: 12 }}>There is no way to connect this yet.</span>}
        {c.connectBlockedReason && needsConnect(c) && <span className="rv-muted" style={{ fontSize: 12 }}>{c.connectBlockedReason}</span>}
        {c.error && <span className="rv-t-critical" style={{ fontSize: 12 }}>{c.error}</span>}
      </div>
      <div className="rv-int-actions">
        {c.unavailable ? null : needsConnect(c) ? (c.connectBlockedReason ? null : <s-button variant="primary" onClick={() => onConnect(c)}>{needsProperty(c) ? `Choose ${CHOICE[c.id]?.noun ?? 'property'}` : c.status === 'expired' || c.status === 'failed' ? 'Reconnect' : 'Connect'}</s-button>) : (<>
          {liveSettings && <s-button icon="settings" onClick={() => onSettings(c)} accessibilityLabel={`${c.provider} settings`}>Settings</s-button>}
        </>)}
      </div>
    </div>
  );
}

/** Data an integration brings in. Opened from "View data"; its settings stay in the pop-up. */
function IntegrationData({ c }: { c: Connection }) {
  const [connect, setConnect] = useState<Connection | null>(null); const [settings, setSettings] = useState<Connection | null>(null);
  const on = c.status === 'connected'; const [tone, label] = stateOf(c);
  const settingsOffered = c.id === 'shopify' || GOOGLE_IDS.includes(c.id);
  const canConnect = needsConnect(c) && !c.connectBlockedReason;
  const data = c.id === 'gsc' ? <GscData /> : c.id === 'ga4' ? <Ga4Data /> : c.id === 'gmc' ? <MerchantData /> : c.id === 'gbp' ? <BusinessData /> : null;
  return (
    <Page heading={c.provider} description={c.description} actions={c.unavailable ? undefined : needsConnect(c) ? (canConnect ? <s-button variant="primary" onClick={() => setConnect(c)}>{needsProperty(c) ? `Choose ${CHOICE[c.id]?.noun ?? 'property'}` : 'Connect'}</s-button> : undefined) : settingsOffered ? <s-button icon="settings" onClick={() => setSettings(c)}>Settings</s-button> : undefined}>
      <div className="rv-row" style={{ gap: 8 }}><Pill tone={tone}>{label}</Pill>{c.account && !needsConnect(c) && <span className="rv-muted">{c.property}{c.lastSync && on ? ` · updated ${fmtRelative(c.lastSync)}` : ''}</span>}</div>
      {c.error && <Notice tone={c.status === 'failed' ? 'critical' : 'warning'} heading={c.status === 'failed' ? 'The last update did not complete' : 'This connection needs reconnecting'}><s-paragraph>{c.error}</s-paragraph></Notice>}
      {on && data}
      {on && !data && <Card><div className="rv-empty" style={{ padding: '28px 16px' }}>{c.provider} has no report of its own. Its data appears across the app: {c.dependentFeatures.join(', ')}.</div></Card>}
      {c.unavailable && <Card><div className="rv-empty" style={{ padding: '28px 16px' }}><div className="rv-h3" style={{ color: '#303030' }}>{c.provider} is not available yet</div><p style={{ margin: '6px auto 0', maxWidth: '60ch' }}>There is no way to connect it from Rankvora today, so nothing is shown here and nothing is estimated in its place.</p></div></Card>}
      {c.connectBlockedReason && needsConnect(c) && <Notice tone="warning" heading="Not available on this server"><s-paragraph>{c.connectBlockedReason}</s-paragraph></Notice>}
      {/* Not offered where the server cannot connect it: the notice above already says so. */}
      {!on && !c.unavailable && !(c.connectBlockedReason && needsConnect(c)) && <Card><div className="rv-empty" style={{ padding: '28px 16px' }}><div className="rv-h3" style={{ color: '#303030' }}>{c.paused ? `${c.provider} is disabled` : `Connect ${c.provider} to see its data here`}</div><p style={{ margin: '6px auto 0', maxWidth: '60ch' }}>{c.paused ? 'Enable it on the Integrations page to see its data again.' : `These stay empty until then: ${c.dependentFeatures.join(', ')}. Nothing is estimated in their place.`}</p></div></Card>}
      <ConnectDialog c={connect} onClose={() => setConnect(null)} />
      <SettingsDialog c={settings} onClose={() => setSettings(null)} />
    </Page>
  );
}

export function Integrations() {
  const { state } = useStore(); const { tab } = useParams(); const [connect, setConnect] = useState<Connection | null>(null); const [settingsId, setSettingsId] = useState<string | null>(null);
  const [params, setParams] = useSearchParams(); const [outcome, setOutcome] = useState<ReturnType<typeof describeGoogleOutcome>>(null);
  // Google sends the merchant back here with the result in the address. Read it once, then take it out of the address.
  useEffect(() => {
    // Left alone while the redirect is still waiting to be finished: the app reads the secret from this same address.
    if (!params.has('google') || isPendingReturn(params.toString())) return;
    setOutcome(describeGoogleOutcome(params.get('google'), params.get('reason')));
    const next = new URLSearchParams(params); next.delete('google'); next.delete('reason'); setParams(next, { replace: true });
  }, [params, setParams]);
  const conns = state.connections; const current = conns.find((x) => x.id === tab);
  if (current) return <IntegrationData key={current.id} c={current} />;
  const order = SECTION_TABS.integrations.map((t) => t.id); const sorted = [...conns].sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
  const yours = sorted.filter((c) => !c.builtIn); const included = sorted.filter((c) => c.builtIn); const connectable = yours.filter((c) => !c.unavailable); const live = connectable.filter((c) => c.status === 'connected').length;
  const open = (c: Connection) => setSettingsId(c.id);
  return (
    <Page heading="Integrations" description={'The data sources Rankvora works from. Connect the ones you use. Providers marked "Not available yet" cannot be connected from Rankvora today.'}>
      {outcome && <Notice tone={outcome.tone === 'error' ? 'critical' : outcome.tone === 'success' ? 'success' : 'info'} heading={outcome.tone === 'error' ? 'Google was not connected' : 'Google'}><s-paragraph>{outcome.message}</s-paragraph></Notice>}
      <section className="rv-stack" aria-labelledby="int-yours">
        <div className="rv-row rv-between"><h2 id="int-yours" className="rv-h3">Your accounts</h2><span className="rv-muted">{live} of {connectable.length} connected{connectable.length < yours.length ? `, ${yours.length - connectable.length} not available yet` : ''}</span></div>
        <div className="rv-ints">{yours.map((c) => <IntegrationCard key={c.id} c={c} onConnect={setConnect} onSettings={open} />)}</div>
      </section>
      <section className="rv-stack" aria-labelledby="int-included">
        <div className="rv-row rv-between"><h2 id="int-included" className="rv-h3">Included with Rankvora</h2><span className="rv-muted">Always on. Nothing to connect.</span></div>
        <div className="rv-ints">{included.map((c) => <IntegrationCard key={c.id} c={c} onConnect={setConnect} onSettings={open} />)}</div>
      </section>
      <ConnectDialog c={connect} onClose={() => setConnect(null)} />
      <SettingsDialog c={conns.find((c) => c.id === settingsId) ?? null} onClose={() => setSettingsId(null)} />
    </Page>
  );
}
