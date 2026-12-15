import { describe, expect, it } from 'vitest';
import { addVerdict, withLiveFix } from './liveFix';
import type { FindingFixVerdict, FixVerdicts } from '../data/findings.repository';
import type { IssueResult, LiveFix } from './types';

const verdicts: FixVerdicts = { byFinding: new Map(), fields: [{ subPillar: 'title-tags', field: 'seo.title', label: 'SEO title', minLength: 30, maxLength: 60, generator: 'ai' }] };
const verdict = (findingId: number, fixability: FindingFixVerdict['fixability'], reason = ''): FindingFixVerdict => ({ findingId, subPillar: 'title-tags', fixability, reason, field: 'seo.title' });
const result = (): IssueResult => ({ issueId: 'title-long', status: 'open', affectedIds: [], affectedCount: 4, observed: '', expected: '', evidence: [], findingStatus: 'open', fixAvailable: false, lastAssessedAt: null });

describe('which findings are offered a Fix', () => {
  it('offers a Fix only for findings the server can write, and runs it on exactly those', () => {
    const byIssue = new Map<string, LiveFix>();
    addVerdict(byIssue, 'title-long', verdict(7, 'ai'), verdicts);
    addVerdict(byIssue, 'title-long', verdict(8, 'manual', 'needs a person'), verdicts);
    addVerdict(byIssue, 'title-long', verdict(9, 'auto'), verdicts);
    const out = withLiveFix(result(), byIssue.get('title-long'));
    expect(out.fixAvailable).toBe(true);
    expect(out.liveFix?.findingIds).toEqual([7, 9]);
    expect(out.liveFix?.fieldLabel).toBe('SEO title');
  });

  it('keeps Fix hidden, and keeps the server reason, when nothing can be written', () => {
    const byIssue = new Map<string, LiveFix>();
    addVerdict(byIssue, 'title-long', verdict(7, 'needs_access', 'Reconnect your store and grant write access.'), verdicts);
    const out = withLiveFix(result(), byIssue.get('title-long'));
    expect(out.fixAvailable).toBe(false);
    expect(out.liveFix).toMatchObject({ findingIds: [], note: 'Reconnect your store and grant write access.' });
  });

  it('leaves an issue the server said nothing about exactly as it was', () => {
    expect(withLiveFix(result(), undefined)).toEqual(result());
  });
});
