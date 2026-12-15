import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createEmptyLiveState } from '../../state/backendSync';
import { buildInitialState } from '../../state/initial';
import type { DemoState } from '../../state/types';
import { ToastProvider } from '../../host/Toast';

const { store } = vi.hoisted(() => ({ store: { state: null as unknown as DemoState, isLive: true, dispatch: null as unknown as ReturnType<typeof vi.fn> } }));
vi.mock('../../state/store', () => ({ useStore: () => ({ state: store.state, dispatch: store.dispatch, isLive: store.isLive, syncStatus: 'ready', loadProblem: null, refreshLive: () => undefined }) }));

import { Onboarding } from './Onboarding';

const Where = () => <p data-testid="where">{useLocation().pathname}</p>;
const mount = (tab: string) => render(
  <ToastProvider><MemoryRouter initialEntries={[`/onboarding/${tab}`]}><Routes><Route path="/onboarding/:tab?" element={<Onboarding />} /><Route path="*" element={<Where />} /></Routes></MemoryRouter></ToastProvider>,
);

/** A connected store whose merchant has answered everything. */
function liveState(completed: boolean): DemoState {
  const s = createEmptyLiveState();
  s.store.name = 'Cedar & Loom';
  s.onboarding.completed = completed;
  s.onboarding.step = 5;
  s.onboarding.setup = { ...s.onboarding.setup, storeName: 'Cedar & Loom', brandName: 'Cedar & Loom', industries: ['Home & furniture'], markets: ['United States'], language: 'en', improveFirst: ['seo'], targetKeywords: ['linen throw'], competitors: ['rival.example'], automationConsent: 'ask' };
  s.onboarding.live = { industryOptions: ['Home & furniture', 'Other'], detection: { available: true, reason: null }, suggestions: null };
  return s;
}

beforeEach(() => { store.dispatch = vi.fn(); store.isLive = true; Element.prototype.scrollTo = vi.fn(); /* jsdom has no scrollTo */ });

describe('Onboarding for a connected store', () => {
  it('shows no fixture store, keywords, rivals or invented figures', () => {
    store.state = liveState(false);
    const { container } = mount('goals');
    expect(container.textContent).not.toMatch(/oak dining table|linen sofa|oakandlinen|\.test|Northline/);
    expect(screen.getByText('linen throw')).toBeTruthy();
    expect(container.textContent).not.toMatch(/Searches \/ month|Difficulty|CPC/);
    expect(screen.queryByText('Syncing…')).toBeNull();
  });

  it('competitors step lists only the merchant\'s own entries with no visit numbers', () => {
    store.state = liveState(false);
    const { container } = mount('competitors');
    expect(screen.getByText('rival.example')).toBeTruthy();
    expect(container.textContent).not.toMatch(/Search visits|hearthfurniture|nordic-nest/);
  });

  it('does not simulate a sync or prefill anything on the first step', () => {
    store.state = liveState(false);
    const { container } = mount('store');
    expect(container.textContent).not.toMatch(/Syncing your store|Store synced|Simulated/);
    expect(store.dispatch).not.toHaveBeenCalled(); // nothing is filled in behind the merchant's back
    expect(screen.getByText('Read from Shopify. Nothing in your store is changed.')).toBeTruthy();
  });

  it('finishing before the first audit has run goes on to the audit page, not a dashboard with nothing in it', () => {
    store.state = liveState(false);
    store.state.onboarding.audit = { firstAuditAt: null, running: false, stage: null };
    mount('finish');
    fireEvent.click(screen.getByText('Finish and start first audit'));
    expect(screen.getByTestId('where').textContent).toBe('/audit-store');
  });

  it('finishing dispatches only ONBOARDING_COMPLETE and goes to the dashboard, not a fixture route', () => {
    store.state = liveState(false);
    store.state.onboarding.audit = { firstAuditAt: '2026-12-14T10:40:17.000Z', running: false, stage: null };
    const { container } = mount('finish');
    expect(container.textContent).not.toMatch(/Simulated/);
    fireEvent.click(screen.getByText('Finish and start first audit'));
    expect(store.dispatch.mock.calls.map(([a]) => a.type)).toEqual(['ONBOARDING_COMPLETE']);
    expect(screen.getByTestId('where').textContent).toBe('/dashboard');
  });

  it('blocks finishing, without dispatching, while approval has not been chosen', () => {
    const s = liveState(false);
    s.onboarding.setup.automationConsent = '';
    store.state = s;
    mount('finish');
    fireEvent.click(screen.getByText('Finish and start first audit'));
    expect(store.dispatch.mock.calls.filter(([a]) => a.type === 'ONBOARDING_COMPLETE')).toHaveLength(0);
    expect(screen.getByRole('alert').textContent).toBe('Choose how changes to your store are approved.');
  });

  it('a finished setup saves its changed answers through the server and does not claim success itself', () => {
    store.state = liveState(true);
    mount('finish');
    fireEvent.click(screen.getByText('Save changes'));
    expect(store.dispatch.mock.calls.map(([a]) => a.type)).toEqual(['ONBOARDING_SAVE']);
    expect(screen.queryByText('Onboarding answers saved')).toBeNull();
  });
});

describe('Onboarding in the demo', () => {
  it('keeps its simulated sync, fixture prefill and fixture audit route', () => {
    const demo = buildInitialState('returning');
    demo.onboarding.completed = false;
    demo.onboarding.step = 5;
    demo.onboarding.setup = { ...demo.onboarding.setup, industries: ['home-furniture'], markets: ['US'], language: 'en', improveFirst: ['search-snippets'], targetKeywords: ['oak dining table'], competitors: ['oakandlinen.test'], crawlerPolicy: 'allow-all', publishAiFiles: false };
    store.state = demo; store.isLive = false;
    const { container } = mount('goals');
    expect(container.textContent).toMatch(/Searches \/ month/);
    expect(container.textContent).toMatch(/oak dining table/);
  });

  it('finishes the demo as before: unchanged actions and the fixture audit page', () => {
    const demo = buildInitialState('returning');
    demo.onboarding.completed = false;
    demo.onboarding.step = 5;
    demo.onboarding.setup = { ...demo.onboarding.setup, industries: ['home-furniture'], markets: ['US'], language: 'en', improveFirst: ['search-snippets'], targetKeywords: ['oak dining table'], competitors: [], crawlerPolicy: 'allow-all', publishAiFiles: false };
    store.state = demo; store.isLive = false;
    mount('finish');
    fireEvent.click(screen.getByText('Finish and run first audit'));
    expect(store.dispatch.mock.calls.map(([a]) => a.type)).toEqual(['KEYWORDS_TRACK', 'ONBOARDING_COMPLETE', 'START_SCAN']);
    expect(screen.getByTestId('where').textContent).toBe('/dashboard/audits/scan-015');
  });
});
