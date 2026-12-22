import { act, render, screen } from '@testing-library/react';
import { useEffect, type ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { authState } = vi.hoisted(() => ({
  authState: { status: 'authenticated' as const, user: { id: 1, fullName: 'Test Merchant', email: 'merchant@store.test' } },
}));

vi.mock('../context/AuthContext', () => ({
  AuthProvider: ({ children }: { children: ReactNode }) => children,
  useAuth: () => authState,
  useOptionalAuth: () => authState,
}));

vi.mock('./backendSync', async (importActual) => {
  const actual = await importActual<typeof import('./backendSync')>();
  return {
    ...actual,
    hydrateLiveStateDetailed: vi.fn(async () => {
      const s = actual.createEmptyLiveState(null);
      s.store.name = 'Acme Store';
      return { state: s, problem: null };
    }),
  };
});

import * as backendSync from './backendSync';
import * as kwRepo from '../data/keywords.repository';
import { StoreProvider, useStore, type Action } from './store';
import { ToastProvider, useToast } from '../host/Toast';

let api: ReturnType<typeof useStore>;
let toast: ReturnType<typeof useToast>;
function Probe() {
  api = useStore();
  toast = useToast();
  useEffect(() => undefined);
  return <div data-testid="name">{api.state.store.name || 'empty'}</div>;
}
const mount = async () => {
  render(<ToastProvider><StoreProvider><Probe /></StoreProvider></ToastProvider>);
  await screen.findByText('Acme Store');
};
/** What a page does: dispatch, then announce success in the same handler. */
const pageClicks = (action: Action, successText: string) => act(() => { api.dispatch(action); toast(successText); });

describe('a connected store never claims what the server did not do', () => {
  beforeEach(() => { vi.restoreAllMocks(); });

  it('refuses an action with no server operation, leaves state alone and shows no success message', async () => {
    await mount();
    pageClicks({ type: 'CONNECT', id: 'clarity', propertyId: 'x' }, 'Published to your blog');
    expect(await screen.findByText(backendSync.NOT_CONNECTED_MESSAGE)).toBeTruthy();
    expect(screen.queryByText('Published to your blog')).toBeNull();
  });

  it('says the server answered only after it did, and refreshes the data without blanking the app', async () => {
    let finish: () => void = () => undefined;
    vi.spyOn(kwRepo, 'trackKeywords').mockImplementation(() => new Promise((resolve) => { finish = () => resolve({}); }));
    await mount();
    pageClicks({ type: 'KEYWORDS_TRACK', keywords: ['linen bedding'] }, 'Keywords added to the rank tracker');
    expect(screen.queryByText('Keywords added to the rank tracker')).toBeNull();
    expect(screen.queryByText('1 keyword added to the rank tracker')).toBeNull();
    await act(async () => { finish(); });
    expect(await screen.findByText('1 keyword added to the rank tracker')).toBeTruthy();
    expect(screen.getByTestId('name').textContent).toBe('Acme Store');
  });

  it('reports the server failure instead of a success', async () => {
    vi.spyOn(kwRepo, 'trackKeywords').mockRejectedValue(new Error('Keyword limit reached'));
    await mount();
    pageClicks({ type: 'KEYWORDS_TRACK', keywords: ['x'] }, 'Keywords added to the rank tracker');
    expect(await screen.findByText('Keyword limit reached')).toBeTruthy();
    expect(screen.queryByText('Keywords added to the rank tracker')).toBeNull();
  });

  it('applies form-field edits in the browser without announcing anything', async () => {
    await mount();
    act(() => api.dispatch({ type: 'SETUP_SET', patch: { brandName: 'Acme' } }));
    expect(api.state.onboarding.setup.brandName).toBe('Acme');
  });
});
