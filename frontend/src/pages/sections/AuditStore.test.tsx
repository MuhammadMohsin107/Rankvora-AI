import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createEmptyLiveState } from '../../state/backendSync';
import type { StoreState } from '../../state/types';
import type { JobRow } from '../../data/api.types';
import type { OnboardingSnapshot } from '../../data/onboarding.repository';
import { ApiError } from '../../lib/api';

const { store } = vi.hoisted(() => ({ store: { state: null as unknown as StoreState, isLive: true, refreshLive: null as unknown as ReturnType<typeof vi.fn> } }));
vi.mock('../../state/store', () => ({ useStore: () => ({ state: store.state, dispatch: vi.fn(), isLive: store.isLive, syncStatus: 'ready', loadProblem: null, refreshLive: store.refreshLive }) }));

import * as auditsRepo from '../../data/audits.repository';
import * as onboardingRepo from '../../data/onboarding.repository';
import { dismissAuditRunError } from '../../data/useAuditRun';
import { AuditStore } from './AuditStore';

const job = (patch: Partial<JobRow> = {}): JobRow => ({ id: 20, storeId: 1, type: 'audit_run', status: 'queued', progress: 0, stage: null, error: null, auditId: null, startedAt: null, createdAt: '2026-12-14T10:00:00.000Z', finishedAt: null, ...patch });
const snapshot = (detail: string, firstAuditAt: string | null = null): OnboardingSnapshot => ({ firstAuditAt, capabilities: [{ key: 'first_audit', label: 'First analysis', status: 'action_required', detail, action: null }] } as unknown as OnboardingSnapshot);
const NONE = 'Your store has not been analysed yet.';

function liveState(audit: { firstAuditAt: string | null; running: boolean; stage: string | null }): StoreState {
  const s = createEmptyLiveState();
  s.store.name = 'Acme Store';
  s.store.myshopifyDomain = 'acme-store.myshopify.com';
  s.onboarding.audit = audit;
  return s;
}
const fresh = () => liveState({ firstAuditAt: null, running: false, stage: null });

const mount = () => render(<MemoryRouter initialEntries={['/audit-store']}><Routes><Route path="/audit-store" element={<AuditStore />} /><Route path="/dashboard" element={<p>route: dashboard</p>} /></Routes></MemoryRouter>);
const startButton = () => screen.getByText(/^Start (the )?audit( again)?$/);

beforeEach(() => { store.isLive = true; store.refreshLive = vi.fn(); store.state = fresh(); dismissAuditRunError(); });
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });

describe('Audit your store, for a merchant who has just connected', () => {
  it('is the first page shown: the connected store, a Start button, and no audit started on its own', () => {
    const start = vi.spyOn(auditsRepo, 'startAuditRun');
    mount();
    expect(document.querySelector('s-page')?.getAttribute('heading')).toBe('Audit your store');
    expect(document.body.textContent).toContain('Acme Store is connected');
    expect(startButton()).toBeTruthy();
    expect(start).not.toHaveBeenCalled();
    expect(screen.queryByText('route: dashboard')).toBeNull();
  });

  it('starts one real audit however many times Start is pressed, shows its real progress, and opens the dashboard only after the server reports it finished', async () => {
    const start = vi.spyOn(auditsRepo, 'startAuditRun').mockResolvedValue(job());
    let release: (j: JobRow) => void = () => undefined;
    vi.spyOn(auditsRepo, 'waitForAuditRun').mockImplementation((_id, onProgress) => new Promise<JobRow>((resolve) => {
      onProgress?.(job({ status: 'running', progress: 42, stage: 'Reading products — 60 of 142' }));
      release = resolve;
    }));
    const fetch = vi.spyOn(onboardingRepo, 'fetchOnboarding').mockResolvedValue(snapshot(NONE, '2026-12-14T10:40:17.000Z'));
    mount();
    const button = startButton();
    fireEvent.click(button); fireEvent.click(button); fireEvent.click(button);
    expect(await screen.findByText(/Reading products — 60 of 142 · 42%/)).toBeTruthy();
    expect(start).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(/^Start audit$/)).toBeNull();
    expect(store.refreshLive).not.toHaveBeenCalled();
    await act(async () => { release(job({ status: 'succeeded', progress: 100, auditId: 7 })); });
    await waitFor(() => expect(store.refreshLive).toHaveBeenCalledTimes(1));
    expect(fetch).toHaveBeenCalled();
    expect(screen.queryByText('route: dashboard')).toBeNull(); // the store still has to load what the server now holds
    expect(screen.getByText('Audit finished')).toBeTruthy();
  });

  it('does not open the dashboard when the run ends but the server shows no audit', async () => {
    vi.spyOn(auditsRepo, 'startAuditRun').mockResolvedValue(job());
    vi.spyOn(auditsRepo, 'waitForAuditRun').mockResolvedValue(job({ status: 'succeeded', progress: 100 }));
    vi.spyOn(onboardingRepo, 'fetchOnboarding').mockResolvedValue(snapshot(NONE));
    mount();
    fireEvent.click(startButton());
    expect(await screen.findByText(/could not confirm its results/)).toBeTruthy();
    expect(store.refreshLive).not.toHaveBeenCalled();
    expect(screen.queryByText('route: dashboard')).toBeNull();
  });

  it('shows a failed audit as failed, stays here, and starts another only when asked', async () => {
    const start = vi.spyOn(auditsRepo, 'startAuditRun').mockResolvedValue(job());
    vi.spyOn(auditsRepo, 'waitForAuditRun').mockResolvedValue(job({ status: 'failed', error: 'The storefront could not be reached.' }));
    vi.spyOn(onboardingRepo, 'fetchOnboarding').mockResolvedValue(snapshot(NONE));
    mount();
    fireEvent.click(startButton());
    expect(await screen.findByText('The storefront could not be reached.')).toBeTruthy();
    expect(screen.getByText('The audit could not finish')).toBeTruthy();
    expect(screen.queryByText('route: dashboard')).toBeNull();
    expect(start).toHaveBeenCalledTimes(1);
    fireEvent.click(await screen.findByText('Start the audit again'));
    await waitFor(() => expect(start).toHaveBeenCalledTimes(2));
  });

  it('says so when a store cannot be audited because Shopify is not connected', async () => {
    vi.spyOn(auditsRepo, 'startAuditRun').mockRejectedValue(new ApiError('Connect a Shopify store before running an audit', 400, 'STORE_NOT_CONNECTED'));
    vi.spyOn(onboardingRepo, 'fetchOnboarding').mockResolvedValue(snapshot(NONE));
    mount();
    fireEvent.click(startButton());
    expect(await screen.findByText('Connect a Shopify store before running an audit')).toBeTruthy();
    expect(screen.getByText('Reconnect Shopify')).toBeTruthy();
  });

  it('picks up a run begun elsewhere instead of calling it a failure', async () => {
    vi.spyOn(auditsRepo, 'startAuditRun').mockRejectedValue(new ApiError('An audit run is already in progress for this store', 409, 'AUDIT_RUN_IN_PROGRESS'));
    vi.spyOn(onboardingRepo, 'fetchOnboarding').mockResolvedValue(snapshot('Running now — Reading collections'));
    mount();
    fireEvent.click(startButton());
    expect(await screen.findByText('Reading collections')).toBeTruthy();
    expect(screen.queryByText('The audit could not finish')).toBeNull();
    expect(screen.queryByText(/^Start audit$/)).toBeNull();
  });
});

describe('coming back to Audit your store', () => {
  it('after a reload mid-audit it shows the running audit, starts nothing, and opens the dashboard when the server has the result', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    store.state = liveState({ firstAuditAt: null, running: true, stage: 'Reading products — 20 of 142' });
    const start = vi.spyOn(auditsRepo, 'startAuditRun');
    const fetch = vi.spyOn(onboardingRepo, 'fetchOnboarding')
      .mockResolvedValueOnce(snapshot('Running now — Reading products — 80 of 142'))
      .mockResolvedValue(snapshot(NONE, '2026-12-14T10:40:17.000Z'));
    mount();
    expect(screen.getByText('Reading products — 20 of 142')).toBeTruthy();
    expect(screen.queryByText(/^Start audit$/)).toBeNull();
    await act(async () => { await vi.advanceTimersByTimeAsync(3100); });
    expect(await screen.findByText('Reading products — 80 of 142')).toBeTruthy();
    await act(async () => { await vi.advanceTimersByTimeAsync(3100); });
    expect(store.refreshLive).toHaveBeenCalled();
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(start).not.toHaveBeenCalled();
  });

  it('says so, and offers a restart, when the run it was following ends without a result', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    store.state = liveState({ firstAuditAt: null, running: true, stage: null });
    vi.spyOn(onboardingRepo, 'fetchOnboarding').mockResolvedValue(snapshot(NONE));
    const start = vi.spyOn(auditsRepo, 'startAuditRun');
    mount();
    await act(async () => { await vi.advanceTimersByTimeAsync(3100); });
    expect(screen.queryByText(/stopped before it finished/)).toBeNull(); // one "neither" answer can land between the audit and the job being read
    await act(async () => { await vi.advanceTimersByTimeAsync(3100); });
    expect(await screen.findByText(/stopped before it finished/)).toBeTruthy();
    expect(store.refreshLive).not.toHaveBeenCalled();
    expect(start).not.toHaveBeenCalled(); // never restarted behind the merchant's back
    expect(screen.getByText('Start the audit again')).toBeTruthy();
  });

  it('still notices the end of a run that finished while the merchant was on another page', async () => {
    // The run is the app's, not the page's: leave, come back, and the finished audit is still confirmed with the server.
    let release: (j: JobRow) => void = () => undefined;
    vi.spyOn(auditsRepo, 'startAuditRun').mockResolvedValue(job());
    vi.spyOn(auditsRepo, 'waitForAuditRun').mockImplementation(() => new Promise<JobRow>((resolve) => { release = resolve; }));
    vi.spyOn(onboardingRepo, 'fetchOnboarding').mockResolvedValue(snapshot(NONE, '2026-12-14T10:40:17.000Z'));
    const first = mount();
    fireEvent.click(startButton());
    await waitFor(() => expect(auditsRepo.startAuditRun).toHaveBeenCalledTimes(1));
    first.unmount();
    mount();
    expect(screen.queryByText(/^Start audit$/)).toBeNull(); // the run is still going: no second start offered
    await act(async () => { release(job({ status: 'succeeded', progress: 100 })); });
    await waitFor(() => expect(store.refreshLive).toHaveBeenCalled());
  });

  it('a store that already has an audit goes straight to its dashboard and starts nothing', () => {
    store.state = liveState({ firstAuditAt: '2026-12-14T10:40:17.000Z', running: false, stage: null });
    const start = vi.spyOn(auditsRepo, 'startAuditRun');
    mount();
    expect(screen.getByText('route: dashboard')).toBeTruthy();
    expect(start).not.toHaveBeenCalled();
  });

  it('decides nothing before the server has answered', () => {
    const s = createEmptyLiveState();
    s.onboarding.audit = undefined;
    store.state = s;
    mount();
    expect(screen.queryByText('route: dashboard')).toBeNull();
    expect(screen.queryByText(/^Start audit$/)).toBeNull();
  });
});
