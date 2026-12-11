import { useLocation } from 'react-router-dom';
import { Compass } from 'lucide-react';
import AppPage from '../components/polaris/AppPage';
import EmptyState from '../components/layout/EmptyState';
import Button from '../components/polaris/Button';

/**
 * Catch-all for URLs that match no route.
 *
 * Renders INSIDE AppShell on purpose: the customer keeps the sidebar and header, so a mistyped
 * or stale link is a wrong turn they can navigate out of, not a dead end. Previously these URLs
 * matched nothing in the inner router and left the main area completely blank, with only a
 * "No routes matched location" warning in the console to explain it.
 *
 * The path is echoed back because the most common cause is a stale bookmark or an out-of-date
 * link, and seeing which URL failed is what makes that diagnosable.
 */
export default function NotFound() {
  const { pathname } = useLocation();

  return (
    // The card is the page's heading, so the frame draws none of its own.
    <AppPage heading="Page not found" headingInContent>
      <div className="dashboard-shell @container py-10 motion-safe:animate-fade-in">
        <div className="mx-auto max-w-xl">
          <EmptyState
            icon={Compass}
            tone="neutral"
            title="Page not found"
            action={<Button variant="primary" to="/">Back to dashboard</Button>}
          >
            Nothing at <span className="break-all font-mono text-[12px] text-surface-800">{pathname}</span>.
          </EmptyState>
        </div>
      </div>
    </AppPage>
  );
}
