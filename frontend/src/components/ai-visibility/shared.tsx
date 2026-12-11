import { TriangleAlert } from 'lucide-react';
import EmptyState from '../layout/EmptyState';
import Button from '../polaris/Button';
import { cardClass } from '../dashboard/scoreTone';

/** The states every AI visibility card has in common, and how a rate and an address are written. */

export function Loading({ label }: { label: string }) {
  return (
    <div className={`${cardClass} space-y-3 p-4`} role="status" aria-busy="true">
      <span className="sr-only">{label}</span>
      <div className="skeleton h-3.5 w-40" />
      <div className="skeleton h-10 w-full rounded-lg" />
      <div className="skeleton h-10 w-full rounded-lg" />
    </div>
  );
}

export function LoadFailed({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div role="alert">
      <EmptyState icon={TriangleAlert} tone="critical" title="This could not be loaded" action={<Button variant="secondary" onClick={onRetry}>Try again</Button>}>
        {message}
      </EmptyState>
    </div>
  );
}

export const percent = (value: number) => `${Math.round(value * 100)}%`;

export const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });

export const when = (iso: string) => new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

/** An address an assistant reported. Only web addresses become links. */
export function ExternalLink({ url, children }: { url: string; children: string }) {
  if (!/^https?:\/\//i.test(url)) return <span className="break-all">{children}</span>;
  return (
    <a href={url} target="_blank" rel="noreferrer noopener" className="break-all text-brand-700 hover:underline">
      {children}
    </a>
  );
}

/**
 * Google's Search Suggestions block, which has to be shown beside an answer grounded in Google Search.
 * It is Google's HTML, so it runs in a frame with no scripts and no access to this page.
 */
export function SearchSuggestions({ html }: { html: string }) {
  return <iframe title="Google Search suggestions" srcDoc={html} sandbox="allow-popups allow-popups-to-escape-sandbox" className="h-16 w-full border-0" />;
}
