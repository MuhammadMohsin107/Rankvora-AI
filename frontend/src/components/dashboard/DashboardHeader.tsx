import { Download, ExternalLink, HelpCircle } from 'lucide-react';
import { formatLastUpdated } from '../../data/dashboard/dashboard.repository';
import type { DashboardData } from '../../data/dashboard/dashboard.types';
import PageHeader from '../layout/PageHeader';
import Button from '../polaris/Button';
import NotificationsLink from '../notifications/NotificationsLink';

/**
 * The page's title, one line saying what the page is and which store it is about, the way to the
 * notifications, and the two page-level actions. Re-analyze is not here: it sits on the score it renews (HealthHero).
 */
export default function DashboardHeader({
  data,
  onShowScoring,
  onExport,
  exporting,
}: {
  data: DashboardData;
  onShowScoring: () => void;
  onExport: () => void;
  exporting: boolean;
}) {
  const host = data.storeUrl.replace(/^https?:\/\//, '').replace(/\/$/, '');
  const link = /^https?:\/\//.test(data.storeUrl) ? data.storeUrl : null;
  const analyzed = data.lastUpdated ? formatLastUpdated(data.lastUpdated) : null;

  return (
    <PageHeader
      title="Dashboard"
      description={
        <p>
          What is healthy, what changed and what to fix next
          {data.storeName && (
            <>
              {' '}for <span className="font-medium text-surface-900">{data.storeName}</span>
            </>
          )}
          {host ? (
            <>
              {' '}
              {/* Brackets, address and full stop stay together on one line. */}
              <span className="whitespace-nowrap">
                (
                {link ? (
                  <a href={link} target="_blank" rel="noreferrer" className="hover:text-brand-700 hover:underline">
                    {host}
                    <ExternalLink size={10} className="ml-0.5 inline align-baseline" aria-hidden="true" />
                  </a>
                ) : (
                  host
                )}
                ).
              </span>
            </>
          ) : '.'}
          {analyzed && ` Analyzed ${analyzed === 'Just now' ? 'just now' : analyzed}.`}
        </p>
      }
      actions={
        <>
        <NotificationsLink />
        <Button variant="secondary" onClick={onShowScoring}>
          <span className="inline-flex items-center gap-1.5">
            <HelpCircle size={14} aria-hidden="true" />
            How scoring works
          </span>
        </Button>
        <Button variant="secondary" onClick={onExport} loading={exporting}>
          <span className="inline-flex items-center gap-1.5">
            <Download size={14} aria-hidden="true" />
            Export report
          </span>
        </Button>
        </>
      }
    />
  );
}
