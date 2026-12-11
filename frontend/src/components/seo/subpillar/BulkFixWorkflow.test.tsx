import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { EvidenceRow } from '../../../data/seo/subpillar.model';
import type { ApplyFixInput, ApplyFixesResult } from '../../../data/findings.repository';
import { ApiError } from '../../../lib/api';

// Only the network is stood in for.
vi.mock('../../../data/findings.repository', async (importActual) => ({
  ...(await importActual<typeof import('../../../data/findings.repository')>()),
  applyFixes: vi.fn(),
  planAiFixes: vi.fn(),
  fetchAiFixStatus: vi.fn(),
}));
vi.mock('../../../data/audits.repository', () => ({ startAuditRun: vi.fn() }));
vi.mock('../../../data/useAuditRun', () => ({ followAuditRun: vi.fn() }));

import { applyFixes, fetchAiFixStatus } from '../../../data/findings.repository';
import { startAuditRun } from '../../../data/audits.repository';
import { followAuditRun } from '../../../data/useAuditRun';
import BulkFixWorkflow from './BulkFixWorkflow';

const rows = (count: number): EvidenceRow[] =>
  Array.from({ length: count }, (_, index) => ({
    id: `product:${index + 1}`,
    status: 'Missing',
    cells: { name: `Mug ${index + 1}`, url: `/products/mug-${index + 1}` },
    current: { label: 'Current', value: '' },
  }));

const description = (n: number) => `A hand-thrown stoneware mug, number ${n}, glazed by hand and made to be used every single day.`;

const onApply = vi.fn();

async function open(count: number) {
  const list = rows(count);
  render(
    <MemoryRouter>
      <BulkFixWorkflow
        rows={list}
        mode="generic"
        subPillar="meta-descriptions"
        findingIdByRowId={Object.fromEntries(list.map((row) => [row.id, '7']))}
        onClose={() => {}}
        onApply={onApply}
      />
    </MemoryRouter>,
  );
  await act(async () => {});
}

const box = (n: number) => document.getElementById(`bulk-fix-product:${n}`) as HTMLElement & { value: string };

async function type(n: number, value: string) {
  await act(async () => {
    box(n).value = value;
    box(n).dispatchEvent(new Event('input'));
  });
}

const fill = async (count: number) => {
  await act(async () => {
    for (let n = 1; n <= count; n += 1) {
      box(n).value = description(n);
      box(n).dispatchEvent(new Event('input'));
    }
  });
};

const save = async (count: number) => {
  await act(async () => { fireEvent.click(screen.getByText(`Save ${count} to Shopify`)); });
};

/** What the server answers when it writes every item of a request. */
const allApplied = (fixes: ApplyFixInput[], refuse: string[] = []): ApplyFixesResult => {
  const results = fixes.map((fix, index) => {
    const resourceRef = 'resourceRef' in fix ? fix.resourceRef : '';
    return refuse.includes(resourceRef)
      ? { proposalId: index + 1, resourceRef, status: 'failed' as const, detail: 'Title is reserved' }
      : { proposalId: index + 1, resourceRef, status: 'applied' as const };
  });
  const failed = results.filter((result) => result.status === 'failed').length;
  return { applied: results.length - failed, failed, skipped: 0, results, reaudit: 'not-needed', reauditJobId: null };
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(fetchAiFixStatus).mockResolvedValue({
    enabled: true, model: null, fixableSubPillars: ['meta-descriptions'],
    fields: [{ subPillar: 'meta-descriptions', field: 'seo.description', label: 'SEO meta description', minLength: 70, maxLength: 160, generator: 'ai' }],
  });
  vi.mocked(applyFixes).mockImplementation(async (fixes) => allApplied(fixes));
  vi.mocked(startAuditRun).mockResolvedValue({ id: 31 } as never);
});

describe('writing values by hand', () => {
  it('holds each value to the rules the server enforces', async () => {
    await open(1);
    await type(1, 'Too short');
    expect(screen.getByText('Use 70-160 characters')).toBeInTheDocument();
    expect(screen.getByText('9/160')).toBeInTheDocument();
    await type(1, 'x'.repeat(161));
    expect(screen.getByText('Use 70-160 characters')).toBeInTheDocument();
    await type(1, `${description(1)}\nSecond line`);
    expect(screen.getByText('Keep it to a single line')).toBeInTheDocument();
    await type(1, `<b>${description(1)}</b>`);
    expect(screen.getByText('Use plain text, without HTML')).toBeInTheDocument();
    expect(screen.getByText('Save 0 to Shopify')).toHaveAttribute('disabled');

    await type(1, description(1));
    expect(screen.getByText('Ready to apply')).toBeInTheDocument();
    expect(screen.getByText('Save 1 to Shopify')).toBeInTheDocument();
  });
});

describe('saving many', () => {
  it('sends batches of 50 one after another, then starts a single analysis', async () => {
    await open(120);
    await fill(120);
    await save(120);

    const calls = vi.mocked(applyFixes).mock.calls;
    expect(calls.map(([fixes]) => fixes.length)).toEqual([50, 50, 20]);
    expect(calls.map(([, options]) => options)).toEqual([{ reaudit: false }, { reaudit: false }, { reaudit: false }]);
    expect(startAuditRun).toHaveBeenCalledTimes(1);
    expect(followAuditRun).toHaveBeenCalledWith(31);
    expect(onApply.mock.calls[0]![0]).toHaveLength(120);
    expect(screen.getByRole('heading', { name: '120 changes saved to Shopify' })).toBeInTheDocument();
  });

  it('leaves the analysis to the server for a single request', async () => {
    vi.mocked(applyFixes).mockImplementation(async (fixes) => ({ ...allApplied(fixes), reaudit: 'queued', reauditJobId: 9 }));
    await open(2);
    await fill(2);
    await save(2);
    expect(vi.mocked(applyFixes).mock.calls[0]![1]).toEqual({});
    expect(followAuditRun).toHaveBeenCalledWith(9);
    expect(startAuditRun).not.toHaveBeenCalled();
  });

  it('stops at a refused request, keeps what was saved and offers the rest again', async () => {
    vi.mocked(applyFixes)
      .mockImplementationOnce(async (fixes) => allApplied(fixes, ['product:3']))
      .mockRejectedValueOnce(new ApiError('Too many apply requests. Please wait a few minutes and try again.', 429, 'RATE_LIMITED'));
    await open(120);
    await fill(120);
    await save(120);

    const notice = screen.getByRole('status');
    expect(notice).toHaveTextContent('Saved 49 changes to Shopify.');
    expect(notice).toHaveTextContent('1 could not be saved. Title is reserved');
    expect(notice).toHaveTextContent('Too many apply requests.');
    expect(notice).toHaveTextContent('70 were not confirmed as saved.');
    // The saved items have left the list; the refused one and the unsent ones keep what was typed.
    expect(box(1)).toBeNull();
    expect(box(3).value).toBe(description(3));
    expect(screen.getByText('Title is reserved')).toBeInTheDocument();
    expect(startAuditRun).toHaveBeenCalledTimes(1);

    await save(71);
    expect(vi.mocked(applyFixes).mock.calls.slice(2).map(([fixes]) => fixes.length)).toEqual([50, 21]);
    expect(screen.getByRole('heading', { name: '120 changes saved to Shopify' })).toBeInTheDocument();
  });

  it('says that nothing was saved, and why, when the first request is refused', async () => {
    vi.mocked(applyFixes).mockRejectedValue(new ApiError('Your setup answer is "Never change my store".', 403, 'AUTOMATION_NOT_PERMITTED'));
    await open(2);
    await fill(2);
    await save(2);
    expect(screen.getByRole('status')).toHaveTextContent('Nothing was saved to Shopify. Your setup answer is "Never change my store".');
    expect(onApply).not.toHaveBeenCalled();
    expect(screen.getByText('Save 2 to Shopify')).toBeInTheDocument();
  });
});
