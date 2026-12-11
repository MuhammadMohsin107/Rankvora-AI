import { useEffect, useState, type ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { CircleCheck, LoaderCircle, OctagonAlert, X, type LucideIcon } from 'lucide-react';
import { dismissAuditRunError, useAuditCompletion, useAuditRun } from '../../data/useAuditRun';
import Button from '../polaris/Button';

/** How long the "analysis complete" confirmation stays up. Only the confirmation is timed. */
const COMPLETE_NOTICE_MS = 5000;

/**
 * The analysis banner: what Rankvora AI is doing right now, wherever the customer is in the app.
 *
 * It is driven by the audit job itself (data/useAuditRun.ts) and by nothing else. While a run is
 * going it shows the job's own progress and the step it is on, with the counts read so far; the
 * moment the run ends it is replaced by what happened — a confirmation that the results are up to
 * date, or the reason the run failed. Nothing here is a timer standing in for progress: the only
 * timer is the one that takes the confirmation away again.
 *
 * It sits in the app shell, above the page, so it is the same on every page and survives moving
 * between them — the run goes on server-side whichever page is open.
 *
 * Drawn as the Dashboard draws its alert, in the same column as the page under it. The progress bar
 * and the buttons are Polaris's, as everywhere else.
 */

const TONES = {
  running: { card: 'border-brand-200 bg-brand-50', icon: 'text-brand-700', title: 'text-surface-950' },
  failed: { card: 'border-viz-critical/25 bg-viz-critical/5', icon: 'text-viz-critical', title: 'text-viz-critical-ink' },
  complete: { card: 'border-viz-good/30 bg-viz-good/5', icon: 'text-viz-good', title: 'text-viz-good-ink' },
} as const;

/** One message across the top of the page: an icon, what happened, and what can be done about it. */
function Notice({
  tone,
  icon: Icon,
  spin = false,
  title,
  children,
  action,
  onDismiss,
}: {
  tone: keyof typeof TONES;
  icon: LucideIcon;
  spin?: boolean;
  title: string;
  children?: ReactNode;
  action?: ReactNode;
  onDismiss?: () => void;
}) {
  const look = TONES[tone];
  return (
    <div className={`mx-auto flex max-w-[1120px] flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border px-4 py-2.5 ${look.card}`}>
      <Icon size={18} className={`flex-shrink-0 ${look.icon} ${spin ? 'animate-spin motion-reduce:animate-none' : ''}`} aria-hidden="true" />
      <div className="min-w-0 flex-1 basis-56">
        <p className={`text-[12.5px] font-semibold ${look.title}`}>{title}</p>
        {children}
      </div>
      {action}
      {onDismiss && (
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Dismiss"
          className="flex h-7 w-7 flex-shrink-0 cursor-pointer items-center justify-center rounded-md text-surface-500 transition-colors hover:bg-surface-100 hover:text-surface-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
        >
          <X size={15} aria-hidden="true" />
        </button>
      )}
    </div>
  );
}

/** The page column's width and the side space <s-page> leaves around it, so the two edges line up. */
const frame = 'w-full pl-4 pr-1 pt-3';

export default function AnalysisBanner() {
  const { running, progress, stage, error, run } = useAuditRun();
  const navigate = useNavigate();
  const [showComplete, setShowComplete] = useState(false);
  const { pathname } = useLocation();

  // A run that finished: confirm it, briefly. Cleared at once when the next run begins.
  useAuditCompletion(() => setShowComplete(true));
  useEffect(() => {
    if (!showComplete) return undefined;
    const timer = window.setTimeout(() => setShowComplete(false), COMPLETE_NOTICE_MS);
    return () => window.clearTimeout(timer);
  }, [showComplete]);
  useEffect(() => { if (running) setShowComplete(false); }, [running]);

  // A failure belongs to the page it happened on; moving to another page puts it away.
  useEffect(() => { dismissAuditRunError(); }, [pathname]);

  if (running) {
    return (
      <div role="status" aria-live="polite" aria-label="Analysis in progress" className={frame}>
        <Notice tone="running" icon={LoaderCircle} spin title="Analysis in progress">
          {/* The job's own account of what it is reading, with real counts. Before the first step
              reports there is nothing more to say than that it is starting. */}
          <p className="text-[12px] leading-snug text-surface-700">
            {stage ?? 'Starting the analysis'}
            {progress > 0 ? ` (${progress}%)` : ''}
          </p>
          {/* The bar is the job's progress and nothing else: it appears once the job has reported some. */}
          {progress > 0 && (
            <div className="mt-1.5">
              <s-progress value={progress} max={100} accessibilityLabel="Analysis progress" />
            </div>
          )}
        </Notice>
      </div>
    );
  }

  if (error) {
    return (
      <div role="alert" className={frame}>
        <Notice
          tone="failed"
          icon={OctagonAlert}
          title="The analysis did not finish"
          onDismiss={dismissAuditRunError}
          action={error.needsConnection ? (
            <Button variant="secondary" onClick={() => navigate('/integrations')}>Connect your store</Button>
          ) : (
            // The same real analysis the Re-analyze buttons start; nothing is retried on its own.
            <Button variant="secondary" onClick={() => void run()}>Try again</Button>
          )}
        >
          {/* The server's message is a sentence with or without its full stop; this one line holds both. */}
          <p className="text-[12px] leading-snug text-surface-700">
            {/[.!?…]$/.test(error.message.trim()) ? error.message.trim() : `${error.message.trim()}.`} Your previous results are unchanged.
          </p>
        </Notice>
      </div>
    );
  }

  if (showComplete) {
    return (
      <div role="status" aria-live="polite" className={frame}>
        <Notice tone="complete" icon={CircleCheck} title="Analysis complete" onDismiss={() => setShowComplete(false)} />
      </div>
    );
  }

  return null;
}
