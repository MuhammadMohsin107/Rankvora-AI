import { useEffect, useState } from 'react';
import { BrowserRouter, Routes, Route, Navigate, useLocation } from 'react-router-dom';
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
import { AUDIT_STORE_PATH, allowedBeforeFirstAudit, hasFirstAudit, needsFirstAudit } from './state/firstAudit';
import { ErrorBoundary } from './components/ErrorBoundary';
import { Notice } from './components/viz';
import { PageSkeleton, skeletonVariant } from './components/Skeleton';
import { useGoogleReturn } from './data/googleReturn';

/** Before the app's frame exists: the skeleton of the page being opened, with the frame's own spacing. */
function StartingSkeleton({ label }: { label: string }) {
  const { pathname } = useLocation();
  return <div className="rv-skel-boot rv-app rv-container"><PageSkeleton variant={skeletonVariant(pathname)} label={label} /></div>;
}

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
  return <StartingSkeleton label="Loading Polaris components" />;
}

function SignedOutEntry() {
  const { status } = useAuth();
  if (status === 'loading') return <StartingSkeleton label="Loading your session" />;
  if (status === 'authenticated') return <Navigate to="/" replace />;
  if (isEmbedded()) return <EmbeddedUnavailable />;
  return <OpenFromShopify />;
}

function AppRoutes() {
  useAppLinkInterception('app-main');
  useSlotAssignmentFix('app-main');
  usePolarisChangeOnce('app-main');
  usePolarisTableBorders();
  const { state, syncStatus, isLive, loadProblem, refreshLive } = useStore();
  const location = useLocation();
  // Google sends the merchant back here once they have approved; the connection is made from this signed-in session.
  useGoogleReturn(isLive, refreshLive);
  if (isLive && syncStatus === 'loading' && !state.store.name) {
    return <PageSkeleton variant={skeletonVariant(location.pathname)} label="Loading store data" />;
  }
  // Without the store and the setup answers, an unreachable server looks exactly like a store that is not set up.
  // Say so, rather than sending the merchant through setup again.
  if (isLive && syncStatus === 'error') {
    return (
      <div className="host-loading" role="alert">
        <p>{loadProblem ?? 'Rankvora could not load your store.'}</p>
        <s-button variant="primary" onClick={refreshLive}>Try again</s-button>
      </div>
    );
  }
  const completed = state.onboarding.completed;
  // A connected store whose first analysis has not finished goes to the page that runs it, whatever it asked for.
  // The decision is the server's (firstAuditAt); until the server has answered, nothing is decided from it.
  const awaitingAudit = needsFirstAudit(state, isLive);
  if (awaitingAudit && !allowedBeforeFirstAudit(location.pathname, location.search)) return <Navigate to={AUDIT_STORE_PATH} replace />;
  const home = isLive && state.onboarding.audit ? (hasFirstAudit(state) ? '/dashboard' : AUDIT_STORE_PATH) : completed ? '/dashboard' : '/onboarding';
  return (
    <>
      {isLive && loadProblem && (
        <Notice tone="warning" heading="Some of your data could not be loaded">
          <s-paragraph>{loadProblem}</s-paragraph>
          <s-button slot="primary-action" onClick={refreshLive}>Try again</s-button>
        </Notice>
      )}
      <ErrorBoundary resetKey={location.pathname}>
        <Routes>
          <Route path="/" element={<Navigate to={home} replace />} />
          {routeElements()}
        </Routes>
      </ErrorBoundary>
    </>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <ToastProvider>
          <StoreProvider>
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
          </StoreProvider>
        </ToastProvider>
      </AuthProvider>
    </BrowserRouter>
  );
}
