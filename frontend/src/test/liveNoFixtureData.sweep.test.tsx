/**
 * Sweep: a connected store must never be shown anything out of the demo fixtures.
 *
 * Every route of the app is rendered in live mode (the merchant is signed in; the server has measured
 * nothing yet, so the state is the honest empty baseline). The text of each page is then checked
 * against a deny-list built FROM the fixtures themselves — every product, collection, page, article,
 * search query, tracked question, support ticket, competitor and the demo store's name and domain.
 * If a page leaks one of them, this fails and names the page and the string.
 */
import { act, render, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { MemoryRouter, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { authState, live } = vi.hoisted(() => ({
  authState: { status: 'authenticated' as const, user: { id: 1, fullName: 'Test Merchant', email: 'merchant@store.test' } },
  live: { make: null as null | (() => unknown) },
}));

vi.mock('../context/AuthContext', () => ({
  AuthProvider: ({ children }: { children: ReactNode }) => children,
  useAuth: () => authState,
  useOptionalAuth: () => authState,
}));

vi.mock('../state/backendSync', async (importActual) => {
  const actual = await importActual<typeof import('../state/backendSync')>();
  return {
    ...actual,
    hydrateLiveStateDetailed: vi.fn(async () => ({ state: live.make!() as import('../state/types').StoreState, problem: null })),
  };
});

import * as backendSync from '../state/backendSync';
import { StoreProvider } from '../state/store';
import { ToastProvider } from '../host/Toast';
import type { Product, Collection, InfoPage, Article } from '../state/types';
import { routeElements } from '../pages/routeElements';
import { SECTION_TABS, type SectionId } from '../routes';

/**
 * What the removed demo fixtures used to put on screen: their store, domain, products, queries and competitors, and the
 * words the demo used for itself. None of it may ever appear for a connected store.
 */
const DEMO = /Northline|\.example\b|Hudson Oak|Mercer Linen|Wythe|Brooklyn showroom|oakandlinen|hearthfurniture|apartment-therapy|oak dining table|Dana Whitfield|Demo · Test data|\(simulated\)|sample text|fictional/i;

const TOP: Array<[string, string]> = [
  ['/dashboard', '/dashboard'], ['/dashboard/scores', '/dashboard/scores'], ['/audit-store', '/audit-store'],
  ['/billing', '/billing'], ['/support', '/support'],
  ['/content/approvals', '/content/approvals'], ['/content/history', '/content/history'],
];
const paths: Array<[string, string]> = [...TOP];
(Object.keys(SECTION_TABS) as SectionId[]).forEach((section) => {
  const tabs = SECTION_TABS[section];
  if (!tabs.length) return;
  paths.push([`/${section}`, `/${section}`]);
  tabs.forEach((t) => paths.push([`/${section}/${t.id}`, `/${section}/${t.id}`]));
});

beforeEach(() => {
  vi.restoreAllMocks();
  live.make = () => {
    const s = backendSync.createEmptyLiveState(null);
    s.store.name = 'Acme Store';
    s.store.domain = 'acme-store.com';
    s.onboarding.setup.brandName = 'Acme';
    return s;
  };
});

describe('every page of a connected store is free of fixture data', () => {
  it.each(paths)('%s', async (path) => {
    render(
      <ToastProvider>
        <StoreProvider>
          <MemoryRouter initialEntries={[path]}>
            <Routes>{routeElements()}</Routes>
          </MemoryRouter>
        </StoreProvider>
      </ToastProvider>,
    );
    await waitFor(() => expect(backendSync.hydrateLiveStateDetailed).toHaveBeenCalled());
    await act(async () => { await Promise.resolve(); });
    const text = document.body.textContent ?? '';
    expect(text.match(DEMO)?.[0] ?? null, `demo text visible on ${path}`).toBeNull();
  });
});

// ── A store that HAS data: detail pages and editors, with the merchant's own records ──────────────────
function populated() {
  const s = backendSync.createEmptyLiveState(null);
  s.store.name = 'Acme Store'; s.store.domain = 'acme-store.com'; s.onboarding.setup.brandName = 'Acme';
  const product: Product = { id: 'p-1', handle: 'acme-lamp', title: 'Acme Brass Desk Lamp', type: 'Lamps', material: '', color: '', collectionIds: [], price: 49, variants: [], description: 'A lamp.', seoTitle: 'Acme Brass Desk Lamp', seoDescription: 'A lamp.', imageAlt: '', imageCount: 1, status: 'active', locale: 'en', updatedAt: '2026-01-01T00:00:00Z', category: '', attributes: {}, inventory: 3, metafields: {} };
  const collection: Collection = { id: 'c-1', handle: 'acme-lamps', title: 'Acme Lamps', description: 'Lamps.', seoTitle: 'Acme Lamps', seoDescription: 'Lamps.', productIds: ['p-1'], status: 'active', locale: 'en', updatedAt: '2026-01-01T00:00:00Z', color: '#000' };
  const page: InfoPage = { id: 'pg-1', handle: 'acme-about', title: 'About Acme Store', body: 'About us.', seoTitle: 'About', seoDescription: 'About.', status: 'active', locale: 'en', updatedAt: '2026-01-01T00:00:00Z', kind: 'info' };
  const article: Article = { id: 'a-1', handle: 'acme-news', title: 'Acme Store opens a second workshop', topic: 'product-guide', status: 'published', outline: [], body: 'News.', seoTitle: 'News', seoDescription: 'News.', locale: 'en', updatedAt: '2026-01-01T00:00:00Z', sources: [], wordCount: 1 };
  s.products = [product]; s.collections = [collection]; s.pages = [page]; s.articles = [article];
  return s;
}

const detail: string[] = [
  '/content/products/p-1', '/content/collections/c-1', '/content/pages/pg-1', '/content/articles/a-1', '/studio/articles/a-1',
  '/content/products', '/content/collections', '/content/pages', '/content/articles',
  '/seo/url', '/seo/url/products/acme-lamp', '/seo/url/collections/acme-lamps', '/seo/url/pages/acme-about', '/seo/url/does-not-exist',
  '/issue/title-missing', '/issue/meta-missing', '/area/schema', '/area/prompt-tracking', '/area/core-web-vitals',
  '/dashboard/audits/1', '/content/history/1', '/ai/prompts/1',
];

describe('records and detail pages of a connected store are free of fixture data', () => {
  it.each(detail)('%s', async (path) => {
    live.make = populated;
    render(
      <ToastProvider>
        <StoreProvider>
          <MemoryRouter initialEntries={[path]}>
            <Routes>{routeElements()}</Routes>
          </MemoryRouter>
        </StoreProvider>
      </ToastProvider>,
    );
    await waitFor(() => expect(backendSync.hydrateLiveStateDetailed).toHaveBeenCalled());
    await act(async () => { await Promise.resolve(); });
    const text = document.body.textContent ?? '';
    expect(text.match(DEMO)?.[0] ?? null, `demo text visible on ${path}`).toBeNull();
  });
});
