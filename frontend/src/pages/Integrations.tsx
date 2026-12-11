import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { AlertCircle, Check, CircleCheck, Cloud, Database, Link2, Plug, RefreshCw, ShieldCheck, TriangleAlert } from 'lucide-react';
import {
  fetchConnectorHealth,
  fetchIntegrations,
  overlayConnectorHealth,
  type ConnectorHealthMap,
  type HealthCheckedProvider,
  type IntegrationRecord,
} from '../data/integrations.repository';
import { isEmbedded } from '../lib/embedded';
import { isGoogleProvider } from '../data/googleHealth';
import { PAGESPEED_PROVIDER } from '../data/pagespeedHealth';
import {
  beginShopifyInstall,
  describeConnectOutcome,
  describeShopifyError,
  disconnectShopify,
  fetchShopifyStatus,
  normalizeShopDomain,
  syncShopifyStore,
  type ShopifyStatus,
} from '../data/shopify.repository';
import AppPage from '../components/polaris/AppPage';
import Banner from '../components/polaris/Banner';
import { Button, Drawer, StatusBadge } from '../components/workflows/WorkflowPrimitives';
import Panel from '../components/dashboard/Panel';
import StatTile from '../components/dashboard/StatTile';
import { cardClass } from '../components/dashboard/scoreTone';
import EmptyState from '../components/layout/EmptyState';
import GoogleSearchConsoleCard from '../components/integrations/GoogleSearchConsoleCard';
import GoogleAnalyticsCard from '../components/integrations/GoogleAnalyticsCard';
import PageSpeedCard from '../components/integrations/PageSpeedCard';
import { describeGoogleOutcome } from '../data/google.repository';
import { TextField } from '../components/polaris/fields';

type IntegrationStatus = IntegrationRecord['status'];

const statusTone: Record<IntegrationStatus, 'success' | 'warning' | 'neutral'> = { Connected: 'success', 'Needs Attention': 'warning', 'Not Connected': 'neutral' };
const iconMap: Record<string, typeof Cloud> = { Store: Database, Analytics: Cloud, Performance: ShieldCheck, 'AI / Discovery': Link2 };

interface PageNotice {
  tone: 'success' | 'error' | 'info';
  message: string;
}

const bannerTone: Record<PageNotice['tone'], 'success' | 'critical' | 'info'> = { success: 'success', error: 'critical', info: 'info' };

const PURPOSE = 'Connect the sources Rankvora AI reads, and see whether each one is working.';
/** The row of figures: one layout for the page and its skeleton. */
const tileRow = `${cardClass} grid grid-cols-2 gap-2 p-2.5 @2xl:grid-cols-4`;
const warningNote = 'rounded-lg border border-viz-high/25 bg-viz-high/10 px-2.5 py-2 text-[11.5px] leading-[1.45] text-surface-800';

/** "Sep 12, 4:05 PM" for a sync time. */
const syncTime = (iso: string) => new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

export default function Integrations() {
  // The catalogue as the API returned it. What renders is `records`, below, with each connector's
  // verdict applied — held apart so a health refresh never needs the catalogue re-read.
  const [baseRecords, setBaseRecords] = useState<IntegrationRecord[]>([]);
  const [connectorHealth, setConnectorHealth] = useState<ConnectorHealthMap>({});
  const [shopify, setShopify] = useState<ShopifyStatus | null>(null);
  const [loadState, setLoadState] = useState<'loading' | 'success' | 'error'>('loading');
  const [selected, setSelected] = useState<IntegrationRecord | null>(null);
  const [isAdding, setIsAdding] = useState(false);
  const [banner, setBanner] = useState<PageNotice | null>(null);
  const [busy, setBusy] = useState<'connecting' | 'syncing' | 'disconnecting' | null>(null);
  const [shopInput, setShopInput] = useState('');
  const [shopInputError, setShopInputError] = useState<string | null>(null);
  const [confirmingDisconnect, setConfirmingDisconnect] = useState(false);
  /**
   * Bumped when the Google grant is ended from the Search Console card. Analytics rides on the same
   * grant, so its card is remounted on it — otherwise it keeps showing a connection that is gone.
   */
  const [googleGrantEpoch, setGoogleGrantEpoch] = useState(0);
  const [searchParams, setSearchParams] = useSearchParams();

  const records = useMemo(() => overlayConnectorHealth(baseRecords, connectorHealth), [baseRecords, connectorHealth]);

  const load = useCallback(async () => {
    try {
      const [integrationRecords, shopifyStatus, health] = await Promise.all([
        fetchIntegrations(),
        fetchShopifyStatus(),
        // Never rejects — each connector's status settles on its own — so one endpoint that is
        // down cannot take the whole Integrations page down with it.
        fetchConnectorHealth(),
      ]);
      setBaseRecords(integrationRecords);
      setShopify(shopifyStatus);
      setConnectorHealth(health);
      setLoadState('success');
    } catch (error) {
      console.error('Failed to load integrations', error);
      setLoadState('error');
    }
  }, []);

  /** Re-reads only the verdicts. The connector cards call it after they touch their data source. */
  const refreshConnectorHealth = useCallback(async () => {
    setConnectorHealth(await fetchConnectorHealth());
  }, []);

  /**
   * The verdict for the connector open in the drawer, read live rather than from the record captured
   * when it was clicked — so a read finishing behind the drawer updates what the drawer says.
   */
  const selectedHealth = selected && (isGoogleProvider(selected.id) || selected.id === PAGESPEED_PROVIDER)
    ? connectorHealth[selected.id as HealthCheckedProvider]
    : undefined;

  useEffect(() => {
    load();
  }, [load]);

  // The OAuth callback redirects the browser back here with the outcome. Read it once, show it,
  // then strip it from the URL so a refresh does not replay a stale "connected" banner.
  useEffect(() => {
    // Both OAuth callbacks land here, each with its own parameter. Handled in one effect so the
    // `reason` key — which they share — is stripped exactly once however the merchant arrived.
    const shopifyOutcome = searchParams.get('shopify');
    const googleOutcome = searchParams.get('google');
    if (!shopifyOutcome && !googleOutcome) return;

    const described = shopifyOutcome
      ? describeConnectOutcome(shopifyOutcome, searchParams.get('reason'))
      : describeGoogleOutcome(googleOutcome, searchParams.get('reason'));
    if (described) setBanner(described);

    const next = new URLSearchParams(searchParams);
    next.delete('shopify');
    next.delete('google');
    next.delete('reason');
    setSearchParams(next, { replace: true });
  }, [searchParams, setSearchParams]);

  const groups = useMemo(() => [...new Set(records.map((record) => record.group))], [records]);
  const connected = records.filter((record) => record.status === 'Connected').length;
  const attention = records.filter((record) => record.status === 'Needs Attention').length;
  const availableCount = records.filter((record) => record.available).length;

  const startConnect = async () => {
    const shopDomain = normalizeShopDomain(shopInput);
    if (!shopDomain) {
      setShopInputError('Enter your store address, for example my-store.myshopify.com');
      return;
    }
    setShopInputError(null);
    setBusy('connecting');
    try {
      // Navigates away to Shopify's permission screen; nothing is connected until Shopify
      // redirects back and the backend verifies the signed callback.
      await beginShopifyInstall(shopDomain);
    } catch (error) {
      setBusy(null);
      setBanner({ tone: 'error', message: describeShopifyError(error) });
    }
  };

  const runSync = async () => {
    setBusy('syncing');
    setBanner(null);
    try {
      const summary = await syncShopifyStore();
      const partial = summary.truncated.length > 0 ? ` Scope limit reached for ${summary.truncated.join(', ')}.` : '';
      setBanner({
        tone: 'success',
        message:
          `Synced ${summary.products} products, ${summary.collections} collections, ` +
          `${summary.pages} pages and ${summary.articles} articles.${partial}`,
      });
      await load();
    } catch (error) {
      // A failed sync says so. It never leaves the previous success on screen.
      setBanner({ tone: 'error', message: describeShopifyError(error) });
      await load();
    } finally {
      setBusy(null);
    }
  };

  const runDisconnect = async () => {
    setBusy('disconnecting');
    try {
      setShopify(await disconnectShopify());
      setConfirmingDisconnect(false);
      setSelected(null);
      setBanner({ tone: 'info', message: 'Shopify disconnected. Audit history kept.' });
      await load();
    } catch (error) {
      setBanner({ tone: 'error', message: describeShopifyError(error) });
    } finally {
      setBusy(null);
    }
  };

  // Every state sits in the same page frame, so the title keeps its place while the list loads or
  // fails to load.
  if (loadState === 'loading') {
    return (
      <AppPage heading="Integrations" description={PURPOSE}>
        <div className="space-y-3" aria-busy="true" aria-label="Loading integrations">
          <span className="sr-only">Loading integrations…</span>
          <div className={tileRow}>
            {Array.from({ length: 4 }).map((_, i) => <div key={i} className="skeleton h-[72px] rounded-lg" />)}
          </div>
          {Array.from({ length: 2 }).map((_, i) => (
            <div key={i} className={`${cardClass} space-y-2.5 p-4`}>
              <div className="skeleton h-4 w-40" />
              <div className="skeleton h-20 w-full rounded-lg" />
            </div>
          ))}
        </div>
      </AppPage>
    );
  }

  if (loadState === 'error') {
    return (
      <AppPage heading="Integrations" description={PURPOSE}>
        <EmptyState icon={AlertCircle} tone="critical" title="Failed to load integrations">
          Please try again.
        </EmptyState>
      </AppPage>
    );
  }

  const comingSoon = records.length - availableCount;
  // In group order, so each group's sources stay together in the grid.
  const ordered = groups.flatMap((group) => records.filter((record) => record.group === group));

  return (
    <AppPage heading="Integrations" description={PURPOSE} primaryAction={{ label: 'Add integration', onClick: () => setIsAdding(true) }}>
      {banner && <BannerNotice banner={banner} onDismiss={() => setBanner(null)} />}

      <section className={tileRow} aria-label="Integration summary">
        <StatTile icon={CircleCheck} iconClass="bg-viz-good/10 text-viz-good-ink" label="Connected" value={connected} caption={`of ${records.length} listed`} />
        <StatTile icon={TriangleAlert} iconClass="bg-viz-high/10 text-viz-high-ink" label="Needs attention" value={attention} caption={attention > 0 ? 'Marked below' : 'None'} />
        <StatTile icon={Plug} iconClass="bg-brand-50 text-brand-700" label="Available" value={availableCount} caption={comingSoon > 0 ? `${comingSoon} more coming soon` : undefined} />
        <StatTile
          icon={RefreshCw}
          iconClass="bg-viz-low/10 text-viz-low-ink"
          label="Last Shopify sync"
          value={shopify?.lastSyncedAt ? syncTime(shopify.lastSyncedAt) : 'Never'}
          caption={shopify?.status === 'not_connected' ? 'Shopify is not connected' : shopify?.shopDomain ?? undefined}
        />
      </section>

      <ShopifyPanel
        status={shopify}
        busy={busy}
        shopInput={shopInput}
        shopInputError={shopInputError}
        onShopInputChange={(value) => { setShopInput(value); setShopInputError(null); }}
        onConnect={startConnect}
        onSync={runSync}
        onRequestDisconnect={() => setConfirmingDisconnect(true)}
      />

      {/* Their own panels beside Shopify's, not cards in the catalogue below. Both are real
          OAuth connectors with their own state — connect, choose a property, read live data,
          disconnect — and neither fits the short "View details" card the remaining providers
          use, which exists precisely because those have no connector behind them. They ride on the
          SAME Google grant, which is why Analytics is remounted when Search Console ends it.

          Each reports back after touching Google, so the catalogue card, the drawer and the counts
          above re-read that connector's verdict instead of keeping the one from page load.

          SIDE BY SIDE where the column is wide enough: they answer the two halves of one question —
          what brought people in, and what they did next — and they are read by comparing them.

          EQUAL HEIGHT, via the grid's default `stretch`: two cards that are read as a pair should
          read as a pair. */}
      <div className="grid gap-3 @3xl:grid-cols-2">
        <GoogleSearchConsoleCard
          onHealthChange={() => void refreshConnectorHealth()}
          onDisconnected={() => setGoogleGrantEpoch((epoch) => epoch + 1)}
        />
        <GoogleAnalyticsCard key={googleGrantEpoch} onHealthChange={() => void refreshConnectorHealth()} />
      </div>

      {/* Beside the other two rather than in the catalogue, and for the same reason: it is a
          real connector with its own state. It is NOT a Google OAuth connector though — PageSpeed
          Insights measures a public url and asks for no account — so it has no Connect action and
          is unaffected by the grant above. What it needs is a Shopify store, because the storefront
          is what it measures. */}
      <PageSpeedCard onHealthChange={() => void refreshConnectorHealth()} />

      <Panel title="All integrations" subtitle="What each source provides and whether it is connected.">
        {/* One card style, three across where there is room; cards in a row are one height. */}
        <div className="grid grid-cols-1 gap-2.5 px-4 pb-4 pt-3 @2xl:grid-cols-2 @4xl:grid-cols-3">
          {ordered.map((record) => {
            const GroupIcon = iconMap[record.group] ?? Database;
            const connectedRecord = record.status === 'Connected';
            return (
              <article key={record.id} className="flex min-w-0 flex-col rounded-lg border border-surface-200 p-3">
                <div className="flex items-start gap-2.5">
                  <span className="flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-lg bg-brand-50 text-brand-700" aria-hidden="true"><GroupIcon size={14} /></span>
                  <div className="min-w-0 flex-1">
                    <h3 className="text-[12.5px] font-semibold leading-snug text-surface-950">{record.name}</h3>
                    <p className="text-[10.5px] text-surface-500">{record.group}</p>
                  </div>
                  <span className="flex-shrink-0">
                    {record.available
                      // A Google connector carries its own verdict — "Not verified", "Choose a
                      // property" — which the three-way status cannot express.
                      ? <StatusBadge label={record.badge?.label ?? record.status} tone={record.badge?.tone ?? statusTone[record.status]} />
                      : <StatusBadge label="Coming soon" tone="neutral" />}
                  </span>
                </div>

                {record.notice && <p className={`mt-2 ${warningNote}`}>{record.notice}</p>}

                <div className="mt-2.5 border-t border-surface-200/70 pt-2">
                  <p className="text-[11px] text-surface-500">{connectedRecord ? 'Synced' : 'Connection'}</p>
                  <p className="mt-0.5 line-clamp-2 text-[12px] font-medium text-surface-800 [overflow-wrap:anywhere]" title={connectedRecord ? record.lastSynced : record.detail}>
                    {connectedRecord ? record.lastSynced : record.detail}
                  </p>
                </div>

                <div className="mt-2 flex flex-wrap gap-1">
                  {record.data.slice(0, 2).map((item) => <span key={item} className="rounded-md bg-surface-100 px-1.5 py-0.5 text-[10.5px] text-surface-600">{item}</span>)}
                </div>

                {/* mt-auto pins the action to the card's floor, so buttons share a baseline
                    across a row whatever each description ran to. */}
                <div className="mt-auto pt-2.5">
                  <div className="flex min-h-7 items-center">
                    {record.available
                      ? <Button variant="secondary" onClick={() => setSelected(record)}>View details</Button>
                      // No Connect action without a connector behind it. The previous build offered
                      // one for all six providers and "connected" them by writing a status column.
                      : <p className="text-[11.5px] text-surface-500">Not available yet.</p>}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      </Panel>

      <Drawer open={Boolean(selected)} title={selected?.name ?? ''} onClose={() => setSelected(null)}>
        {selected && (
          <div className="space-y-3">
            <div className="flex flex-wrap gap-2">
              <StatusBadge
                label={selectedHealth?.badge.label ?? selected.badge?.label ?? selected.status}
                tone={selectedHealth?.badge.tone ?? selected.badge?.tone ?? statusTone[selected.status]}
              />
              <StatusBadge label={selected.group} tone="neutral" />
            </div>

            {selectedHealth && <p className="text-[12px] leading-[1.45] text-surface-700">{selectedHealth.summary}</p>}

            <dl className="space-y-2 rounded-lg border border-surface-200 px-3 py-2.5">
              <div>
                <dt className="text-[11px] text-surface-500">Account / store</dt>
                <dd className="mt-0.5 text-[12px] font-semibold text-surface-900 [overflow-wrap:anywhere]">{selectedHealth?.account ?? selected.detail}</dd>
              </div>
              <div>
                <dt className="text-[11px] text-surface-500">Last read</dt>
                <dd className="mt-0.5 text-[12px] text-surface-700">{selected.lastSynced}</dd>
              </div>
            </dl>

            {/* The connector's own checks, in the order they have to be fixed — what is actually
                standing between this store and real data, rather than a list of what it could send. */}
            {selectedHealth ? (
              <div>
                <p className="text-[12px] font-semibold text-surface-900">Connection checks</p>
                <ul className="mt-1.5 space-y-1.5">
                  {selectedHealth.checks.map((check) => (
                    <li key={check.label} className="flex gap-2 text-[12px]">
                      {check.outcome === 'pass' ? (
                        <Check size={14} className="mt-px flex-shrink-0 text-viz-good-ink" aria-hidden="true" />
                      ) : check.outcome === 'fail' ? (
                        <AlertCircle size={14} className="mt-px flex-shrink-0 text-viz-critical-ink" aria-hidden="true" />
                      ) : (
                        <span aria-hidden="true" className="mt-1.5 h-1.5 w-1.5 flex-shrink-0 rounded-full bg-surface-300" />
                      )}
                      <span className="min-w-0">
                        <span className={`block font-semibold ${check.outcome === 'fail' ? 'text-viz-critical-ink' : 'text-surface-800'}`}>
                          {check.label}
                        </span>
                        <span className="block text-[11.5px] leading-[1.4] text-surface-500">{check.detail}</span>
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            ) : (
              <div>
                {/* "Data received" only where something was received: a green tick beside a connector
                    that has never been read claims data nobody sent. */}
                <p className="text-[12px] font-semibold text-surface-900">
                  {selected.lastSynced === 'Never synced' ? 'Data this connector provides' : 'Data received'}
                </p>
                <ul className="mt-1.5 space-y-1">
                  {selected.data.map((item) => (
                    <li key={item} className="flex gap-2 text-[12px] text-surface-700">
                      {selected.lastSynced === 'Never synced'
                        ? <span aria-hidden="true" className="mt-1.5 h-1.5 w-1.5 flex-shrink-0 rounded-full bg-surface-300" />
                        : <Check size={14} className="mt-px flex-shrink-0 text-viz-good-ink" aria-hidden="true" />}
                      {item}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {selected.id === 'shopify' && shopify?.scopes.length ? (
              <div>
                <p className="text-[12px] font-semibold text-surface-900">Permissions granted</p>
                <div className="mt-1.5 flex flex-wrap gap-1">
                  {shopify.scopes.map((scope) => <span key={scope} className="rounded-md bg-surface-100 px-1.5 py-0.5 font-mono text-[10.5px] text-surface-600">{scope}</span>)}
                </div>
              </div>
            ) : null}

            {selectedHealth?.nextStep && (
              <p className={warningNote}>
                {selectedHealth.nextStep}
              </p>
            )}

            {/* Only where it is true: Shopify and the health-checked connectors are available, each
                with a panel on this page. */}
            {selected.id !== 'shopify' && !selectedHealth && (
              <p className="text-[11px] leading-[1.4] text-surface-500">Not available yet.</p>
            )}
          </div>
        )}
      </Drawer>

      <Drawer open={isAdding} title="Add integration" onClose={() => setIsAdding(false)}>
        <div className="space-y-2">
          {records.filter((record) => record.available && record.status === 'Not Connected').map((record) => (
            <button
              key={record.id}
              onClick={() => { setIsAdding(false); setSelected(null); document.getElementById('shopify-panel')?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }}
              className="flex w-full items-center gap-2.5 rounded-lg border border-surface-200 p-2.5 text-left transition hover:border-surface-300 hover:bg-surface-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
            >
              <span className="flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-lg bg-brand-50 text-brand-700" aria-hidden="true"><Database size={14} /></span>
              <span className="min-w-0 flex-1 text-[12.5px] font-semibold text-surface-900">{record.name}</span>
              <span aria-hidden="true" className="text-surface-400">&#8250;</span>
            </button>
          ))}
          {!records.some((record) => record.available && record.status === 'Not Connected') && (
            <div className="rounded-lg border border-surface-200 px-2.5 py-2 text-[11.5px] leading-[1.4] text-surface-500">
              Every available connector is set up.
            </div>
          )}
        </div>
      </Drawer>

      <Drawer open={confirmingDisconnect} title="Disconnect Shopify?" onClose={() => setConfirmingDisconnect(false)}>
        <div className="space-y-2">
          <p className="text-[12.5px] leading-[1.45] text-surface-700">
            Rankvora AI will delete its Shopify credentials and stop reading
            <span className="font-semibold text-surface-900"> {shopify?.shopDomain}</span>. No new audits until you reconnect; past audits are kept.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button variant="danger" onClick={runDisconnect} disabled={busy === 'disconnecting'}>
              {busy === 'disconnecting' ? 'Disconnecting…' : 'Yes, disconnect'}
            </Button>
            <Button variant="secondary" onClick={() => setConfirmingDisconnect(false)}>Cancel</Button>
          </div>
        </div>
      </Drawer>
    </AppPage>
  );
}

function BannerNotice({ banner, onDismiss }: { banner: PageNotice; onDismiss: () => void }) {
  // Keyed by the message, so a new message is a new banner and never a closed one re-labelled.
  return (
    <Banner key={banner.message} tone={bannerTone[banner.tone]} onDismiss={onDismiss}>
      <s-text>{banner.message}</s-text>
    </Banner>
  );
}

interface ShopifyPanelProps {
  status: ShopifyStatus | null;
  busy: 'connecting' | 'syncing' | 'disconnecting' | null;
  shopInput: string;
  shopInputError: string | null;
  onShopInputChange: (value: string) => void;
  onConnect: () => void;
  onSync: () => void;
  onRequestDisconnect: () => void;
}

/**
 * The one connector with a real backend. Every value shown here comes from GET /shopify/status —
 * the page has no local notion of "connected", so it cannot display a connection that does not
 * exist, or a sync time for a sync that never ran.
 */
function ShopifyPanel({ status, busy, shopInput, shopInputError, onShopInputChange, onConnect, onSync, onRequestDisconnect }: ShopifyPanelProps) {
  if (!status) return null;

  const summary = status.lastSyncSummary;

  return (
    // The wrapper is what "Add integration" scrolls to.
    <div id="shopify-panel" className="scroll-mt-6">
      <Panel
        title="Shopify"
        subtitle="The store Rankvora AI audits."
        actions={
          <StatusBadge
            label={
              status.status === 'connected' ? 'Connected'
                : status.status === 'reauthorization_required' ? 'Reauthorization required'
                : status.status === 'error' ? 'Sync failed'
                : 'Not connected'
            }
            tone={status.status === 'connected' ? 'success' : status.status === 'not_connected' ? 'neutral' : 'warning'}
          />
        }
      >
        <div className="space-y-2.5 px-4 pb-4 pt-3">
          {!status.configured && (
            <p className={warningNote}>
              Shopify is not configured on this server. An administrator must add the app credentials.
            </p>
          )}

          {status.status === 'not_connected' && isEmbedded() ? (
            // Inside the Shopify admin the store is connected by opening the app — Shopify identifies it —
            // so there is no address to type, and asking for one is not allowed: installation and sign-in
            // must start from a Shopify surface. Reloading opens the app for the shop again.
            <div className="max-w-lg">
              <p className="text-[11.5px] leading-[1.45] text-surface-500">
                Reload to reconnect this store.
              </p>
              <div className="mt-2">
                <Button onClick={() => window.location.reload()}>Reload</Button>
              </div>
            </div>
          ) : status.status === 'not_connected' ? (
            <div className="max-w-lg">
              {/* oxlint-disable-next-line jsx-a11y/no-static-element-interactions -- Enter inside the text field submits the form */}
              <div className="flex flex-wrap items-end gap-2" onKeyDown={(event) => { if (event.key === 'Enter') onConnect(); }}>
                <div className="min-w-0 flex-1 basis-64">
                  <TextField
                    id="shop-domain"
                    label="Your Shopify store address"
                    value={shopInput}
                    onChange={onShopInputChange}
                    placeholder="my-store.myshopify.com"
                    error={shopInputError ?? undefined}
                    disabled={!status.configured || busy === 'connecting'}
                  />
                </div>
                <Button onClick={onConnect} disabled={!status.configured || busy === 'connecting'}>
                  {busy === 'connecting' ? 'Opening Shopify…' : 'Connect Shopify'}
                </Button>
              </div>
              {/* The address only tells Shopify which admin to open. Approval happens in Shopify's own
                  UI, and only its signed callback creates a connection here. */}
              <p className="mt-1.5 text-[11px] leading-[1.4] text-surface-500">
                You approve the permissions in Shopify before anything connects.
              </p>
            </div>
          ) : (
            <>
              <div className="grid gap-2 @md:grid-cols-3">
                <Field label="Store" value={status.shopDomain ?? '—'} />
                <Field label="Connected since" value={status.installedAt ? new Date(status.installedAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '—'} />
                <Field label="Last synced" value={status.lastSyncedAt ? syncTime(status.lastSyncedAt) : 'Never synced'} />
              </div>

              {status.status === 'reauthorization_required' && (
                <p className={warningNote}>
                  Shopify authorization expired. Reconnect to resume audits.
                </p>
              )}
              {status.lastSyncError && (
                <p className="rounded-lg border border-viz-critical/25 bg-viz-critical/10 px-2.5 py-2 text-[11.5px] leading-[1.45] text-viz-critical-ink">{status.lastSyncError}</p>
              )}

              {summary ? (
                <div>
                  <p className="text-[12px] font-semibold text-surface-900">Store data</p>
                  <div className="mt-1.5 grid grid-cols-2 gap-2 @md:grid-cols-5">
                    <Field label="Products" value={String(summary.products)} />
                    <Field label="Collections" value={String(summary.collections)} />
                    <Field label="Pages" value={String(summary.pages)} />
                    <Field label="Articles" value={String(summary.articles)} />
                    <Field label="Policies" value={String(summary.policies)} />
                  </div>
                  {summary.truncated.length > 0 && (
                    <p className="mt-2 text-[11.5px] leading-[1.4] text-viz-high-ink">
                      Scope limit reached for {summary.truncated.join(', ')} — counts are partial.
                    </p>
                  )}
                  {summary.unavailable.length > 0 && (
                    <p className="mt-2 text-[11.5px] leading-[1.4] text-surface-500">Could not read: {summary.unavailable.join(', ')}.</p>
                  )}
                </div>
              ) : (
                <p className="rounded-lg border border-surface-200 px-2.5 py-2 text-[11.5px] leading-[1.4] text-surface-500">
                  No data yet. Run a sync.
                </p>
              )}

              <div className="flex flex-wrap gap-2">
                <Button onClick={onSync} disabled={busy === 'syncing' || status.status === 'reauthorization_required'}>
                  {busy === 'syncing' ? 'Syncing…' : 'Sync now'}
                </Button>
                {status.storeUrl && (
                  <Button variant="secondary" href={status.storeUrl} newTab>View store</Button>
                )}
                {/* Not inside the Shopify admin: there the store is removed by uninstalling the app from
                    Shopify, and a Disconnect here would only be undone the next time the app opens. */}
                {!isEmbedded() && <Button variant="danger" onClick={onRequestDisconnect}>Disconnect</Button>}
              </div>
            </>
          )}
        </div>
      </Panel>
    </div>
  );
}

function Field({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0 rounded-lg border border-surface-200 px-2.5 py-2">
      <p className="text-[11px] font-medium text-surface-600">{label}</p>
      <p className="mt-0.5 truncate text-[13px] font-semibold tabular-nums text-surface-950" title={value}>{value}</p>
    </div>
  );
}
