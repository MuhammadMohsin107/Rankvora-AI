import type { DemoState } from './types';

/** Where a merchant starts their first analysis. */
export const AUDIT_STORE_PATH = '/audit-store';

/**
 * True when a connected store has been checked with the server and has no finished analysis yet.
 *
 * "Unknown" (the server has not answered, so `onboarding.audit` is absent) is NOT "none yet": nothing is
 * decided from it, so a failed request can never send a merchant to the wrong page or past the audit.
 * The demo is a self-contained simulation with its own onboarding and is never held back.
 */
export function needsFirstAudit(state: Pick<DemoState, 'onboarding'>, isLive: boolean): boolean {
  if (!isLive) return false;
  const audit = state.onboarding.audit;
  return audit !== undefined && !audit.firstAuditAt;
}

/** True when the server says a finished analysis of this store exists. */
export function hasFirstAudit(state: Pick<DemoState, 'onboarding'>): boolean {
  return Boolean(state.onboarding.audit?.firstAuditAt);
}

/**
 * The pages a merchant may open before their first analysis finishes: the analysis page itself, the setup
 * answers, and the account pages that need no results. Everything that shows results (the dashboard and
 * each area) would be empty, so a direct link to one is sent to the analysis page instead.
 *
 * `/integrations` is open so a merchant can reconnect Shopify, except straight after connecting
 * (`?shopify=connected`), which is the moment they should be taken on to analyse the store.
 */
export function allowedBeforeFirstAudit(pathname: string, search: string): boolean {
  const first = pathname.split('/')[1] ?? '';
  if (first === 'audit-store' || first === 'onboarding' || first === 'billing' || first === 'support') return true;
  if (first === 'integrations') return new URLSearchParams(search).get('shopify') !== 'connected';
  return false;
}
