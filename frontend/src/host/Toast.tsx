import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from 'react';

interface ToastAction { label: string; onAction: () => void }
interface ToastItem { id: number; text: string; error?: boolean; action?: ToastAction }
/** `force` is for the store reporting an outcome it has only just learned from the server; see `suppressSuccessToastsThisTick`. */
type Show = (text: string, opts?: { error?: boolean; action?: ToastAction; force?: boolean }) => void;
const ToastContext = createContext<{ show: Show } | null>(null);

/**
 * Pages show their success message straight after they dispatch an action. For a connected store the outcome is
 * only known once the server has answered, so the store calls this right after it takes over such an action:
 * success messages (not errors) shown in the rest of the same event handler are dropped, and the store reports the
 * real outcome itself once it is known.
 */
let suppressSuccess = false;
export function suppressSuccessToastsThisTick(): void {
  suppressSuccess = true;
  window.setTimeout(() => { suppressSuccess = false; }, 0);
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const counter = useRef(0);
  const dismiss = useCallback((id: number) => setItems((l) => l.filter((i) => i.id !== id)), []);
  const show = useCallback<Show>((text, opts) => {
    if (suppressSuccess && !opts?.error && !opts?.force) return;
    const id = ++counter.current;
    setItems((l) => [...l, { id, text, error: opts?.error, action: opts?.action }]);
    // A toast that offers Undo stays long enough to be read and reached with the keyboard.
    window.setTimeout(() => dismiss(id), opts?.action ? 9000 : opts?.error ? 6000 : 3200);
  }, [dismiss]);
  const value = useMemo(() => ({ show }), [show]);
  return (
    <ToastContext.Provider value={value}>
      {children}
      <div className="toast-region" role="status" aria-live="polite">
        {items.map((i) => <div key={i.id} className={`toast${i.error ? ' error' : ''}`}><span>{i.text}</span>{i.action && <button type="button" className="toast-action" onClick={() => { i.action!.onAction(); dismiss(i.id); }}>{i.action.label}</button>}</div>)}
      </div>
    </ToastContext.Provider>
  );
}
export function useToast() { const c = useContext(ToastContext); if (!c) throw new Error('useToast outside provider'); return c.show; }
/** For code that may run where no provider is mounted (tests). */
export function useOptionalToast(): Show | null { return useContext(ToastContext)?.show ?? null; }
