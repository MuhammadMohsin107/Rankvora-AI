import { describe, expect, it } from 'vitest';
import { allowedBeforeFirstAudit, hasFirstAudit, needsFirstAudit } from './firstAudit';
import { createEmptyLiveState } from './backendSync';
import { firstAuditStatusOf } from '../data/onboarding.repository';
import type { Capability } from '../data/onboarding.repository';

const withAudit = (audit: { firstAuditAt: string | null; running: boolean; stage: string | null } | undefined) => {
  const state = createEmptyLiveState();
  state.onboarding.audit = audit;
  return state;
};
const cap = (detail: string): Capability => ({ key: 'first_audit', label: 'First analysis', status: 'action_required', detail, action: null });

describe('who is sent to the first audit', () => {
  it('a connected store with no finished audit needs one', () => {
    expect(needsFirstAudit(withAudit({ firstAuditAt: null, running: false, stage: null }), true)).toBe(true);
    expect(needsFirstAudit(withAudit({ firstAuditAt: null, running: true, stage: 'Reading products' }), true)).toBe(true);
  });

  it('a store with a finished audit never does, whatever else is true', () => {
    const state = withAudit({ firstAuditAt: '2026-12-14T10:40:17.000Z', running: true, stage: null });
    expect(needsFirstAudit(state, true)).toBe(false);
    expect(hasFirstAudit(state)).toBe(true);
  });

  it('decides nothing while the server has not answered', () => {
    const state = withAudit(undefined);
    expect(needsFirstAudit(state, true)).toBe(false);
    expect(hasFirstAudit(state)).toBe(false);
  });

  it('never holds back the demo', () => {
    expect(needsFirstAudit(withAudit({ firstAuditAt: null, running: false, stage: null }), false)).toBe(false);
  });
});

describe('what a merchant may open before the first audit', () => {
  it.each(['/audit-store', '/onboarding', '/onboarding/goals', '/billing', '/support', '/integrations', '/integrations/shopify'])('allows %s', (path) => {
    expect(allowedBeforeFirstAudit(path, '')).toBe(true);
  });

  it.each(['/dashboard', '/dashboard/scores', '/seo', '/seo/title-tags', '/content/products', '/speed', '/ai', '/keywords', '/studio', '/issue/x', '/area/x'])('sends %s to the audit', (path) => {
    expect(allowedBeforeFirstAudit(path, '')).toBe(false);
  });

  it('takes a merchant who has just connected Shopify on to the audit, but not one whose connection failed', () => {
    expect(allowedBeforeFirstAudit('/integrations', '?shopify=connected')).toBe(false);
    expect(allowedBeforeFirstAudit('/integrations', '?shopify=failed&reason=x')).toBe(true);
    expect(allowedBeforeFirstAudit('/integrations', '?shopify=cancelled')).toBe(true);
  });
});

describe('reading the first audit from the setup snapshot', () => {
  it('a finished audit is firstAuditAt, nothing else', () => {
    expect(firstAuditStatusOf({ firstAuditAt: '2026-12-14T10:40:17.000Z', capabilities: [cap('Last analysed 2026-12-14')] })).toEqual({ firstAuditAt: '2026-12-14T10:40:17.000Z', running: false, stage: null });
  });

  it('a running audit is the server saying so, with its stage', () => {
    expect(firstAuditStatusOf({ firstAuditAt: null, capabilities: [cap('Running now — Reading products — 120 of 142')] })).toEqual({ firstAuditAt: null, running: true, stage: 'Reading products — 120 of 142' });
    expect(firstAuditStatusOf({ firstAuditAt: null, capabilities: [cap('Running now — starting')] }).stage).toBeNull();
  });

  it('no audit and nothing running is neither', () => {
    expect(firstAuditStatusOf({ firstAuditAt: null, capabilities: [cap('Your store has not been analysed yet.')] })).toEqual({ firstAuditAt: null, running: false, stage: null });
  });

  it('a snapshot with no such capability is not running', () => {
    expect(firstAuditStatusOf({ firstAuditAt: null, capabilities: [] }).running).toBe(false);
  });
});
