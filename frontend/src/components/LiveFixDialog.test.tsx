import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as apiMod from '../lib/api';
import type { AiFixProposal } from '../data/findings.repository';

const { refreshLive, storeState } = vi.hoisted(() => ({
  refreshLive: vi.fn(),
  storeState: {
    issueTypes: [{ id: 'title-long', title: 'Title tags over the display limit' }],
    results: [{ issueId: 'title-long', liveFix: { findingIds: [7], subPillar: 'title-tags', generator: 'ai', fieldLabel: 'SEO title', note: null } }],
  } as { issueTypes: unknown[]; results: unknown[] },
}));

vi.mock('../state/store', () => ({ useStore: () => ({ state: storeState, isLive: true, refreshLive, syncStatus: 'ready' }) }));

import { LiveFixDialog } from './LiveFixDialog';

const proposal = (id: number, resourceId: string, proposedValue: string, over: Partial<AiFixProposal> = {}): AiFixProposal => ({
  id, findingId: 7, resourceType: 'product', resourceId, field: 'seo.title',
  currentValue: `Old title for product ${resourceId} that runs far past the limit of sixty characters`,
  proposedValue, deterministicValue: null, reason: 'Shortened using the product name.', status: 'proposed', statusDetail: null, model: 'test-model', ...over,
});
const LINEN = 'Linen Throw Blanket | Soft Cotton Linen Blend';
const LAMP = 'Brass Table Lamp for Warm Evening Reading';
const EDITED = 'Brass Table Lamp for Cosy Reading Corners';

/** Routes the dialog's requests to canned answers and records every POST. Nothing leaves the test. */
function server(opts: { saved?: AiFixProposal[]; planned?: AiFixProposal[]; apply?: unknown | Error; revert?: Record<number, unknown | Error> } = {}) {
  const posts: Array<{ path: string; body: unknown }> = [];
  vi.spyOn(apiMod.api, 'get').mockImplementation(async (path: string) => {
    if (path === '/findings/7/ai-fix-proposals') return (opts.saved ?? []) as never;
    if (path === '/audits/latest/seo/title-tags') return { evidenceRows: [{ id: 'product:11', cells: { name: 'Linen Throw' } }, { id: 'product:12', cells: { name: 'Brass Lamp' } }], titleSuffix: null } as never;
    throw new Error(`unexpected GET ${path}`);
  });
  vi.spyOn(apiMod.api, 'post').mockImplementation(async (path: string, body?: unknown) => {
    posts.push({ path, body });
    if (path === '/findings/7/ai-fix-plan') return { findingId: 7, planned: true, proposals: opts.planned ?? [], skipped: [], model: 'test-model' } as never;
    if (path === '/ai-fixes/apply') { if (opts.apply instanceof Error) throw opts.apply; return opts.apply as never; }
    const revert = /^\/ai-fixes\/(\d+)\/revert$/.exec(path);
    if (revert) { const r = opts.revert?.[Number(revert[1])]; if (r instanceof Error) throw r; return r as never; }
    throw new Error(`unexpected POST ${path}`);
  });
  return posts;
}

const mount = async () => {
  render(<MemoryRouter><LiveFixDialog items={[{ issueId: 'title-long' }]} onClose={vi.fn()} /></MemoryRouter>);
  await screen.findByText('Title tags over the display limit');
};
const press = async (text: string | RegExp) => { await act(async () => { fireEvent.click(await screen.findByText(text)); }); };
const draftTwo = async () => { await press('Write drafts with AI'); await screen.findByText('Linen Throw'); };

beforeEach(() => { vi.restoreAllMocks(); refreshLive.mockReset(); HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) { this.setAttribute('open', ''); }; });

describe('the Fix dialog of a connected store', () => {
  it('asks the AI only when the merchant presses the button, then shows the real before and after', async () => {
    const posts = server({ planned: [proposal(101, '11', LINEN), proposal(102, '12', LAMP)] });
    await mount();
    expect(await screen.findByText('No drafts yet')).toBeTruthy();
    expect(posts).toHaveLength(0);
    await draftTwo();
    expect(posts).toEqual([{ path: '/findings/7/ai-fix-plan', body: {} }]);
    expect(screen.getByText(LINEN)).toBeTruthy();
    expect(screen.getByText(LAMP)).toBeTruthy();
    expect(screen.getByText(/Old title for product 11/)).toBeTruthy();
  });

  it('shows a draft that is already saved on the server without paying for another', async () => {
    const posts = server({ saved: [proposal(101, '11', LINEN), proposal(103, '13', 'Already done', { status: 'applied' })] });
    await mount();
    expect(await screen.findByText(LINEN)).toBeTruthy();
    expect(screen.queryByText('Already done')).toBeNull();
    expect(posts).toHaveLength(0);
  });

  it('saves exactly what the merchant confirmed: the edit, and nothing that was unticked', async () => {
    const posts = server({
      planned: [proposal(101, '11', LINEN), proposal(102, '12', LAMP), proposal(103, '13', 'A third title that is long enough to pass')],
      apply: { applied: 2, failed: 0, skipped: 0, reaudit: 'queued', reauditJobId: 5, results: [{ proposalId: 102, resourceRef: 'product:12', status: 'applied' }, { proposalId: 103, resourceRef: 'product:13', status: 'applied' }] },
    });
    await mount();
    await draftTwo();
    fireEvent.click(screen.getByLabelText('Include Linen Throw'));
    fireEvent.click(screen.getAllByText('Edit')[0]); // the Lamp: Linen Throw is unticked and has no Edit
    fireEvent.change(screen.getByLabelText('New SEO title for Brass Lamp'), { target: { value: `  ${EDITED}  ` } });
    await press('Save 2 changes');
    expect(await screen.findByText('2 changes saved to your store.')).toBeTruthy();
    const apply = posts.find((p) => p.path === '/ai-fixes/apply');
    expect(apply?.body).toEqual({ fixes: [{ proposalId: 102, value: EDITED }, { proposalId: 103, value: 'A third title that is long enough to pass' }] });
    expect(screen.getByText(/A new audit was started/)).toBeTruthy();
  });

  it('will not offer Save for a value the server would refuse', async () => {
    server({ planned: [proposal(101, '11', LINEN)] });
    await mount();
    await press('Write drafts with AI'); await screen.findByText('Linen Throw');
    fireEvent.click(screen.getByText('Edit'));
    fireEvent.change(screen.getByLabelText('New SEO title for Linen Throw'), { target: { value: 'Too short' } });
    expect(screen.getAllByText('Use 30-60 characters').length).toBeGreaterThan(0);
    const posts = vi.mocked(apiMod.api.post).mock.calls.filter(([p]) => p === '/ai-fixes/apply');
    await press('Save 1 change');
    expect(posts).toHaveLength(0);
    expect(vi.mocked(apiMod.api.post).mock.calls.filter(([p]) => p === '/ai-fixes/apply')).toHaveLength(0);
  });

  it('shows a refused write as a failure with the server reason, never as saved', async () => {
    server({
      planned: [proposal(101, '11', LINEN), proposal(102, '12', LAMP)],
      apply: { applied: 0, failed: 1, skipped: 1, reaudit: 'not-needed', reauditJobId: null, results: [
        { proposalId: 101, resourceRef: 'product:11', status: 'failed', detail: 'Title is too long for this theme' },
        { proposalId: 102, resourceRef: 'product:12', status: 'skipped', detail: 'Reconnect your Shopify store to grant Rankvora AI permission to save changes.' },
      ] },
    });
    await mount();
    await draftTwo();
    await press('Save 2 changes');
    expect(await screen.findByText('1 change could not be saved, 1 change skipped.')).toBeTruthy();
    expect(screen.getByText('Could not be saved: Title is too long for this theme')).toBeTruthy();
    expect(screen.getByText(/Skipped: Reconnect your Shopify store/)).toBeTruthy();
    expect(screen.queryByText(/saved to your store\./)).toBeNull();
    expect(screen.queryByText('Undo')).toBeNull();
    expect(refreshLive).not.toHaveBeenCalled();
  });

  it('reports a server refusal of the whole save and does not claim anything was saved', async () => {
    server({ planned: [proposal(101, '11', LINEN)], apply: new apiMod.ApiError('Rankvora AI is set to never change your store.', 403, 'AUTOMATION_NOT_PERMITTED') });
    await mount();
    await press('Write drafts with AI'); await screen.findByText('Linen Throw');
    await press('Save 1 change');
    expect(await screen.findByText(/never change your store/)).toBeTruthy();
    expect(screen.queryByText(/saved to your store\./)).toBeNull();
    expect(screen.getByText(/could not confirm that anything was saved/)).toBeTruthy();
  });

  it('says what the server answered when the AI could not write drafts', async () => {
    server();
    vi.mocked(apiMod.api.post).mockResolvedValue({ findingId: 7, planned: false, proposals: [], skipped: [], model: null, unavailableReason: 'not_configured' } as never);
    await mount();
    await press('Write drafts with AI');
    expect(await screen.findByText(/AI drafting is not set up on this server/)).toBeTruthy();
    expect(screen.queryByText('Save 1 change')).toBeNull();
  });

  describe('undo', () => {
    const saved = (): ReturnType<typeof server> => server({
      planned: [proposal(101, '11', LINEN)],
      apply: { applied: 1, failed: 0, skipped: 0, reaudit: 'queued', reauditJobId: 9, results: [{ proposalId: 101, resourceRef: 'product:11', status: 'applied' }] },
      revert: { 101: { proposalId: 101, resourceRef: 'product:11', written: true, reaudit: 'queued', reauditJobId: 10 } },
    });
    const saveOne = async () => { await mount(); await press('Write drafts with AI'); await screen.findByText('Linen Throw'); await press('Save 1 change'); await screen.findByText('1 change saved to your store.'); };

    it('says the previous value is back only when the server wrote it', async () => {
      const posts = saved();
      await saveOne();
      await press('Undo');
      expect(await screen.findByText(/Undone\. The previous value is back in your store\./)).toBeTruthy();
      expect(posts.some((p) => p.path === '/ai-fixes/101/revert')).toBe(true);
    });

    it('says nothing was written when the store already held the previous value', async () => {
      saved();
      vi.mocked(apiMod.api.post).mockImplementation(async (path: string) => {
        if (path === '/findings/7/ai-fix-plan') return { findingId: 7, planned: true, proposals: [proposal(101, '11', LINEN)], skipped: [], model: 'm' } as never;
        if (path === '/ai-fixes/apply') return { applied: 1, failed: 0, skipped: 0, reaudit: 'not-needed', results: [{ proposalId: 101, resourceRef: 'product:11', status: 'applied' }] } as never;
        return { proposalId: 101, resourceRef: 'product:11', written: false, reaudit: 'not-needed', reauditJobId: null } as never;
      });
      await saveOne();
      await press('Undo');
      expect(await screen.findByText('Nothing was written: your store already had the previous value.')).toBeTruthy();
      expect(screen.queryByText(/Undone\./)).toBeNull();
    });

    it('shows the server reason when the undo is refused and leaves Undo available', async () => {
      saved();
      const original = vi.mocked(apiMod.api.post).getMockImplementation()!;
      vi.mocked(apiMod.api.post).mockImplementation(async (path: string, body?: unknown) => {
        if (path === '/ai-fixes/101/revert') throw new apiMod.ApiError('This has been changed in your store since Rankvora AI saved it, so it was left as it is.', 409, 'FIX_CHANGED_SINCE');
        return original(path, body);
      });
      await saveOne();
      await press('Undo');
      expect(await screen.findByText(/Not undone: This has been changed in your store since/)).toBeTruthy();
      expect(screen.queryByText(/previous value is back/)).toBeNull();
      expect(within(document.body).getByText('Undo')).toBeTruthy();
    });

    it('re-reads the store when the dialog is closed after something changed', async () => {
      saved();
      await saveOne();
      await press('Done');
      await waitFor(() => expect(refreshLive).toHaveBeenCalledTimes(1));
    });
  });
});
