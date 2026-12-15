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
    hydrateLiveStateDetailed: vi.fn(async () => ({ state: live.make!() as import('../../state/types').DemoState, problem: null })),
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
  it('says plainly that it is not measured', async () => {
    await visit('/seo/backlinks');
    expect(body()).toContain('Not measured yet');
    expect(body()).toContain('Rankvora does not measure this yet');
    expect(body()).toContain('Not supported yet');
  });

  it('does not cite a data source it never read, nor a "last analyzed" time', async () => {
    await visit('/seo/backlinks');
    expect(body()).not.toContain('included with Rankvora');
    expect(body()).not.toMatch(/Source: Backlink data/);
    expect(body()).not.toMatch(/Last analyzed/);
    expect(body()).toContain('Not part of any audit yet');
  });

  it('does not promise a backlink snapshot "with the first audit", and offers no settings that would do nothing', async () => {
    await visit('/seo/backlinks');
    expect(body()).not.toContain('No backlink snapshot yet');
    expect(body()).not.toContain('collected with the first audit');
    expect(body()).not.toContain('Monitor backlinks');
    expect(body()).not.toContain('Lost link alerts');
  });

  it('an area an audit check does cover still names its source and keeps its settings', async () => {
    await visit('/seo/title-tags');
    expect(body()).toContain('Source:');
    expect(body()).toMatch(/Not analyzed yet|Last analyzed/);
  });
});
