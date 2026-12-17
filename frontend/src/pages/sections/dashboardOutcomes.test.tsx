import { act, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';

const { authState, live } = vi.hoisted(() => ({
  authState: { status: 'authenticated' as const, user: { id: 1, fullName: 'Test Merchant', email: 'merchant@store.test' } },
  live: { make: null as null | (() => unknown) },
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
      const state = live.make!() as import('../../state/types').DemoState;
      state.botTests = actual.recentBotTests();
      return { state, problem: null };
    }),
  };
});

import * as backendSync from '../../state/backendSync';
import { StoreProvider } from '../../state/store';
import { ToastProvider } from '../../host/Toast';
import { fmtDateTime } from '../../fixtures/util';
import { nextScanAt } from '../../state/selectors';
import { buildInitialState } from '../../state/initial';
import type { DemoState } from '../../state/types';
import type { DashboardSignals } from '../../data/dashboard/signals.repository';
import { Dashboard } from './Dashboard';

/** A connected store whose first audit has finished, with nothing else read yet. */
function merchantState(patch?: (s: DemoState) => void): DemoState {
  const s = backendSync.createEmptyLiveState(null);
  s.store.name = 'Acme Store';
  s.store.domain = 'acme-store.myshopify.com';
  s.onboarding.completed = true;
  s.scans = [{ id: 'scan-1', status: 'complete', startedAt: new Date(Date.now() - 3600_000).toISOString(), trigger: 'manual', urlsCrawled: 12, urlsPlanned: 40, areasMeasured: 3, areasTotal: 14, scoresAfter: { overall: 40 } } as never];
  patch?.(s);
  return s;
}

const connect = (s: DemoState, id: 'gsc' | 'ga4') => { const c = s.connections.find((x) => x.id === id); if (c) c.status = 'connected'; };

async function show(state: DemoState) {
  live.make = () => state;
  render(<ToastProvider><StoreProvider><MemoryRouter initialEntries={['/dashboard']}><Routes><Route path="/dashboard" element={<Dashboard />} /></Routes></MemoryRouter></StoreProvider></ToastProvider>);
  await waitFor(() => expect(backendSync.hydrateLiveStateDetailed).toHaveBeenCalled());
  await act(async () => { await new Promise((r) => setTimeout(r, 50)); });
}

const tile = (label: string) => (screen.getByText(label).closest('.rv-stat') as HTMLElement).textContent ?? '';
const body = () => document.body.textContent ?? '';

const unavailable = (reason: 'not_connected' | 'no_property' | 'error', message: string) => ({ status: 'unavailable' as const, reason, message });
const signals = (over: Partial<DashboardSignals>): DashboardSignals => ({
  searchTraffic: unavailable('not_connected', 'Connect Google Search Console to see organic clicks.'),
  mobileSpeed: unavailable('error', 'x'),
  aiMentions: unavailable('error', 'x'),
  aiReferrals: unavailable('not_connected', 'Connect Google Analytics to see visits from AI assistants.'),
  approvals: { status: 'ready', data: { total: 0, areas: [] } },
  ...over,
});

describe('Dashboard outcome tiles on a connected store', () => {
  it('show the readings the server took, and not the 0 the traffic placeholder holds when both Google sources are connected', async () => {
    await show(merchantState((s) => {
      connect(s, 'gsc'); connect(s, 'ga4');
      // The one row the loader writes when Analytics is connected: clicks and AI visits are 0 there because it did not read them.
      s.traffic = [{ date: '2026-12-16', search: 120, referral: 0, aiReferral: 0, direct: 0, engagedSessions: 80, conversions: 3, revenue: 0, organicClicks: 0, impressions: 0 }] as never;
      s.dashboardSignals = signals({
        searchTraffic: { status: 'ready', data: { siteUrl: 'sc-domain:acme.com', days: 28, startDate: '2026-11-18', endDate: '2026-12-15', clicks: 412, previousClicks: 380, changePercent: 8.4, daily: [{ date: '2026-12-14', clicks: 10 }, { date: '2026-12-15', clicks: 12 }] } },
        aiReferrals: { status: 'ready', data: { days: 28, startDate: '2026-11-18', endDate: '2026-12-15', sessions: 37, platforms: 2, platformsChecked: 9 } },
      });
    }));
    expect(tile('Organic clicks (28 d)')).toContain('412');
    expect(tile('Organic clicks (28 d)')).toContain('+8.4% vs the 28 days before');
    expect(tile('AI referral visits (28 d)')).toContain('37');
    expect(tile('AI referral visits (28 d)')).toContain('a minimum, not a full count');
  });

  it('show "—" and the one thing to do when a source is not connected or has no property', async () => {
    await show(merchantState((s) => {
      s.dashboardSignals = signals({
        searchTraffic: unavailable('no_property', 'Choose which Search Console property this store reports on.'),
        aiReferrals: unavailable('not_connected', 'Connect Google Analytics to see visits from AI assistants.'),
      });
    }));
    expect(tile('Organic clicks (28 d)')).toBe('Organic clicks (28 d)—Choose a Search Console property');
    expect(tile('AI referral visits (28 d)')).toBe('AI referral visits (28 d)—Connect Google Analytics');
  });

  it("show the server's own sentence when Google refused, instead of a number", async () => {
    await show(merchantState((s) => { s.dashboardSignals = signals({ searchTraffic: unavailable('error', 'Google did not answer. Try again shortly.') }); }));
    expect(tile('Organic clicks (28 d)')).toBe('Organic clicks (28 d)—Google did not answer. Try again shortly.');
  });

  it('say so, and show no number, when the server did not answer at all', async () => {
    await show(merchantState((s) => { s.dashboardSignals = null; }));
    expect(tile('Organic clicks (28 d)')).toBe('Organic clicks (28 d)—Could not be read right now');
    expect(tile('AI referral visits (28 d)')).toBe('AI referral visits (28 d)—Could not be read right now');
  });
});

describe('Dashboard "Finish setting up" IndexNow step', () => {
  it('opens the page where the IndexNow key actually is (SEO > Sitemaps & indexability)', async () => {
    await show(merchantState());
    const row = screen.getByText('IndexNow key').closest('li')!;
    expect(row.querySelector('s-button')?.getAttribute('href')).toBe('/seo/sitemap-indexability');
  });
});

describe('Dashboard "Next scheduled audit" on a connected store', () => {
  it("shows the server's date, not one the page works out", async () => {
    const next = new Date(Date.now() + 3 * 86_400_000).toISOString();
    await show(merchantState((s) => { s.schedule.enabled = true; s.schedule.nextScanAt = next; }));
    expect(body()).toContain(`Next scheduled audit: ${fmtDateTime(next)}.`);
  });

  it('says automatic audits are off when the server says so, even though a frequency is saved', async () => {
    await show(merchantState((s) => { s.schedule.enabled = false; s.schedule.auditInterval = 'weekly'; s.schedule.nextScanAt = null; }));
    expect(body()).toContain('Automatic audits are off.');
    expect(body()).not.toContain('Next scheduled audit:');
  });

  it('says an overdue audit is due now instead of showing a date in the past', async () => {
    await show(merchantState((s) => { s.schedule.enabled = true; s.schedule.nextScanAt = new Date(Date.now() - 60_000).toISOString(); }));
    expect(body()).toContain('Next scheduled audit: due now, it starts at the next check.');
  });

  it('says it is not known yet before the server has answered about the schedule', async () => {
    await show(merchantState());
    expect(body()).toContain('Next scheduled audit: not known yet.');
  });
});

describe('nextScanAt', () => {
  it("returns the server's answer for a connected store: null when off, null when not known, the date when on", () => {
    const s = merchantState();
    expect(nextScanAt(s, true)).toBeNull();
    s.schedule.enabled = false; s.schedule.nextScanAt = '2026-12-30T08:00:00.000Z';
    expect(nextScanAt(s, true)).toBeNull();
    s.schedule.enabled = true;
    expect(nextScanAt(s, true)).toBe('2026-12-30T08:00:00.000Z');
  });

  it('still works the date out for the demo, which has no server to ask', () => {
    const demo = buildInitialState('returning');
    expect(typeof nextScanAt(demo)).toBe('string');
  });
});
