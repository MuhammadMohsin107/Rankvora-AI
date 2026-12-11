import { useState, type ReactNode } from 'react';
import { TriangleAlert } from 'lucide-react';
import EmptyState from '../layout/EmptyState';
import Button from '../polaris/Button';
import { cardClass } from '../dashboard/scoreTone';

/** The pieces the three publishing panels share. */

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

export function LoadFailed({ heading, error, onRetry }: { heading: string; error: Error; onRetry: () => void }) {
  return (
    <div role="alert">
      <EmptyState icon={TriangleAlert} tone="critical" title={heading} action={<Button variant="secondary" onClick={onRetry}>Try again</Button>}>
        {error.message}
      </EmptyState>
    </div>
  );
}

/** Why the last action did not happen. Stays on screen, unlike a pop-up. */
export function ActionError({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <p role="alert" className="rounded-md bg-critical-50 px-2.5 py-2 text-[12px] leading-snug text-critical-700">
      {message}
    </p>
  );
}

/** Copies text, and says so only when the browser really took it. */
export function CopyButton({ value, label }: { value: string; label: string }) {
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle');
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setState('copied');
    } catch {
      setState('failed');
    }
    window.setTimeout(() => setState('idle'), 2500);
  };
  return (
    <Button variant="secondary" onClick={() => void copy()} accessibilityLabel={`Copy ${label}`}>
      {state === 'copied' ? 'Copied' : state === 'failed' ? 'Select and copy by hand' : 'Copy'}
    </Button>
  );
}

export function downloadText(filename: string, content: string) {
  const url = URL.createObjectURL(new Blob([content], { type: 'text/plain;charset=utf-8' }));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  URL.revokeObjectURL(url);
}

export function Steps({ children }: { children: ReactNode }) {
  return <ol className="list-decimal space-y-1 pl-5 text-[12px] leading-[1.55] text-surface-700">{children}</ol>;
}

export const code = 'rounded bg-surface-100 px-1 py-px font-mono text-[11px] text-surface-800';

export const when = (iso: string) => new Date(iso).toLocaleString();

export const messageOf = (error: unknown) => (error instanceof Error ? error.message : 'Something went wrong. Please try again.');
