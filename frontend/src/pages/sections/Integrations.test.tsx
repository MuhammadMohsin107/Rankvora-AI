import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { BrowserRouter, MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { authState, hydrated } = vi.hoisted(() => ({
  authState: { status: 'authenticated' as 'authenticated' | 'unauthenticated', user: { id: 1, fullName: 'Test Merchant', email: 'merchant@store.test' } as { id: number; fullName: string; email: string } | null },
  hydrated: { google: null as unknown, ga4: null as unknown },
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
      actual.applyConnections(s, recs, hydrated.google as never, hydrated.ga4 as never, null);
      return { state: s, problem: null };
    }),
  };
});

import { StoreProvider } from '../../state/store';
import { ToastProvider } from '../../host/Toast';
import { Integrations } from './Integrations';
import * as googleRepo from '../../data/google.repository';
import { useGoogleReturn } from '../../data/googleReturn';

const cfg = (over: Record<string, unknown> = {}) => ({ configured: true, connected: false, googleEmail: null, siteUrl: null, lastSyncedAt: null, lastError: null, ...over });
const mount = (path = '/integrations') => render(<MemoryRouter initialEntries={[path]}><ToastProvider><StoreProvider><Integrations /></StoreProvider></ToastProvider></MemoryRouter>);
const card = (name: string) => screen.getByText(name, { selector: '.rv-strong' }).closest('.rv-int') as HTMLElement;
const buttons = (el: HTMLElement) => Array.from(el.querySelectorAll('s-button')).map((b) => b.textContent);

describe('Integrations for a connected store', () => {
  beforeEach(() => {
    authState.status = 'authenticated'; authState.user = { id: 1, fullName: 'Test Merchant', email: 'merchant@store.test' };
    hydrated.google = cfg(); hydrated.ga4 = { ...cfg(), scopeGranted: false, propertyId: null };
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
    for (const name of ['Microsoft Clarity', 'Google Merchant Center', 'Bing Webmaster Tools', 'Google Business Profile', 'Keyword and backlink data']) {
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
    expect(await screen.findByText('Google connected. Choose a property.')).toBeTruthy();
    expect(window.location.href).not.toContain('SECRET');
    expect(connected).toHaveBeenCalledTimes(1);
    window.history.pushState({}, '', '/');
  });
});

describe('Integrations in the demo', () => {
  beforeEach(() => { authState.status = 'unauthenticated'; authState.user = null; });
  it('keeps the simulated connect flow and its switches', async () => {
    mount();
    expect((await screen.findAllByText('Google Search Console', { selector: '.rv-strong' })).length).toBeGreaterThan(0);
    expect(document.body.textContent).toMatch(/simulated in this preview/i);
    expect(document.querySelector('s-switch')).not.toBeNull();
  });
});
