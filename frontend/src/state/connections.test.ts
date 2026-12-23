import { afterEach, describe, expect, it, vi } from 'vitest';
import { applyConnections, backendActionFor, connectionIdFor, createEmptyLiveState, mapConnectionProvider } from './backendSync';
import { integrationCatalog } from '../data/integrationCatalog';
import type { IntegrationRecord } from '../data/integrations.repository';
import * as googleRepo from '../data/google.repository';
import * as analyticsRepo from '../data/analytics.repository';
import * as merchantRepo from '../data/merchant.repository';
import * as businessRepo from '../data/businessProfile.repository';

const records = (): IntegrationRecord[] => Object.values(integrationCatalog).map((c) => ({
  id: c.provider, group: c.group, name: c.name, status: 'Not Connected' as const, detail: 'No account connected', lastSynced: 'Never synced', data: c.data, available: c.available,
}));
const google = (over: Partial<googleRepo.SearchConsoleStatus> = {}): googleRepo.SearchConsoleStatus => ({ configured: true, connected: false, googleEmail: null, siteUrl: null, lastSyncedAt: null, lastError: null, ...over });
const ga4 = (over: Partial<analyticsRepo.AnalyticsStatus> = {}): analyticsRepo.AnalyticsStatus => ({ configured: true, connected: false, scopeGranted: false, googleEmail: null, propertyId: null, lastSyncedAt: null, lastError: null, ...over });

afterEach(() => { vi.restoreAllMocks(); });

describe('every integration is labelled with its own name', () => {
  it('maps every catalog entry to a provider name, and only Shopify is called Shopify', () => {
    for (const cat of Object.values(integrationCatalog)) {
      const provider = mapConnectionProvider(cat.provider, cat.name);
      expect(provider, cat.provider).not.toBeNull();
      expect(provider === 'Shopify', cat.provider).toBe(cat.provider === 'shopify');
    }
  });

  it('does not invent a provider for an id it does not know', () => {
    expect(mapConnectionProvider('some-new-thing', 'Some New Thing')).toBeNull();
  });

  it('uses one id per integration, the one the pages look up', () => {
    expect(['search-console', 'analytics', 'pagespeed', 'merchant-center', 'business-profile', 'keyword-data', 'clarity', 'bing', 'shopify'].map(connectionIdFor))
      .toEqual(['gsc', 'ga4', 'psi', 'gmc', 'gbp', 'kw', 'clarity', 'bing', 'shopify']);
  });

  it('starts a connected store with one distinct card per integration, none of them mislabelled', () => {
    const conns = createEmptyLiveState().connections;
    expect(new Set(conns.map((c) => c.id)).size).toBe(conns.length);
    expect(new Set(conns.map((c) => c.provider)).size).toBe(conns.length);
    expect(conns.filter((c) => c.provider === 'Shopify').map((c) => c.id)).toEqual(['shopify']);
  });

  it('keeps one card per integration after the server answers, and no card falls back to Shopify', () => {
    const state = createEmptyLiveState();
    applyConnections(state, records(), google(), ga4(), null);
    const conns = state.connections;
    expect(new Set(conns.map((c) => c.id)).size).toBe(conns.length);
    expect(new Set(conns.map((c) => c.provider)).size).toBe(conns.length);
    expect(conns.filter((c) => c.provider === 'Shopify').map((c) => c.id)).toEqual(['shopify']);
    expect(conns.map((c) => c.id)).toEqual(expect.arrayContaining(['gsc', 'ga4', 'psi', 'gmc', 'gbp', 'bing', 'clarity', 'kw']));
    expect(conns.some((c) => c.id === 'search-console' || c.id === 'analytics' || c.id === 'pagespeed')).toBe(false);
  });

  it('leaves out a record the app cannot name instead of showing it as Shopify', () => {
    const state = createEmptyLiveState();
    const before = state.connections.length;
    applyConnections(state, [{ ...records()[0], id: 'mystery', name: 'Mystery' }], null, null, null);
    expect(state.connections).toHaveLength(before);
    expect(state.connections.find((c) => c.id === 'mystery')).toBeUndefined();
  });

  it('marks providers with no connector as not available, and never as connected', () => {
    const state = createEmptyLiveState();
    applyConnections(state, records().map((r) => ({ ...r, status: 'Connected' as const, detail: 'someone@example.com' })), null, null, null);
    for (const id of ['clarity', 'bing', 'kw']) {
      const c = state.connections.find((x) => x.id === id)!;
      expect(c.unavailable, id).toBe(true);
      expect(c.status, id).toBe('disconnected');
      expect(c.account, id).toBeUndefined();
    }
    for (const id of ['gsc', 'gmc', 'gbp']) expect(state.connections.find((c) => c.id === id)?.unavailable, id).toBeFalsy();
  });
});

describe('Merchant Center and Business Profile state is read from the server', () => {
  const connector = (over: Record<string, unknown> = {}) => ({ configured: true, connected: true, scopeGranted: true, googleEmail: 'owner@store.test', accountId: null, accountName: null, locationId: null, locationName: null, lastSyncedAt: null, lastError: null, ...over });

  it('a Google sign-in without the connector\'s permission is not that connector\'s account', () => {
    const state = createEmptyLiveState();
    applyConnections(state, records(), null, null, null, connector({ scopeGranted: false }) as never, connector({ scopeGranted: false }) as never);
    for (const id of ['gmc', 'gbp']) expect(state.connections.find((c) => c.id === id), id).toMatchObject({ status: 'skipped', account: undefined, property: undefined });
  });

  it('with the permission but nothing chosen, it asks for a choice and is not connected', () => {
    const state = createEmptyLiveState();
    applyConnections(state, records(), null, null, null, connector() as never, connector() as never);
    for (const id of ['gmc', 'gbp']) expect(state.connections.find((c) => c.id === id), id).toMatchObject({ status: 'skipped', account: 'owner@store.test', property: undefined });
  });

  it('is connected only once an account or location is chosen, and shows its name', () => {
    const state = createEmptyLiveState();
    applyConnections(state, records(), null, null, null,
      connector({ accountId: '111', accountName: 'Main shop', lastSyncedAt: '2026-12-02T10:00:00Z' }) as never,
      connector({ locationId: '777', accountId: '55', locationName: 'Downtown' }) as never);
    expect(state.connections.find((c) => c.id === 'gmc')).toMatchObject({ status: 'connected', property: 'Main shop', lastSync: '2026-12-02T10:00:00Z' });
    expect(state.connections.find((c) => c.id === 'gbp')).toMatchObject({ status: 'connected', property: 'Downtown' });
  });

  it('reports a refusal as failed and a missing server setup as blocked', () => {
    const state = createEmptyLiveState();
    applyConnections(state, records(), null, null, null,
      connector({ accountId: '111', lastError: 'Rankvora AI’s Google project is not registered with Merchant Center yet.' }) as never,
      connector({ configured: false }) as never);
    expect(state.connections.find((c) => c.id === 'gmc')).toMatchObject({ status: 'failed', error: expect.stringMatching(/registered/) });
    expect(state.connections.find((c) => c.id === 'gbp')?.connectBlockedReason).toMatch(/not set up/);
  });
});

describe('Google connection state is read from the server, not assumed', () => {
  it('a signed-in account with no property chosen is not "connected"', () => {
    const state = createEmptyLiveState();
    applyConnections(state, records(), google({ connected: true, googleEmail: 'owner@store.test' }), ga4({ connected: true, scopeGranted: true, googleEmail: 'owner@store.test' }), null);
    const gsc = state.connections.find((c) => c.id === 'gsc')!; const a = state.connections.find((c) => c.id === 'ga4')!;
    expect(gsc).toMatchObject({ status: 'skipped', account: 'owner@store.test', property: undefined });
    expect(a).toMatchObject({ status: 'skipped', account: 'owner@store.test', property: undefined });
  });

  it('shows the real account, property and last sync once a property is chosen', () => {
    const state = createEmptyLiveState();
    applyConnections(state, records(), google({ connected: true, googleEmail: 'owner@store.test', siteUrl: 'sc-domain:store.test', lastSyncedAt: '2026-12-01T10:00:00Z' }), ga4({ connected: true, scopeGranted: true, googleEmail: 'owner@store.test', propertyId: '498211037', lastSyncedAt: '2026-12-02T10:00:00Z' }), null);
    expect(state.connections.find((c) => c.id === 'gsc')).toMatchObject({ status: 'connected', account: 'owner@store.test', property: 'sc-domain:store.test', lastSync: '2026-12-01T10:00:00Z' });
    expect(state.connections.find((c) => c.id === 'ga4')).toMatchObject({ status: 'connected', property: '498211037', lastSync: '2026-12-02T10:00:00Z' });
  });

  it('asks Google Analytics to reconnect when the grant lacks its scope', () => {
    const state = createEmptyLiveState();
    applyConnections(state, records(), null, ga4({ connected: true, scopeGranted: false, googleEmail: 'owner@store.test', propertyId: '1' }), null);
    expect(state.connections.find((c) => c.id === 'ga4')?.status).toBe('expired');
  });

  it('says so when Google sign-in is not configured on the server', () => {
    const state = createEmptyLiveState();
    applyConnections(state, records(), google({ configured: false }), ga4({ configured: false }), null);
    expect(state.connections.find((c) => c.id === 'gsc')?.connectBlockedReason).toMatch(/not set up/);
    expect(state.connections.find((c) => c.id === 'ga4')?.connectBlockedReason).toMatch(/not set up/);
  });

  it('keeps Shopify\'s own status when its catalogue row is also returned', () => {
    const state = createEmptyLiveState();
    const shopify = state.connections.find((c) => c.id === 'shopify')!;
    Object.assign(shopify, { status: 'connected', account: 'acme.myshopify.com', property: 'Acme' });
    applyConnections(state, records(), null, null, null);
    expect(state.connections.find((c) => c.id === 'shopify')).toMatchObject({ status: 'connected', account: 'acme.myshopify.com', property: 'Acme' });
  });
});

describe('what Connect does for a connected store', () => {
  it('sends a merchant with no Google account to Google, and only then', async () => {
    const start = vi.spyOn(googleRepo, 'startGoogleConnect').mockResolvedValue();
    const state = createEmptyLiveState();
    const op = backendActionFor({ type: 'CONNECT', id: 'gsc', propertyId: '' }, () => state);
    const op2 = backendActionFor({ type: 'CONNECT', id: 'ga4', propertyId: '' }, () => state);
    expect(start).not.toHaveBeenCalled();
    await op?.run(); await op2?.run();
    expect(start).toHaveBeenCalledTimes(2);
  });

  it('saves the chosen property on the server and reports the server outcome', async () => {
    const site = vi.spyOn(googleRepo, 'selectGoogleSite').mockResolvedValue(google());
    const prop = vi.spyOn(analyticsRepo, 'selectAnalyticsProperty').mockResolvedValue(ga4());
    const state = createEmptyLiveState();
    expect(await backendActionFor({ type: 'CONNECT', id: 'gsc', propertyId: 'sc-domain:store.test' }, () => state)?.run()).toBe('Search Console property saved');
    expect(await backendActionFor({ type: 'CONNECT', id: 'ga4', propertyId: '498211037' }, () => state)?.run()).toBe('Analytics property saved');
    expect(site).toHaveBeenCalledWith('sc-domain:store.test');
    expect(prop).toHaveBeenCalledWith('498211037');
  });

  it('sends Merchant Center and Business Profile to Google with their own permission', async () => {
    const start = vi.spyOn(googleRepo, 'startGoogleConnect').mockResolvedValue();
    const state = createEmptyLiveState();
    await backendActionFor({ type: 'CONNECT', id: 'gmc', propertyId: '' }, () => state)?.run();
    await backendActionFor({ type: 'CONNECT', id: 'gbp', propertyId: '' }, () => state)?.run();
    expect(start).toHaveBeenNthCalledWith(1, undefined, 'merchant-center');
    expect(start).toHaveBeenNthCalledWith(2, undefined, 'business-profile');
  });

  it('saves the chosen Merchant Center account and Business Profile location on the server', async () => {
    const account = vi.spyOn(merchantRepo, 'selectMerchantAccount').mockResolvedValue({} as never);
    const location = vi.spyOn(businessRepo, 'selectBusinessLocation').mockResolvedValue({} as never);
    const state = createEmptyLiveState();
    expect(await backendActionFor({ type: 'CONNECT', id: 'gmc', propertyId: '111' }, () => state)?.run()).toBe('Merchant Center account saved');
    expect(await backendActionFor({ type: 'CONNECT', id: 'gbp', propertyId: '55:777' }, () => state)?.run()).toBe('Business Profile location saved');
    expect(account).toHaveBeenCalledWith('111');
    expect(location).toHaveBeenCalledWith('55', '777');
    // A location without its account is not a choice Google could resolve.
    await expect(backendActionFor({ type: 'CONNECT', id: 'gbp', propertyId: '777' }, () => state)?.run()).rejects.toThrow();
  });

  it('surfaces a server refusal instead of a success', async () => {
    vi.spyOn(googleRepo, 'startGoogleConnect').mockRejectedValue(new Error('Google Search Console is not configured on this server.'));
    await expect(backendActionFor({ type: 'CONNECT', id: 'gsc', propertyId: '' }, () => createEmptyLiveState())?.run()).rejects.toThrow('not configured');
  });

  it('has no connector for any other provider', () => {
    for (const id of ['clarity', 'bing', 'kw', 'psi', 'shopify']) expect(backendActionFor({ type: 'CONNECT', id, propertyId: '' }, () => createEmptyLiveState()), id).toBeNull();
  });
});
