import { useEffect, useId, useRef, type ReactNode } from 'react';

/**
 * Confirmation dialog on the native <dialog> element, which supplies the focus trap, Escape to close and the backdrop.
 * `footer` holds the buttons; the primary button goes last.
 */
export function Dialog({ open, onClose, heading, children, footer, wide }: { open: boolean; onClose: () => void; heading: string; children: ReactNode; footer: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null); const id = useId();
  useEffect(() => { const d = ref.current; if (!d) return; if (open && !d.open) d.showModal(); if (!open && d.open) d.close(); }, [open]);
  if (!open) return null;
  return (
    <dialog ref={ref} className={`rv-dialog${wide ? ' wide' : ''}`} aria-labelledby={id} onCancel={(e) => { e.preventDefault(); onClose(); }} onClick={(e) => { if (e.target === ref.current) onClose(); }}>
      <div className="rv-dialog-h"><h2 id={id}>{heading}</h2><button type="button" className="rv-dialog-x" aria-label="Close" onClick={onClose}>×</button></div>
      <div className="rv-dialog-b">{children}</div>
      <div className="rv-dialog-f">{footer}</div>
    </dialog>
  );
}
