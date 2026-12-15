import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as apiMod from '../lib/api';
import { applyFixesInBatches, APPLY_BATCH_SIZE, fetchFixVerdicts, planAiFixes, type ApplyFixInput } from './findings.repository';

const fixes = (n: number): ApplyFixInput[] => Array.from({ length: n }, (_, i) => ({ proposalId: i + 1, value: `value ${i + 1}` }));
const answer = (batch: ApplyFixInput[], reaudit: 'queued' | 'not-needed' = 'not-needed') => ({
  applied: batch.length, failed: 0, skipped: 0, reaudit, reauditJobId: reaudit === 'queued' ? 4 : null,
  results: batch.map((f) => ({ proposalId: (f as { proposalId: number }).proposalId, resourceRef: 'product:1', status: 'applied' as const })),
});

beforeEach(() => { vi.restoreAllMocks(); });

describe('planAiFixes', () => {
  it('never sends an empty resource list, which the server refuses, so it plans for everything the issue flagged', async () => {
    const post = vi.spyOn(apiMod.api, 'post').mockResolvedValue({} as never);
    await planAiFixes('7');
    await planAiFixes('7', []);
    await planAiFixes('7', ['product:1']);
    expect(post.mock.calls).toEqual([['/findings/7/ai-fix-plan', {}], ['/findings/7/ai-fix-plan', {}], ['/findings/7/ai-fix-plan', { resourceIds: ['product:1'] }]]);
  });
});

describe('applyFixesInBatches', () => {
  it('sends one request for a normal save, with exactly the fixes it was given', async () => {
    const input = fixes(3);
    const post = vi.spyOn(apiMod.api, 'post').mockImplementation(async (_p, body) => answer((body as { fixes: ApplyFixInput[] }).fixes, 'queued') as never);
    const result = await applyFixesInBatches(input);
    expect(post.mock.calls).toEqual([['/ai-fixes/apply', { fixes: input }]]);
    expect(result).toMatchObject({ applied: 3, failed: 0, reaudit: 'queued', stoppedBecause: null, notSent: [] });
  });

  it('splits a large save and asks for a re-audit only on the last request', async () => {
    const input = fixes(APPLY_BATCH_SIZE * 2 + 5);
    const post = vi.spyOn(apiMod.api, 'post').mockImplementation(async (_p, body) => answer((body as { fixes: ApplyFixInput[] }).fixes) as never);
    const result = await applyFixesInBatches(input);
    const bodies = post.mock.calls.map(([, b]) => b as { fixes: ApplyFixInput[]; reaudit?: boolean });
    expect(bodies.map((b) => b.fixes.length)).toEqual([APPLY_BATCH_SIZE, APPLY_BATCH_SIZE, 5]);
    expect(bodies.map((b) => b.reaudit)).toEqual([false, false, undefined]);
    expect(bodies.flatMap((b) => b.fixes)).toEqual(input);
    expect(result.applied).toBe(input.length);
  });

  it('keeps what an earlier request saved when a later one is refused, and says what was not sent', async () => {
    const input = fixes(APPLY_BATCH_SIZE + 2);
    vi.spyOn(apiMod.api, 'post')
      .mockImplementationOnce(async (_p, body) => answer((body as { fixes: ApplyFixInput[] }).fixes) as never)
      .mockRejectedValueOnce(new apiMod.ApiError('Shopify could not be reached.', 502, 'SHOPIFY_UNAVAILABLE'));
    const result = await applyFixesInBatches(input);
    expect(result.applied).toBe(APPLY_BATCH_SIZE);
    expect(result.stoppedBecause).toBe('Shopify could not be reached.');
    expect(result.notSent).toEqual(input.slice(APPLY_BATCH_SIZE));
  });

  it('throws when the first request is refused, so the caller cannot mistake it for a save', async () => {
    vi.spyOn(apiMod.api, 'post').mockRejectedValue(new apiMod.ApiError('Never change my store is on.', 403, 'AUTOMATION_NOT_PERMITTED'));
    await expect(applyFixesInBatches(fixes(2))).rejects.toThrow('Never change my store is on.');
  });
});

describe('fetchFixVerdicts', () => {
  it('reads the server verdict for each finding of every fixable sub-pillar, and skips a sub-pillar it cannot read', async () => {
    vi.spyOn(apiMod.api, 'get').mockImplementation(async (path: string) => {
      if (path === '/findings/ai-fix-status') return { enabled: true, model: 'm', fixableSubPillars: ['title-tags', 'meta-descriptions', 'image-alt-text'], fields: [{ subPillar: 'title-tags', field: 'seo.title', label: 'SEO title', minLength: 30, maxLength: 60, generator: 'ai' }] } as never;
      if (path === '/audits/latest/seo/title-tags') return { findings: [{ id: '7', fix: { fixability: 'ai', reason: 'ok', field: 'seo.title' } }, { id: '8', fix: { fixability: 'needs_access', reason: 'Reconnect your store.', field: 'seo.title' } }] } as never;
      if (path === '/audits/latest/seo/meta-descriptions') return { findings: [{ id: '9' }] } as never; // an older server: no verdict
      throw new apiMod.ApiError('No audit', 404, 'AUDIT_NOT_FOUND');
    });
    const { byFinding, fields } = await fetchFixVerdicts();
    expect([...byFinding.keys()]).toEqual([7, 8]);
    expect(byFinding.get(7)).toMatchObject({ fixability: 'ai', subPillar: 'title-tags' });
    expect(byFinding.get(8)).toMatchObject({ fixability: 'needs_access', reason: 'Reconnect your store.' });
    expect(fields).toHaveLength(1);
  });
});
