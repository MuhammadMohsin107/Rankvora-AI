/**
 * ─── A dialog over the page ──────────────────────────────────────────
 *
 * Focus moves in when it opens (to the element marked `data-autofocus`, else the first control),
 * stays inside while it is open, and goes back where it was when it closes. Escape and a click on the
 * backdrop close it. The page behind does not scroll.
 */
import { useEffect, useRef, type ReactNode } from 'react';

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select, textarea, [tabindex]:not([tabindex="-1"])';

export default function Modal({
  labelledBy,
  onClose,
  children,
  placement = 'center',
  role = 'dialog',
}: {
  labelledBy: string;
  onClose: () => void;
  children: ReactNode;
  /** 'side' is a panel at the right edge, for reading about one item beside the list. */
  placement?: 'center' | 'side';
  role?: 'dialog' | 'alertdialog';
}) {
  const panelRef = useRef<HTMLDivElement>(null);
  // Read through a ref, so the effect runs once per opening and not on every render of the host.
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    const panel = panelRef.current;
    if (!panel) return undefined;
    const opener = document.activeElement as HTMLElement | null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    (panel.querySelector<HTMLElement>('[data-autofocus]') ?? panel.querySelector<HTMLElement>(FOCUSABLE) ?? panel).focus();

    const onKeyDown = (event: KeyboardEvent) => {
      // A dialog opened over another one handles its own keys.
      if (!panel.contains(event.target as Node) && event.target !== document.body) return;
      if (event.key === 'Escape') {
        event.stopPropagation();
        closeRef.current();
        return;
      }
      if (event.key !== 'Tab') return;
      const controls = panel.querySelectorAll<HTMLElement>(FOCUSABLE);
      if (controls.length === 0) return;
      const first = controls[0];
      const last = controls[controls.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = previousOverflow;
      if (opener?.isConnected) opener.focus();
    };
  }, []);

  const side = placement === 'side';
  return (
    <div className={`fixed inset-0 z-50 flex ${side ? 'justify-end' : 'items-end justify-center p-0 sm:items-center sm:p-4'}`} role="presentation">
      <div className="absolute inset-0 bg-surface-950/25 motion-safe:animate-fade-in" onClick={onClose} aria-hidden="true" />
      <div
        ref={panelRef}
        role={role}
        aria-modal="true"
        aria-labelledby={labelledBy}
        tabIndex={-1}
        className={`relative flex flex-col overflow-hidden bg-surface-0 shadow-2xl motion-safe:animate-scale-in ${
          side ? 'h-full w-full max-w-lg' : 'max-h-[90vh] w-full max-w-md rounded-t-xl sm:rounded-xl'
        }`}
      >
        {children}
      </div>
    </div>
  );
}

const button =
  'inline-flex h-8 cursor-pointer items-center justify-center rounded-lg px-3 text-[12.5px] font-semibold focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-1 disabled:cursor-default disabled:opacity-60';
export const primaryButton = `${button} bg-surface-950 text-surface-0 hover:bg-surface-800`;
export const secondaryButton = `${button} border border-surface-200 bg-surface-0 text-surface-800 hover:bg-surface-50`;

/** "Are you sure?" before a change that is more than one click's worth. */
export function ConfirmDialog({
  title,
  confirmLabel,
  busy = false,
  error,
  onConfirm,
  onCancel,
  children,
}: {
  title: string;
  confirmLabel: string;
  /** The change is being made: both buttons wait, and Escape does nothing. */
  busy?: boolean;
  /** Why the change did not happen. The dialog stays open so it can be read. */
  error?: string | null;
  onConfirm: () => void;
  onCancel: () => void;
  children: ReactNode;
}) {
  return (
    <Modal labelledBy="confirm-dialog-title" role="alertdialog" onClose={() => { if (!busy) onCancel(); }}>
      <div className="overflow-y-auto px-4 pt-4">
        <h2 id="confirm-dialog-title" className="text-[14px] font-semibold text-surface-950">{title}</h2>
        <div className="mt-1.5 text-[12.5px] leading-[1.55] text-surface-700">{children}</div>
        {error && (
          <p role="alert" className="mt-2 rounded-md bg-critical-50 px-2.5 py-2 text-[12px] leading-snug text-critical-700">{error}</p>
        )}
      </div>
      <div className="flex flex-wrap justify-end gap-2 px-4 py-3">
        <button type="button" data-autofocus className={secondaryButton} onClick={onCancel} disabled={busy}>
          {error ? 'Close' : 'Cancel'}
        </button>
        <button type="button" className={primaryButton} onClick={onConfirm} disabled={busy}>
          {busy ? 'Working…' : confirmLabel}
        </button>
      </div>
    </Modal>
  );
}
