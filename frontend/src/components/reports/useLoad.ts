import { useCallback, useEffect, useRef, useState } from 'react';

interface Loaded<T> {
  data: T | null;
  error: Error | null;
  loading: boolean;
  /** Which request this answers. */
  key: string | null;
}

/**
 * Reads something named by `key`, again whenever the key changes or `reload` is called. An answer to
 * a key that has since changed is dropped, and one key's data is never shown under another. A reload
 * of the same key keeps what is on screen until the new answer arrives. A null key reads nothing.
 */
export function useLoad<T>(key: string | null, load: () => Promise<T>) {
  const [state, setState] = useState<Loaded<T>>({ data: null, error: null, loading: key !== null, key: null });
  const [attempt, setAttempt] = useState(0);
  const latest = useRef(load);
  latest.current = load;

  useEffect(() => {
    if (key === null) return undefined;
    let current = true;
    setState((previous) => ({ data: previous.key === key ? previous.data : null, error: null, loading: true, key }));
    latest.current().then(
      (data) => { if (current) setState({ data, error: null, loading: false, key }); },
      (error: unknown) => {
        if (current) setState({ data: null, error: error instanceof Error ? error : new Error('Please try again.'), loading: false, key });
      },
    );
    return () => { current = false; };
  }, [key, attempt]);

  const reload = useCallback(() => setAttempt((value) => value + 1), []);
  const answered = state.key === key;
  return {
    data: answered ? state.data : null,
    error: answered ? state.error : null,
    loading: key !== null && (!answered || state.loading),
    reload,
  };
}
