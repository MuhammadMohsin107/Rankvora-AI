import { useEffect, useId, useRef, type KeyboardEvent } from 'react';

/**
 * "Are you sure?", in place, for something that cannot be undone. Focus moves to Cancel when it
 * appears (so a second Enter does not delete), Escape cancels, and focus goes back where it was.
 */
export default function ConfirmBar({
  question,
  confirmLabel,
  busy,
  onConfirm,
  onCancel,
}: {
  question: string;
  confirmLabel: string;
  busy: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const questionId = useId();
  const cancelRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const returnTo = document.activeElement as HTMLElement | null;
    cancelRef.current?.focus();
    return () => {
      if (returnTo?.isConnected) returnTo.focus();
    };
  }, []);

  const escape = (event: KeyboardEvent) => {
    if (event.key === 'Escape') onCancel();
  };
  const button = 'cursor-pointer rounded-md px-2.5 py-1 text-[12px] font-semibold focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 disabled:cursor-default disabled:opacity-60';

  return (
    <div
      role="alertdialog"
      aria-labelledby={questionId}
      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-critical-200 bg-critical-50 px-3 py-2"
    >
      <p id={questionId} className="min-w-0 text-[12px] text-surface-900">{question}</p>
      <div className="flex flex-shrink-0 gap-1.5">
        <button ref={cancelRef} type="button" onClick={onCancel} onKeyDown={escape} disabled={busy} className={`${button} border border-surface-200 bg-surface-0 text-surface-800 hover:bg-surface-50`}>
          Cancel
        </button>
        <button type="button" onClick={onConfirm} onKeyDown={escape} disabled={busy} className={`${button} bg-critical-600 text-white hover:bg-critical-700`}>
          {busy ? 'Deleting…' : confirmLabel}
        </button>
      </div>
    </div>
  );
}
