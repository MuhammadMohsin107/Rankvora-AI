import { useEffect, useState } from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { StoreProvider, useStore } from './state/store';
import { AuthProvider, useAuth } from './context/AuthContext';
import RequireAuth from './components/auth/RequireAuth';
import EmbeddedUnavailable from './components/auth/EmbeddedUnavailable';
import OpenFromShopify from './pages/auth/OpenFromShopify';
import { isEmbedded } from './lib/embedded';
import { watchPolaris } from './lib/polaris';
import { ToastProvider } from './host/Toast';
import { HostFrame } from './host/HostFrame';
import { useAppLinkInterception, useSlotAssignmentFix, usePolarisChangeOnce, usePolarisTableBorders, ScrollToTop } from './components/nav';
import { routeElements } from './pages/routeElements';

function PolarisGate({ children }: { children: React.ReactNode }) {
  const [status, setStatus] = useState<'loading' | 'ready' | 'missing'>(customElements.get('s-page') ? 'ready' : 'loading');
  useEffect(() => {
    watchPolaris();
    if (status === 'ready') return;
    let done = false;
    customElements.whenDefined('s-page').then(() => { done = true; setStatus('ready'); });
    const t = window.setTimeout(() => { if (!done) setStatus('missing'); }, 8000);
    return () => window.clearTimeout(t);
  }, [status]);
  if (status === 'ready') return <>{children}</>;
  if (status === 'missing') {
    return (
      <div className="polaris-missing" role="alert">
        <h2>Polaris web components did not load</h2>
        <p>The app body is built on the real Polaris 2.0 custom elements served from <code>https://cdn.shopify.com/shopifycloud/polaris-2.0.js</code>. This preview environment appears to block that CDN, so the elements (<code>s-page</code>, <code>s-table</code>, …) never registered.</p>
        <p>Nothing is substituted in its place. Run the project where <code>cdn.shopify.com</code> is reachable (for example <code>npm run dev</code> on a normal connection) and reload.</p>
      </div>
    );
  }
  return <div className="host-loading">Loading Polaris components…</div>;
}

function SignedOutEntry() {
  const { status } = useAuth();
  if (status === 'loading') return <div className="host-loading">Loading your session…</div>;
  if (status === 'authenticated') return <Navigate to="/" replace />;
  if (isEmbedded()) return <EmbeddedUnavailable />;
  return <OpenFromShopify />;
}

function AppRoutes() {
  useAppLinkInterception('app-main');
  useSlotAssignmentFix('app-main');
  usePolarisChangeOnce('app-main');
  usePolarisTableBorders();
  const { state, syncStatus, isLive } = useStore();
  if (isLive && syncStatus === 'loading' && !state.store.name) {
    return <div className="host-loading">Loading store data…</div>;
  }
  const completed = state.onboarding.completed;
  return (
    <Routes>
      <Route path="/" element={<Navigate to={completed ? '/dashboard' : '/onboarding'} replace />} />
      {routeElements()}
    </Routes>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <StoreProvider>
          <ToastProvider>
            <PolarisGate>
              <ScrollToTop />
              <Routes>
                <Route path="/login" element={<SignedOutEntry />} />
                <Route
                  path="*"
                  element={
                    <RequireAuth>
                      <HostFrame>
                        <AppRoutes />
                      </HostFrame>
                    </RequireAuth>
                  }
                />
              </Routes>
            </PolarisGate>
          </ToastProvider>
        </StoreProvider>
      </AuthProvider>
    </BrowserRouter>
  );
}
