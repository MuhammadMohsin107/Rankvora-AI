import type { ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { isEmbedded } from '../../lib/embedded';
import EmbeddedUnavailable from './EmbeddedUnavailable';
import { PageSkeleton, skeletonVariant } from '../Skeleton';

/**
 * Gate for every in-app route. While the session is resolving it renders the
 * page's skeleton rather than the login screen, so an already-signed-in customer never sees
 * a flash of "signed out" on reload.
 *
 * This is a UX guard only — it is NOT the security boundary. Authorization is enforced
 * server-side on every endpoint; bypassing this component reveals no data.
 */
export default function RequireAuth({ children }: { children: ReactNode }) {
  const { status } = useAuth();
  const { pathname } = useLocation();

  if (status === 'loading') {
    // No background of its own: inside the Shopify admin the page is transparent and the admin's surface shows through.
    return <div className="rv-skel-boot rv-app rv-container"><PageSkeleton variant={skeletonVariant(pathname)} label="Loading your session" /></div>;
  }

  if (status === 'unauthenticated') {
    // Inside the Shopify admin there is no sign-in page to send anyone to: say what went wrong.
    if (isEmbedded()) return <EmbeddedUnavailable />;
    return <Navigate to="/login" replace />;
  }

  return <>{children}</>;
}
