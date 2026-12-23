import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { BrowserRouter, MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { authState, hydrated } = vi.hoisted(() => ({
  authState: { status: 'authenticated' as 'authenticated' | 'unauthenticated', user: { id: 1, fullName: 'Test Merchant', email: 'merchant@store.test' } as { id: number; fullName: string; email: string } | null },
  hydrated: { google: null as unknown, ga4: null as unknown, merchant: null as unknown, business: null as unknown },
}));

vi.mock('../../context/AuthContext', () => ({
  AuthProvider: ({ children }: { children: ReactNode }) => children,
  useAuth: () => authState,
  useOptionalAuth: () => authState,
}));

vi.mock('../../state/backendSync', async (importActual) => {
  const actual = await importActual<typeof import('../../state/backendSync')>();
  return {
    ...actual,
    hydrateLiveStateDetailed: vi.fn(async () => {
      const s = actual.createEmptyLiveState(null);
      s.store.name = 'Acme Store';
      const recs = Object.values((await import('../../data/integrationCatalog')).integrationCatalog).map((c) => ({
        id: c.provider, group: c.group, name: c.name, status: 'Not Connected' as const, detail: 'No account connected', lastSynced: 'Never synced', data: c.data, available: c.available,
      }));
      actual.applyConnections(s, recs, hydrated.google as never, hydrated.ga4 as never, null, hydrated.merchant as never, hydrated.business as never);
      return { state: s, problem: null };
    }),
  };
});

import { StoreProvider } from '../../state/store';
import { ToastProvider } from '../../host/Toast';
import { Integrations } from './Integrations';
import * as googleRepo from '../../data/google.repository';
import * as merchantRepo from '../../data/merchant.repository';
import * as businessRepo from '../../data/businessProfile.repository';
import { useGoogleReturn } from '../../data/googleReturn';

const cfg = (over: Record<string, unknown> = {}) => ({ configured: true, connected: false, googleEmail: null, siteUrl: null, lastSyncedAt: null, lastError: null, ...over });
const mount = (path = '/integrations') => render(<MemoryRouter initialEntries={[path]}><ToastProvider><StoreProvider><Integrations /></StoreProvider></ToastProvider></MemoryRouter>);
const card = (name: string) => screen.getByText(name, { selector: '.rv-strong' }).closest('.rv-int') as HTMLElement;
const buttons = (el: HTMLElement) => Array.from(el.querySelectorAll('s-button')).map((b) => b.textContent);

describe('Integrations for a connected store', () => {
  beforeEach(() => {
    authState.status = 'authenticated'; authState.user = { id: 1, fullName: 'Test Merchant', email: 'merchant@store.test' };
    hydrated.google = cfg(); hydrated.ga4 = { ...cfg(), scopeGranted: false, propertyId: null };
    hydrated.merchant = null; hydrated.business = null;
    // jsdom has no modal <dialog>.
    HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) { this.setAttribute('open', ''); };
    HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) { this.removeAttribute('open'); };
  });
  afterEach(() => { vi.restoreAllMocks(); });

  it('labels each card with its own name and no card is called Shopify except Shopify', async () => {
    mount();
    await screen.findByText('Google Search Console', { selector: '.rv-strong' });
    const names = Array.from(document.querySelectorAll('.rv-int .rv-strong')).map((n) => n.textContent);
    expect(names).toEqual(expect.arrayContaining(['Google Search Console', 'Google Analytics 4', 'Microsoft Clarity', 'Google Merchant Center', 'Bing Webmaster Tools', 'Google Business Profile', 'Keyword and backlink data', 'PageSpeed Insights', 'Shopify']));
    expect(names.filter((n) => n === 'Shopify')).toHaveLength(1);
    expect(new Set(names).size).toBe(names.length);
  });

  it('offers Connect for Google and "Not available yet" with no button for providers that have no connector', async () => {
    mount();
    await screen.findByText('Google Search Console', { selector: '.rv-strong' });
    expect(buttons(card('Google Search Console'))).toEqual(['Connect']);
    expect(buttons(card('Google Analytics 4'))).toEqual(['Connect']);
    expect(buttons(card('Google Merchant Center'))).toEqual(['Connect']);
    expect(buttons(card('Google Business Profile'))).toEqual(['Connect']);
    for (const name of ['Microsoft Clarity', 'Bing Webmaster Tools', 'Keyword and backlink data']) {
      expect(card(name).textContent, name).toContain('Not available yet');
      expect(buttons(card(name)), name).toEqual([]);
    }
  });

  it('renders no simulated controls and no "simulated" claim', async () => {
    mount();
    await screen.findByText('Google Search Console', { selector: '.rv-strong' });
    expect(document.querySelector('s-switch')).toBeNull();
    expect(document.body.textContent).not.toMatch(/simulated/i);
    expect(document.body.textContent).not.toContain('ops@northline.example');
  });

  it('shows Google as not configured instead of a Connect button that cannot work', async () => {
    hydrated.google = cfg({ configured: false }); hydrated.ga4 = { ...cfg({ configured: false }), scopeGranted: false, propertyId: null };
    mount();
    await screen.findByText('Google Search Console', { selector: '.rv-strong' });
    expect(buttons(card('Google Search Console'))).toEqual([]);
    expect(card('Google Search Console').textContent).toMatch(/not set up/);
  });

  it('Connect sends the merchant to Google through the server and claims nothing itself', async () => {
    const start = vi.spyOn(googleRepo, 'startGoogleConnect').mockResolvedValue();
    mount();
    await screen.findByText('Google Search Console', { selector: '.rv-strong' });
    fireEvent.click(card('Google Search Console').querySelector('s-button')!);
    const go = await screen.findByText('Continue to Google');
    await act(async () => { fireEvent.click(go); });
    await waitFor(() => expect(start).toHaveBeenCalledTimes(1));
  });

  it('lists the real properties of a signed-in account and saves the chosen one', async () => {
    hydrated.google = cfg({ connected: true, googleEmail: 'owner@store.test' });
    vi.spyOn(googleRepo, 'fetchGoogleSites').mockResolvedValue([{ siteUrl: 'sc-domain:store.test', permissionLevel: 'siteOwner' }, { siteUrl: 'https://www.store.test/', permissionLevel: 'siteOwner' }]);
    const select = vi.spyOn(googleRepo, 'selectGoogleSite').mockResolvedValue(cfg() as never);
    mount();
    await screen.findByText('Google Search Console', { selector: '.rv-strong' });
    expect(card('Google Search Console').textContent).toContain('Choose a property');
    fireEvent.click(card('Google Search Console').querySelector('s-button')!);
    await waitFor(() => expect(document.querySelectorAll('s-option')).toHaveLength(2));
    await act(async () => { fireEvent.click(screen.getByText('Use this property')); });
    await waitFor(() => expect(select).toHaveBeenCalledWith('sc-domain:store.test'));
  });

  it('shows the real account, property and last sync for a connected Google account, with settings and no switch', async () => {
    hydrated.google = cfg({ connected: true, googleEmail: 'owner@store.test', siteUrl: 'sc-domain:store.test', lastSyncedAt: new Date().toISOString() });
    vi.spyOn(googleRepo, 'fetchGoogleSites').mockResolvedValue([{ siteUrl: 'sc-domain:store.test', permissionLevel: 'siteOwner' }]);
    mount();
    await screen.findByText('Google Search Console', { selector: '.rv-strong' });
    const c = card('Google Search Console');
    expect(c.textContent).toContain('Connected'); expect(c.textContent).toContain('sc-domain:store.test'); expect(c.textContent).toMatch(/updated/);
    expect(c.querySelector('s-switch')).toBeNull();
    expect(buttons(c)).toEqual(['Settings']);
  });

  const connector = (over: Record<string, unknown> = {}) => ({ configured: true, connected: true, scopeGranted: true, googleEmail: 'owner@store.test', lastSyncedAt: null, lastError: null, ...over });

  it('asks Google for the Merchant Center permission only when Merchant Center is connected', async () => {
    // Signed in to Google, but only for Search Console: Merchant Center still has to be connected, not "chosen".
    hydrated.google = cfg({ connected: true, googleEmail: 'owner@store.test', siteUrl: 'sc-domain:store.test' });
    hydrated.merchant = connector({ scopeGranted: false, accountId: null, accountName: null });
    const start = vi.spyOn(googleRepo, 'startGoogleConnect').mockResolvedValue();
    mount();
    await screen.findByText('Google Merchant Center', { selector: '.rv-strong' });
    expect(buttons(card('Google Merchant Center'))).toEqual(['Connect']);
    expect(card('Google Merchant Center').textContent).not.toContain('owner@store.test');
    fireEvent.click(card('Google Merchant Center').querySelector('s-button')!);
    expect(await screen.findByText(/only reads/)).toBeTruthy();
    await act(async () => { fireEvent.click(screen.getByText('Continue to Google')); });
    await waitFor(() => expect(start).toHaveBeenCalledWith(undefined, 'merchant-center'));
  });

  it('lists the Merchant Center accounts the sign-in can read and saves the chosen one', async () => {
    hydrated.merchant = connector({ accountId: null, accountName: null });
    vi.spyOn(merchantRepo, 'fetchMerchantAccounts').mockResolvedValue([{ accountId: '111', name: 'Main shop', testAccount: false, homepage: null }, { accountId: '222', name: 'Sandbox', testAccount: true, homepage: null }]);
    const select = vi.spyOn(merchantRepo, 'selectMerchantAccount').mockResolvedValue(connector() as never);
    mount();
    await screen.findByText('Google Merchant Center', { selector: '.rv-strong' });
    expect(card('Google Merchant Center').textContent).toContain('Choose an account');
    fireEvent.click(card('Google Merchant Center').querySelector('s-button')!);
    await waitFor(() => expect(document.querySelectorAll('s-option')).toHaveLength(2));
    expect(document.body.textContent).toContain('test account');
    await act(async () => { fireEvent.click(screen.getByText('Use this account')); });
    await waitFor(() => expect(select).toHaveBeenCalledWith('111'));
  });

  it('lists the Business Profile locations and saves the account and location together', async () => {
    hydrated.business = connector({ accountId: null, locationId: null, locationName: null });
    vi.spyOn(businessRepo, 'fetchBusinessLocations').mockResolvedValue([{ accountId: '55', locationId: '777', title: 'Downtown', address: '1 Main St', website: null }]);
    const select = vi.spyOn(businessRepo, 'selectBusinessLocation').mockResolvedValue(connector() as never);
    mount();
    await screen.findByText('Google Business Profile', { selector: '.rv-strong' });
    expect(card('Google Business Profile').textContent).toContain('Choose a location');
    fireEvent.click(card('Google Business Profile').querySelector('s-button')!);
    await waitFor(() => expect(document.querySelectorAll('s-option')).toHaveLength(1));
    await act(async () => { fireEvent.click(screen.getByText('Use this location')); });
    await waitFor(() => expect(select).toHaveBeenCalledWith('55', '777'));
  });

  it('shows a connected Merchant Center account with its name, and Settings', async () => {
    hydrated.merchant = connector({ accountId: '111', accountName: 'Main shop', lastSyncedAt: new Date().toISOString() });
    vi.spyOn(merchantRepo, 'fetchMerchantAccounts').mockResolvedValue([{ accountId: '111', name: 'Main shop', testAccount: false, homepage: null }]);
    mount();
    await screen.findByText('Google Merchant Center', { selector: '.rv-strong' });
    const c = card('Google Merchant Center');
    expect(c.textContent).toContain('Connected'); expect(c.textContent).toContain('Main shop'); expect(c.textContent).toContain('View data');
    expect(buttons(c)).toEqual(['Settings']);
  });

  it('reads the outcome Google sends the merchant back with', async () => {
    mount('/integrations?google=failed&reason=GOOGLE_ACCESS_DENIED');
    expect(await screen.findByText('Google access was not granted.')).toBeTruthy();
  });

  // The app finishes the Google connection from the redirect's secret. This page reads the same address on its own
  // first render; if it removed the marker first, the secret would never be presented and nothing would say so.
  it('leaves the redirect from Google for the app to finish, then shows the outcome', async () => {
    const finish = vi.spyOn(googleRepo, 'finishGoogleConnect').mockResolvedValue({} as never);
    const connected = vi.fn();
    function Shell({ children }: { children: ReactNode }) { useGoogleReturn(true, connected); return <>{children}</>; }
    window.history.pushState({}, '', '/integrations?google=pending&grant=SECRET-SECRET-SECRET-1234');
    render(<BrowserRouter><ToastProvider><StoreProvider><Shell><Integrations /></Shell></StoreProvider></ToastProvider></BrowserRouter>);

    await waitFor(() => expect(finish).toHaveBeenCalledWith('SECRET-SECRET-SECRET-1234'));
    expect(await screen.findByText('Google connected. Choose an account or property to read.')).toBeTruthy();
    expect(window.location.href).not.toContain('SECRET');
    expect(connected).toHaveBeenCalledTimes(1);
    window.history.pushState({}, '', '/');
  });
});
