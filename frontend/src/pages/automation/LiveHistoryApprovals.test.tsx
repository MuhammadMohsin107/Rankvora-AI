import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as apiMod from '../../lib/api';
import type { FixHistoryItem, FixHistoryPage } from '../../data/fixCenter.repository';

const { refreshLive, storeState } = vi.hoisted(() => ({
  refreshLive: vi.fn(),
  storeState: {
    issueTypes: [{ id: 'title-long', title: 'Title tags over the display limit', pillar: 'seo' }],
    results: [{ issueId: 'title-long', status: 'open', liveFix: { findingIds: [7], subPillar: 'title-tags', generator: 'ai', fieldLabel: 'SEO title', note: null } }],
    batches: [], approvals: [],
  } as { issueTypes: unknown[]; results: unknown[]; batches: unknown[]; approvals: unknown[] },
}));
vi.mock('../../state/store', () => ({ useStore: () => ({ state: storeState, refreshLive, syncStatus: 'ready' }) }));

import { LiveHistory as History } from './LiveHistory';
import { LiveApprovals as Approvals } from './LiveApprovals';

const item = (id: number, over: Partial<FixHistoryItem> = {}): FixHistoryItem => ({
  id, status: 'applied', findingId: 7, findingTitle: 'Title tags over the display limit', pillar: 'seo', subPillar: 'title-tags', resourceType: 'product', resourceId: String(id),
  resourceName: `Product ${id}`, resourcePath: null, field: 'seo.title', fieldLabel: 'SEO title', before: `before ${id}`, after: `after ${id}`, beforeSource: 'store', detail: null,
  at: new Date().toISOString(), canRevert: true, revertBlockedReason: null, ...over,
});
/** The Undo buttons, not the column that is also called Undo. */
const undoButtons = () => screen.getAllByText('Undo').filter((el) => el.tagName.toLowerCase() === 's-button');
const page = (items: FixHistoryItem[], p: number, total: number, totalPages: number): FixHistoryPage => ({ items, pagination: { page: p, limit: 10, total, totalPages } });

beforeEach(() => { vi.restoreAllMocks(); refreshLive.mockReset(); });

describe('History of a connected store', () => {
  it('asks the server for the page it shows and lets the merchant move through all of them', async () => {
    const get = vi.spyOn(apiMod.api, 'get').mockImplementation(async (path: string) => (
      path.includes('page=2') ? page([item(21, { findingTitle: 'Second page change' })], 2, 11, 2) : page(Array.from({ length: 10 }, (_, i) => item(i + 1)), 1, 11, 2)
    ) as never);
    const { container } = render(<MemoryRouter><History /></MemoryRouter>);
    expect(await screen.findByText(/page 1 of 2/)).toBeTruthy();
    expect(screen.getByText(/11 in total/)).toBeTruthy();
    expect(get).toHaveBeenCalledWith('/ai-fixes/history?page=1&limit=10');
    const table = container.querySelector('s-table')!;
    await act(async () => { table.dispatchEvent(new CustomEvent('nextpage', { bubbles: true })); table.dispatchEvent(new CustomEvent('NextPage', { bubbles: true })); });
    expect(await screen.findByText(/Second page change/)).toBeTruthy();
    expect(get).toHaveBeenCalledWith('/ai-fixes/history?page=2&limit=10');
  });

  it('offers Undo only where the server says it can go through, and shows its reason where it cannot', async () => {
    vi.spyOn(apiMod.api, 'get').mockResolvedValue(page([
      item(1),
      item(2, { canRevert: false, revertBlockedReason: 'Reconnect your Shopify store to grant Rankvora AI permission to save changes.' }),
      item(3, { status: 'failed', canRevert: false, detail: 'Title is too long for this theme' }),
      item(4, { status: 'reverted', canRevert: false, detail: 'Reverted. The previous value was written back to your store.' }),
    ], 1, 4, 1) as never);
    render(<MemoryRouter><History /></MemoryRouter>);
    await screen.findByText(/Product 1/);
    expect(undoButtons()).toHaveLength(1);
    expect(screen.getByText(/Reconnect your Shopify store to grant/)).toBeTruthy();
    expect(screen.getByText(/Title is too long for this theme/)).toBeTruthy();
  });

  it('reports the real answer to an undo, and reloads the list', async () => {
    const get = vi.spyOn(apiMod.api, 'get').mockResolvedValue(page([item(1)], 1, 1, 1) as never);
    const post = vi.spyOn(apiMod.api, 'post').mockResolvedValue({ proposalId: 1, resourceRef: 'product:1', written: false, reaudit: 'not-needed', reauditJobId: null } as never);
    render(<MemoryRouter><History /></MemoryRouter>);
    await screen.findByText(/Product 1/);
    await act(async () => { fireEvent.click(undoButtons()[0]); });
    expect(await screen.findByText('Nothing was written: your store already had the previous value.')).toBeTruthy();
    expect(post).toHaveBeenCalledWith('/ai-fixes/1/revert');
    await waitFor(() => expect(get.mock.calls.length).toBeGreaterThanOrEqual(2));
    expect(refreshLive).toHaveBeenCalled();
  });

  it('shows an undo the server refused as a refusal', async () => {
    vi.spyOn(apiMod.api, 'get').mockResolvedValue(page([item(1)], 1, 1, 1) as never);
    vi.spyOn(apiMod.api, 'post').mockRejectedValue(new apiMod.ApiError('This has been changed in your store since Rankvora AI saved it, so it was left as it is.', 409, 'FIX_CHANGED_SINCE'));
    render(<MemoryRouter><History /></MemoryRouter>);
    await screen.findByText(/Product 1/);
    await act(async () => { fireEvent.click(undoButtons()[0]); });
    expect(await screen.findByText(/Not undone: This has been changed in your store/)).toBeTruthy();
    expect(screen.queryByText(/previous value is back/)).toBeNull();
  });

  it('says so when the history cannot be read, instead of showing an empty one', async () => {
    vi.spyOn(apiMod.api, 'get').mockRejectedValue(new apiMod.ApiError('The server is unavailable.', 503));
    render(<MemoryRouter><History /></MemoryRouter>);
    expect(await screen.findByText('History could not be loaded')).toBeTruthy();
    expect(screen.queryByText('Nothing has been saved to your store yet')).toBeNull();
  });
});

describe('Approvals of a connected store', () => {
  it('lists only drafts the server holds, and explains that saving is the approval', async () => {
    vi.spyOn(apiMod.api, 'get').mockResolvedValue([
      { id: 1, findingId: 7, status: 'proposed' }, { id: 2, findingId: 7, status: 'proposed' }, { id: 3, findingId: 7, status: 'applied' }, { id: 4, findingId: 7, status: 'rejected' },
    ] as never);
    render(<MemoryRouter><Approvals /></MemoryRouter>);
    expect(await screen.findByText('Waiting for your decision')).toBeTruthy();
    expect(screen.getByText('Title tags over the display limit')).toBeTruthy();
    expect(screen.getByText('2')).toBeTruthy();
    expect(screen.getByText('Saving a change is the approval')).toBeTruthy();
    expect(screen.getByText('Review and save')).toBeTruthy();
  });

  it('shows an honest empty state, not a queue, when no draft is waiting', async () => {
    vi.spyOn(apiMod.api, 'get').mockResolvedValue([{ id: 3, findingId: 7, status: 'applied' }] as never);
    render(<MemoryRouter><Approvals /></MemoryRouter>);
    expect(await screen.findByText('No drafts are waiting for a decision')).toBeTruthy();
    expect(screen.queryByText('Waiting for your decision')).toBeNull();
    expect(screen.queryByText('Approve and apply')).toBeNull();
  });
});
