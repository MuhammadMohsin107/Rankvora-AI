import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';

/**
 * Asks before unsaved work is left behind. Closing or reloading the tab is the browser's own warning;
 * a click on a link inside the app is held until the merchant answers. Navigation that happens
 * outside this document (the Shopify admin's own menu) cannot be held, which is why the editor also
 * keeps a copy in sessionStorage.
 */
export function useUnsavedGuard(dirty: boolean, onDiscard: () => void) {
  const navigate = useNavigate();
  const [pending, setPending] = useState<string | null>(null);

  useEffect(() => {
    if (!dirty) return undefined;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    const hold = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey) return;
      const link = (event.target as Element | null)?.closest?.('a[href^="/"], s-link[href^="/"], s-button[href^="/"]');
      if (!link || link.getAttribute('target') === '_blank') return;
      event.preventDefault();
      event.stopPropagation();
      setPending(link.getAttribute('href'));
    };
    window.addEventListener('beforeunload', warn);
    document.addEventListener('click', hold, true);
    return () => {
      window.removeEventListener('beforeunload', warn);
      document.removeEventListener('click', hold, true);
    };
  }, [dirty]);

  return {
    /** Where the merchant was going, while the question is open. */
    pending,
    go: (to: string) => {
      if (dirty) setPending(to);
      else navigate(to);
    },
    stay: () => setPending(null),
    leave: () => {
      const to = pending;
      setPending(null);
      onDiscard();
      if (to) navigate(to);
    },
  };
}
