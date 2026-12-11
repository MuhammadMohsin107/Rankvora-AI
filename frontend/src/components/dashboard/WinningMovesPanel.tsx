import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertCircle, Trophy, X } from 'lucide-react';
import type { DashboardData } from '../../data/dashboard/dashboard.types';
import { fetchDashboardData } from '../../data/dashboard/dashboard.repository';
import PriorityIssues from './PriorityIssues';
import { SCORE_TARGET, cardClass, statusTone } from './scoreTone';
import Button from '../../components/polaris/Button';

interface Props {
  open: boolean;
  onClose: () => void;
}

/**
 * "Winning moves" as a side panel, opened from the Products page — the way a store-health app keeps
 * its ranked fixes one click away while the merchant works through the product list.
 *
 * It is the dashboard's own list: the same request (GET only), the same issues, the same order and
 * the same severity filter. It loads the first time the panel opens, not with the product list.
 */
export default function WinningMovesPanel({ open, onClose }: Props) {
  const [data, setData] = useState<DashboardData | null>(null);
  const [state, setState] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle');
  const closeRef = useRef<HTMLButtonElement>(null);

  const load = useCallback(async () => {
    setState('loading');
    try {
      setData(await fetchDashboardData());
      setState('ready');
    } catch {
      setState('error');
    }
  }, []);

  useEffect(() => {
    if (open && state === 'idle') void load();
  }, [open, state, load]);

  useEffect(() => {
    if (!open) return;
    closeRef.current?.focus();
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const score = data?.overallScore;
  const tone = score ? statusTone[score.status] : null;

  return (
    <div className="fixed inset-0 z-50" role="dialog" aria-modal="true" aria-labelledby="winning-moves-panel-title">
      <button type="button" className="absolute inset-0 bg-slate-950/30 backdrop-blur-[2px] motion-safe:animate-fade-in" onClick={onClose} aria-label="Close winning moves" />
      <aside className="absolute right-0 top-0 flex h-full w-full max-w-[480px] flex-col border-l border-surface-200 bg-surface-50 shadow-2xl">
        <div className="flex items-start justify-between gap-2 border-b border-surface-200 bg-surface-0 px-4 py-3">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-lg bg-viz-good/10 text-viz-good-ink" aria-hidden="true">
              <Trophy size={14} />
            </span>
            <div className="min-w-0">
              <h2 id="winning-moves-panel-title" className="text-[14px] font-semibold leading-tight tracking-[-0.01em] text-surface-950">Winning moves</h2>
              {state === 'ready' && data && (
                <p className="text-[11.5px] text-surface-500">
                  {`${data.priorityIssues.length.toLocaleString()} ${data.priorityIssues.length === 1 ? 'move' : 'moves'}`}
                </p>
              )}
            </div>
          </div>
          <button ref={closeRef} type="button" onClick={onClose} className="flex-shrink-0 rounded-md p-1.5 text-surface-400 transition hover:bg-surface-100 hover:text-surface-900" aria-label="Close winning moves">
            <X size={16} />
          </button>
        </div>

        <div className="flex min-h-0 flex-1 flex-col gap-3 p-3">
          {/* The score the moves are working towards, as a bar against the target. */}
          {state === 'ready' && score && tone && (
            <div className={`${cardClass} flex-shrink-0 px-4 py-3`}>
              <div className="flex items-baseline justify-between gap-2">
                <span className="text-[12px] text-surface-600">Store health score</span>
                {score.measured ? (
                  <span className="text-[13px] font-semibold tabular-nums text-surface-950">
                    {score.score}<span className="text-[11px] font-medium text-surface-400">/100</span>
                    <span className={`ml-1.5 text-[11px] font-semibold ${tone.text}`}>{score.statusLabel}</span>
                  </span>
                ) : (
                  <span className="text-[12px] font-semibold text-surface-500">Not measured</span>
                )}
              </div>
              <div className="relative mt-2 h-1.5 w-full rounded-full bg-surface-100" aria-hidden="true">
                {score.measured && <div className={`h-full rounded-full ${tone.bar}`} style={{ width: `${Math.max(0, Math.min(100, score.score))}%` }} />}
                <span className="absolute -top-[3px] h-3 w-0.5 rounded-full bg-surface-900" style={{ left: `calc(${SCORE_TARGET}% - 1px)` }} />
              </div>
              {score.measured && (
                <p className="mt-1.5 text-[10.5px] tabular-nums text-surface-500">
                  {score.score >= SCORE_TARGET ? 'On target' : `${SCORE_TARGET - score.score} pts to target ${SCORE_TARGET}`}
                </p>
              )}
            </div>
          )}

          {state === 'loading' || state === 'idle' ? (
            <div className={`${cardClass} space-y-2 p-4`} aria-busy="true" aria-label="Loading winning moves">
              {Array.from({ length: 6 }).map((_, i) => <div key={i} className="skeleton h-14 w-full rounded-lg" />)}
            </div>
          ) : state === 'error' || !data ? (
            <div className={`${cardClass} flex flex-col items-center gap-2 px-4 py-10 text-center`}>
              <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-viz-critical/10 text-viz-critical-ink"><AlertCircle size={18} aria-hidden="true" /></span>
              <p className="text-[12.5px] font-semibold text-surface-900">Winning moves could not be loaded</p>
              <Button variant="primary" onClick={() => void load()} className="mt-1">Retry</Button>
            </div>
          ) : (
            <div className="min-h-0 flex-1">
              <PriorityIssues issues={data.priorityIssues} heading="Most severe first" height="panel" />
            </div>
          )}
        </div>
      </aside>
    </div>
  );
}
