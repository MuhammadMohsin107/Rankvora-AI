import type { FindingFixVerdict, FixVerdicts } from '../data/findings.repository';
import type { IssueResult, LiveFix } from './types';

/**
 * Connected store only. An issue on screen can stand for several findings of the server; a Fix is offered for it only
 * when the server says it can write at least one of them, and it is run on exactly those findings.
 */
const writable = (v: FindingFixVerdict) => v.fixability === 'auto' || v.fixability === 'ai';

/** Adds one open finding's verdict to what is known about the issue it belongs to. */
export function addVerdict(byIssue: Map<string, LiveFix>, issueId: string, verdict: FindingFixVerdict, verdicts: FixVerdicts): void {
  const field = verdicts.fields.find((f) => f.subPillar === verdict.subPillar);
  const prior = byIssue.get(issueId);
  const generator: LiveFix['generator'] = field?.generator ?? (verdict.fixability === 'auto' ? 'template' : verdict.fixability === 'ai' ? 'ai' : null);
  const next: LiveFix = prior ?? { findingIds: [], subPillar: verdict.subPillar, generator, fieldLabel: field?.label ?? 'value', note: null };
  if (writable(verdict)) next.findingIds = [...next.findingIds, verdict.findingId];
  else if (!next.note) next.note = verdict.reason;
  byIssue.set(issueId, next);
}

/** The result with the server's verdict on it. `fixAvailable` is true only when a finding behind it can be written. */
export function withLiveFix(result: IssueResult, fix: LiveFix | undefined): IssueResult {
  if (!fix) return result;
  return { ...result, fixAvailable: fix.findingIds.length > 0, liveFix: fix };
}
