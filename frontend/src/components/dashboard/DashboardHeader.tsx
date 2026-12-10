import { Download, ExternalLink, HelpCircle } from 'lucide-react';
import { formatLastUpdated } from '../../data/dashboard/dashboard.repository';
import type { DashboardData } from '../../data/dashboard/dashboard.types';
import Button from '../polaris/Button';

/**
 * The page's title, one line saying what the page is and which store it is about, and the two
 * page-level actions. Re-analyze is not here: it sits on the score it renews (HealthHero).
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
    <header className="flex flex-col gap-2.5 @2xl:flex-row @2xl:items-end @2xl:justify-between">
      <div className="min-w-0">
        <h1 className="text-[20px] font-semibold tracking-[-0.02em] text-surface-950">Dashboard</h1>
        <p className="mt-0.5 max-w-[68ch] text-[12px] leading-relaxed text-surface-600">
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
      </div>
      <div className="flex flex-shrink-0 flex-wrap gap-2">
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
      </div>
    </header>
  );
}
