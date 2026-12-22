import { act, render, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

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
    hydrateLiveStateDetailed: vi.fn(async () => ({ state: live.make!() as import('../../state/types').StoreState, problem: null })),
  };
});

import * as backendSync from '../../state/backendSync';
import { StoreProvider } from '../../state/store';
import { ToastProvider } from '../../host/Toast';
import { Seo } from './Seo';

async function visit(path: string) {
  render(
    <ToastProvider><StoreProvider><MemoryRouter initialEntries={[path]}><Routes><Route path="/seo/:tab?" element={<Seo />} /></Routes></MemoryRouter></StoreProvider></ToastProvider>,
  );
  await waitFor(() => expect(backendSync.hydrateLiveStateDetailed).toHaveBeenCalled());
  await act(async () => { await Promise.resolve(); });
}

const body = () => document.body.textContent ?? '';

beforeEach(() => {
  vi.clearAllMocks();
  live.make = () => {
    const s = backendSync.createEmptyLiveState(null);
    s.store.name = 'Acme Store';
    s.store.domain = 'acme-store.com';
    return s;
  };
});

describe('an area no audit check covers, on a connected store (Backlinks)', () => {
  it('has no page: its address shows the SEO overview', async () => {
    await visit('/seo/backlinks');
    expect(body()).toContain('SEO issues');
    expect(body()).not.toContain('Monitor backlinks');
    expect(body()).not.toContain('Not supported yet');
  });

  it('is not listed or named on the SEO overview', async () => {
    await visit('/seo');
    expect(body()).toContain('Meta title');
    expect(body()).not.toMatch(/backlinks|local seo|social previews|international|headings & structure/i);
  });

  it('an area an audit check does cover still names its source and keeps its settings', async () => {
    await visit('/seo/title-tags');
    expect(body()).toContain('Source:');
    expect(body()).toMatch(/Not analyzed yet|Last analyzed/);
  });
});
