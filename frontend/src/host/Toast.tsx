import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from 'react';

interface ToastAction { label: string; onAction: () => void }
interface ToastItem { id: number; text: string; error?: boolean; action?: ToastAction }
type Show = (text: string, opts?: { error?: boolean; action?: ToastAction }) => void;
const ToastContext = createContext<{ show: Show } | null>(null);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const counter = useRef(0);
  const dismiss = useCallback((id: number) => setItems((l) => l.filter((i) => i.id !== id)), []);
  const show = useCallback<Show>((text, opts) => {
    const id = ++counter.current;
    setItems((l) => [...l, { id, text, error: opts?.error, action: opts?.action }]);
    // A toast that offers Undo stays long enough to be read and reached with the keyboard.
    window.setTimeout(() => dismiss(id), opts?.action ? 9000 : 3200);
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
