import { createContext, useCallback, useContext, useEffect, useMemo, useReducer, useRef, useState, type ReactNode } from 'react';
import { useOptionalAuth } from '../context/AuthContext';
import { createEmptyLiveState, hydrateLiveStateDetailed, backendActionFor, isLocalFormAction, describeFailure, NOT_CONNECTED_MESSAGE } from './backendSync';
import { suppressSuccessToastsThisTick, useOptionalToast } from '../host/Toast';
import type { StoreState, GuidedSetup, Permissions, Schedule, NotificationPrefs } from './types';

export type Action =
  | { type: 'HYDRATE_LIVE'; state: StoreState }
  | { type: 'SETUP_SET'; patch: Partial<GuidedSetup> }
  | { type: 'ONBOARDING_STEP'; step: number }
  | { type: 'ONBOARDING_COMPLETE' }
  | { type: 'ONBOARDING_SAVE' }
  | { type: 'SET_PERMISSIONS'; patch: Partial<Permissions> }
  | { type: 'SET_SCHEDULE'; patch: Partial<Schedule> }
  | { type: 'SET_NOTIFICATIONS'; patch: Partial<NotificationPrefs> }
  | { type: 'UNDO'; batchId: string }
  | { type: 'START_SCAN'; trigger: 'manual' | 'scheduled' | 'onboarding' }
  | { type: 'CONNECT'; id: string; propertyId: string }
  | { type: 'DISCONNECT'; id: string }
  | { type: 'SYNC_SHOPIFY' }
  | { type: 'PROMPT_ADD'; question: string; brand: string }
  | { type: 'PROMPT_REMOVE'; id: string }
  | { type: 'PROMPT_RUN'; id: string }
  | { type: 'RUN_SPEED_TEST'; templateId: string }
  | { type: 'INSPECT_URLS'; count: number }
  | { type: 'BOT_TEST'; crawler: string; path: string }
  | { type: 'CHECK_PRODUCT_READINESS' }
  | { type: 'AI_GENERATE_INDEXNOW_KEY' }
  | { type: 'AI_SET_INDEXNOW_PUBLISHED'; published: boolean }
  | { type: 'AI_GENERATE_LLMS' }
  | { type: 'AI_SET_LLMS_PUBLISHED'; published: boolean }
  | { type: 'KEYWORDS_TRACK'; keywords: string[] }
  | { type: 'KEYWORDS_UNTRACK'; keywords: string[] };

const now = () => new Date().toISOString();

/**
 * The browser keeps only what a form is showing and the one thing it may show before the server answers (an audit
 * that has been asked for and is running). Every other outcome is the server's: the page is refreshed from it.
 */
export function reducer(prev: StoreState, action: Action): StoreState {
  if (action.type === 'HYDRATE_LIVE') return action.state;
  const state = structuredClone(prev); const t = now();
  switch (action.type) {
    case 'SETUP_SET': Object.assign(state.onboarding.setup, action.patch); break;
    case 'ONBOARDING_STEP': state.onboarding.step = action.step; break;
    case 'ONBOARDING_COMPLETE': state.onboarding.completed = true; state.onboarding.completedAt = t; state.onboarding.step = 5; break;
    case 'SET_PERMISSIONS': Object.assign(state.permissions, action.patch); break;
    case 'SET_SCHEDULE': Object.assign(state.schedule, action.patch); break;
    case 'SET_NOTIFICATIONS': Object.assign(state.notifications, action.patch); break;
    case 'START_SCAN': {
      if (state.scans.some((s) => s.status === 'running')) break;
      state.scans.unshift({ id: 'running', startedAt: t, finishedAt: null, status: 'running', trigger: action.trigger, urlsPlanned: null, urlsCrawled: null, phases: [], areasMeasured: null, areasTotal: state.subAreas.length, notes: [] });
      break;
    }
    default: break;
  }
  return state;
}

type SyncStatus = 'idle' | 'loading' | 'ready' | 'error';
/** `silent` keeps the store from announcing the outcome, for an action the merchant did not ask for by name. */
export interface DispatchOptions { silent?: boolean }
interface Ctx {
  state: StoreState;
  dispatch: (a: Action, opts?: DispatchOptions) => void;
  syncStatus: SyncStatus;
  /** Why what is on screen may not be the whole store, or null. Only set for a connected store. */
  loadProblem: string | null;
  refreshLive: () => void;
}
const StoreContext = createContext<Ctx | null>(null);

export function StoreProvider({ children }: { children: ReactNode }) {
  const auth = useOptionalAuth();
  const toast = useOptionalToast();
  // Whether a merchant is signed in. Nothing is ever shown for anyone who is not: the routes sit behind the sign-in gate.
  const signedIn = auth?.status === 'authenticated' && !!auth.user;
  const [syncStatus, setSyncStatus] = useState<SyncStatus>(signedIn ? 'loading' : 'idle');
  const [loadProblem, setLoadProblem] = useState<string | null>(null);
  const [refreshTick, setRefreshTick] = useState(0);
  const [state, rawDispatch] = useReducer(reducer, null, () => createEmptyLiveState(auth?.user));
  const stateRef = useRef(state);
  stateRef.current = state;
  const toastRef = useRef(toast);
  toastRef.current = toast;
  /** Whose data is on screen. A refresh for the same merchant keeps it there while the new data loads. */
  const loadedFor = useRef<number | null>(null);
  const userId = auth?.user?.id ?? null;

  const refreshLive = useCallback(() => {
    setRefreshTick((n) => n + 1);
  }, []);

  useEffect(() => {
    if (!signedIn || !auth?.user) return;
    let active = true;
    const first = loadedFor.current !== auth.user.id;
    if (first) {
      setSyncStatus('loading');
      rawDispatch({ type: 'HYDRATE_LIVE', state: createEmptyLiveState(auth.user) });
    }
    hydrateLiveStateDetailed(auth.user)
      .then(({ state: live, problem }) => {
        if (!active) return;
        // A refresh that could not read the store must not replace what is already shown with an empty store.
        if (problem && !first) { setLoadProblem(problem); return; }
        // Only a successful first load counts as having the merchant's data on screen; a failed one is retried from scratch.
        if (!problem) loadedFor.current = auth.user!.id;
        rawDispatch({ type: 'HYDRATE_LIVE', state: live });
        setLoadProblem(problem);
        setSyncStatus(problem ? 'error' : 'ready');
      })
      .catch((error) => {
        if (!active) return;
        setLoadProblem(`Rankvora could not load your store: ${describeFailure(error)}`);
        if (first) setSyncStatus('error');
      });
    return () => { active = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signedIn, userId, refreshTick]);

  const dispatch = useCallback((action: Action, opts?: DispatchOptions) => {
    // Nobody is signed in: there is no store to act on.
    if (!signedIn) return;
    if (isLocalFormAction(action)) { rawDispatch(action); return; }

    // A connected store: the server decides. Anything the page says about the outcome in the same event handler is
    // dropped, and the outcome is reported here once it is known.
    suppressSuccessToastsThisTick();
    const say = (text: string, error = false) => { if (!opts?.silent || error) toastRef.current?.(text, { error, force: true }); };
    const op = backendActionFor(action, () => reducer(stateRef.current, action));
    if (!op) {
      if (!unsupportedReportedThisTick) {
        unsupportedReportedThisTick = true;
        window.setTimeout(() => { unsupportedReportedThisTick = false; }, 0);
        say(NOT_CONNECTED_MESSAGE, true);
      }
      return;
    }
    if (op.optimistic) rawDispatch(action);
    if (op.pending) say(op.pending);
    op.run()
      .then((message) => { if (message) say(message); })
      .catch((error) => { say(describeFailure(error), true); })
      .finally(() => { refreshLive(); });
  }, [signedIn, refreshLive]);

  const value = useMemo(() => ({ state, dispatch, syncStatus, loadProblem, refreshLive }), [state, dispatch, syncStatus, loadProblem, refreshLive]);
  return <StoreContext.Provider value={value}>{children}</StoreContext.Provider>;
}
/** One "not connected yet" notice per event handler, however many actions it dispatches. */
let unsupportedReportedThisTick = false;
export function useStore(): Ctx { const ctx = useContext(StoreContext); if (!ctx) throw new Error('useStore outside StoreProvider'); return ctx; }

