import { render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { authState, embeddedState } = vi.hoisted(() => ({
  authState: {
    status: 'authenticated' as 'loading' | 'authenticated' | 'unauthenticated',
    user: { id: 1, fullName: 'Test Merchant', email: 'merchant@store.test' },
    openFailure: null as string | null,
  },
  embeddedState: { embedded: false },
}));

vi.mock('./context/AuthContext', () => ({
  AuthProvider: ({ children }: { children: ReactNode }) => children,
  useAuth: () => authState,
  useOptionalAuth: () => authState,
}));

vi.mock('./lib/embedded', async (importActual) => {
  const actual = await importActual<typeof import('./lib/embedded')>();
  return {
    ...actual,
    isEmbedded: () => embeddedState.embedded,
  };
});

vi.mock('./state/backendSync', async (importActual) => {
  const actual = await importActual<typeof import('./state/backendSync')>();
  return {
    ...actual,
    hydrateLiveStateDetailed: vi.fn(async () => {
      const s = actual.createEmptyLiveState(null);
      s.store.name = 'Acme Store';
      s.store.myshopifyDomain = 'acme-store.myshopify.com';
      s.onboarding.completed = true;
      return { state: s, problem: null };
    }),
  };
});

vi.mock('./pages/routeElements', async () => {
  const { Route } = await import('react-router-dom');
  return {
    routeElements: () => [
      <Route key="ob" path="/onboarding/:tab?" element={<p>route: onboarding</p>} />,
      <Route key="dash" path="/dashboard" element={<p>route: dashboard</p>} />,
      <Route key="seo" path="/seo/:tab?" element={<p>route: seo</p>} />,
      <Route key="content" path="/content/:tab?" element={<p>route: content</p>} />,
      <Route key="speed" path="/speed/:tab?" element={<p>route: speed</p>} />,
      <Route key="ai" path="/ai/:tab?" element={<p>route: ai</p>} />,
      <Route key="int" path="/integrations/:tab?" element={<p>route: integrations</p>} />,
      <Route key="bill" path="/billing" element={<p>route: billing</p>} />,
      <Route key="sup" path="/support" element={<p>route: support</p>} />,
    ],
  };
});

import App from './App';

function visit(path: string) {
  window.history.pushState({}, '', path);
  return render(<App />);
}

beforeEach(() => {
  authState.status = 'authenticated';
  authState.openFailure = null;
  embeddedState.embedded = false;
  if (!customElements.get('s-page')) {
    customElements.define('s-page', class extends HTMLElement { });
  }
});

describe('App integration routing and auth gates', () => {
  it('redirects standalone unauthenticated visitors to /login (OpenFromShopify)', async () => {
    authState.status = 'unauthenticated';
    visit('/dashboard');
    expect(await screen.findByPlaceholderText('my-store.myshopify.com')).toBeInTheDocument();
  });

  it('shows EmbeddedUnavailable inside Shopify admin when session fails', async () => {
    authState.status = 'unauthenticated';
    authState.openFailure = 'APP_BRIDGE_MISSING';
    embeddedState.embedded = true;
    visit('/dashboard');
    expect(await screen.findByRole('alert')).toHaveTextContent(/ad blocker|Shopify admin/i);
  });

  it.each([
    ['/dashboard', 'route: dashboard'],
    ['/seo/title-tags', 'route: seo'],
    ['/content/products', 'route: content'],
    ['/speed/image-optimization', 'route: speed'],
    ['/ai/visibility', 'route: ai'],
    ['/integrations', 'route: integrations'],
    ['/billing', 'route: billing'],
    ['/support', 'route: support'],
  ])('renders %s inside the authenticated shell', async (path, expected) => {
    visit(path);
    expect(await screen.findByText(expected)).toBeInTheDocument();
  });

  it('renders embedded <s-app-nav> links instead of simulated sidebar when embedded', async () => {
    embeddedState.embedded = true;
    const { container } = visit('/dashboard');
    expect(await screen.findByText('route: dashboard')).toBeInTheDocument();
    expect(container.querySelector('s-app-nav')).not.toBeNull();
    expect(container.querySelector('.host-sidebar')).toBeNull();
  });
});

