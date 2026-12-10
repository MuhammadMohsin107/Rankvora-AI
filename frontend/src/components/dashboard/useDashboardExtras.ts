import { useCallback, useEffect, useState } from 'react';
import { isPillarVisible } from '../../config/modules';
import { routeFor } from '../../data/dashboard/dashboard.repository';
import type { PillarKey, PriorityIssue } from '../../data/dashboard/dashboard.types';
import { fetchDashboardSignals } from '../../data/dashboard/signals.repository';
import { fetchAiFixStatus, type AiFixStatus } from '../../data/findings.repository';
import { fetchOnboardingShared, type OnboardingSnapshot } from '../../data/onboarding.repository';
import { pillarMeta } from '../../data/pillarMeta';
import type { Approvals, ScheduleLine } from './HealthHero';
import type { SignalsState } from './Outcomes';
import { formatDateTime } from './format';

/**
 * Everything the dashboard reads BESIDE the audit itself. Each is read on its own, so a slow Google or
 * a failed read never delays or blanks the audit's figures.
 */

/** The outside readings. `refreshKey` is null until there is a dashboard to put them on, and changes
 * with every analysis so the drafts and fixes follow the new audit. */
export function useDashboardSignals(refreshKey: string | null) {
  const [state, setState] = useState<SignalsState>({ phase: 'loading' });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (refreshKey === null) return undefined;
    let live = true;
    fetchDashboardSignals()
      .then((signals) => { if (live) setState({ phase: 'ready', signals }); })
      // A refresh that fails keeps the figures already on screen; only a first load may end in the
      // error state.
      .catch(() => { if (live) setState((current) => (current.phase === 'ready' ? current : { phase: 'error' })); });
    return () => { live = false; };
  }, [refreshKey, attempt]);

  const retry = useCallback(() => {
    setState({ phase: 'loading' });
    setAttempt((value) => value + 1);
  }, []);

  return [state, retry] as const;
}

/** The drafts waiting on pages this customer can see, and the page holding the most of them. */
export function approvalsFrom(state: SignalsState): Approvals {
  if (state.phase === 'loading') return { total: undefined, route: null };
  if (state.phase === 'error' || state.signals.approvals.status !== 'ready') return { total: null, route: null };
  const areas = state.signals.approvals.data.areas.filter((area) => isPillarVisible(area.pillar) && area.pillar in pillarMeta);
  // The list is already largest first.
  const first = areas[0];
  return {
    total: areas.reduce((sum, area) => sum + area.count, 0),
    route: first ? routeFor(first.pillar as PillarKey, first.subPillar) : null,
  };
}

/** What is still to set up and when the next scan is. Null while unread or when the read failed. */
export function useOnboardingSnapshot(): OnboardingSnapshot | null {
  const [snapshot, setSnapshot] = useState<OnboardingSnapshot | null>(null);
  useEffect(() => {
    let live = true;
    fetchOnboardingShared()
      .then((result) => { if (live) setSnapshot(result); })
      // Silent: an aid, and failing to load one is not worth an error on a merchant's dashboard.
      .catch(() => undefined);
    return () => { live = false; };
  }, []);
  return snapshot;
}

/** Only for a store whose guided setup is finished; before that the resume card is what matters. */
export function scheduleFrom(snapshot: OnboardingSnapshot | null): ScheduleLine | null {
  if (!snapshot?.connected || !snapshot.completedAt) return null;
  const { enabled, nextScanAt, timeZone } = snapshot.schedule;
  return {
    enabled,
    nextScan: enabled && nextScanAt ? formatDateTime(nextScanAt, timeZone) : null,
    timeZone,
  };
}

/** Whether Rankvora AI can write the fix for an issue. False for all until the answer arrives. */
export function useFixAvailable(): (issue: PriorityIssue) => boolean {
  const [status, setStatus] = useState<AiFixStatus | null>(null);
  useEffect(() => {
    let live = true;
    fetchAiFixStatus()
      .then((result) => { if (live) setStatus(result); })
      .catch(() => undefined);
    return () => { live = false; };
  }, []);

  return useCallback((issue: PriorityIssue) => {
    const area = issue.subPillar;
    if (!status || !area || !status.fixableSubPillars.includes(area)) return false;
    // A template fix needs no model; a written one needs AI to be switched on.
    return status.enabled || status.fields?.find((field) => field.subPillar === area)?.generator === 'template';
  }, [status]);
}
