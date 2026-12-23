import { useCallback, useEffect, useRef, useState } from 'react';
import { describeFailure } from '../state/backendSync';

/**
 * Reads one thing from the server when a view opens, and again on demand.
 *
 * `data` is null while loading AND when the read failed; `problem` is the server's own sentence for a failure and
 * `loading` is true only while a request is out. Kept apart so a view never shows an old failure as an empty result,
 * nor an empty result as a failure.
 */
export function useLoaded<T>(load: () => Promise<T>, enabled = true): { data: T | null; problem: string | null; loading: boolean; reload: () => void } {
  const [data, setData] = useState<T | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [loading, setLoading] = useState(enabled);
  const loader = useRef(load);
  loader.current = load;
  const [round, setRound] = useState(0);

  useEffect(() => {
    if (!enabled) { setLoading(false); return; }
    let active = true;
    setLoading(true);
    loader.current()
      .then((value) => { if (active) { setData(value); setProblem(null); } })
      .catch((error: unknown) => { if (active) { setData(null); setProblem(describeFailure(error)); } })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [enabled, round]);

  const reload = useCallback(() => setRound((n) => n + 1), []);
  return { data, problem, loading, reload };
}
