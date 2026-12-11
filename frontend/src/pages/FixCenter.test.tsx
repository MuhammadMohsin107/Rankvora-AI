import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { FindingRow } from '../data/api.types';
import type { FixHistoryItem } from '../data/fixCenter.repository';
import { ApiError } from '../lib/api';

// Only the network is stood in for: the filters, sorting, paging, dialogs and messages are real.
vi.mock('../data/fixCenter.repository', async (importActual) => ({
  ...(await importActual<typeof import('../data/fixCenter.repository')>()),
  fetchFixCenter: vi.fn(),
  fetchFixHistory: vi.fn(),
  revertFix: vi.fn(),
}));
vi.mock('../data/findings.repository', async (importActual) => ({
  ...(await importActual<typeof import('../data/findings.repository')>()),
  updateFindingStatus: vi.fn(),
  updateFindingStatuses: vi.fn(),
}));
vi.mock('../data/useAuditRun', () => ({ useAuditCompletion: vi.fn(), followAuditRun: vi.fn() }));
vi.mock('../components/audit/RunAuditButton', () => ({ default: () => <p>run audit button</p> }));

import { ToastProvider } from '../components/Toast';
import { fetchFixCenter, fetchFixHistory, revertFix } from '../data/fixCenter.repository';
import { updateFindingStatus, updateFindingStatuses } from '../data/findings.repository';
import { followAuditRun } from '../data/useAuditRun';
import FixCenter from './FixCenter';

function finding(id: number, title: string, extra: Partial<FindingRow> = {}): FindingRow {
  return {
    id, auditId: 1, pillar: 'seo', subPillar: 'title-tags', title, severity: 'medium', status: 'open', resolutionType: null,
    affectedCount: 3, affectedLabel: 'pages', scoreLift: 1, problem: `${title} problem`, why: `${title} why`,
    recommendation: `${title} recommendation`, evidence: [`${title} evidence`], evidenceRows: null, details: null, statusChangedAt: null,
    ...extra,
  };
}

const ROWS = [
  finding(1, 'Titles too short', { severity: 'critical', affectedCount: 4 }),
  finding(2, 'Missing descriptions', { subPillar: 'meta-descriptions', severity: 'high', affectedCount: 9 }),
  finding(3, 'Thin product copy', { pillar: 'content', subPillar: 'product-descriptions', severity: 'low', status: 'ignored' }),
  finding(4, 'Files could not be checked', { pillar: 'ai-discovery', subPillar: 'agents-md', severity: 'low', details: { notChecked: true } }),
];

function loaded(rows: FindingRow[] = ROWS) {
  vi.mocked(fetchFixCenter).mockResolvedValue({ rows, analysedAt: '2026-01-05T00:00:00Z', noAudit: null });
}

function LocationProbe() {
  const { search } = useLocation();
  return <p data-testid="where">{search}</p>;
}

async function open(url = '/fix-center') {
  render(
    <MemoryRouter initialEntries={[url]}>
      <ToastProvider>
        <LocationProbe />
        <FixCenter />
      </ToastProvider>
    </MemoryRouter>,
  );
  // The loads resolve, and the Polaris fields attach their listeners in an effect.
  await act(async () => {});
}

const titles = () => within(screen.getByRole('list', { name: 'Issues' })).getAllByRole('listitem').map((row) => within(row).getAllByRole('button')[0].textContent);

async function choose(label: string, value: string) {
  const select = document.querySelector(`s-select[label="${label}"]`) as HTMLElement & { value: string };
  await act(async () => {
    select.value = value;
    select.dispatchEvent(new Event('change'));
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  loaded();
  vi.mocked(updateFindingStatus).mockImplementation(async (id, status) => ({ ...ROWS.find((row) => row.id === id)!, status }));
  vi.mocked(updateFindingStatuses).mockImplementation(async (ids, status) => ids.map((id) => ({ ...finding(id, `Issue ${id}`), status })));
});

describe('Fix Center issues', () => {
  it('lists the issues with what still needs doing first, and leaves unchecked notes out until asked', async () => {
    await open();
    expect(titles()).toEqual(['Titles too short', 'Missing descriptions', 'Thin product copy']);
    expect(screen.getByRole('tab', { name: /^All\s*3$/ })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tab', { name: /^Ignored\s*1$/ })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('checkbox', { name: /Also show 1 note/ }));
    expect(titles()).toContain('Files could not be checked');
  });

  it('takes the severity and status from the address, and clears them', async () => {
    await open('/fix-center?severity=critical&status=open');
    expect(titles()).toEqual(['Titles too short']);
    expect(screen.getByRole('tab', { name: /^Open\s*1$/ })).toHaveAttribute('aria-selected', 'true');

    fireEvent.click(screen.getByRole('tab', { name: /Ignored/ }));
    expect(screen.getByTestId('where').textContent).toBe('?severity=critical&status=ignored');
    fireEvent.click(screen.getByText('Clear filters'));
    expect(screen.getByTestId('where').textContent).toBe('');
    expect(titles()).toHaveLength(3);
  });

  it('searches, narrows by area and sorts', async () => {
    await open();
    const search = document.querySelector('s-search-field') as HTMLElement & { value: string };
    await act(async () => { search.value = 'missing'; search.dispatchEvent(new Event('input')); });
    expect(titles()).toEqual(['Missing descriptions']);
    await act(async () => { search.value = ''; search.dispatchEvent(new Event('input')); });

    await choose('Area', 'content');
    expect(titles()).toEqual(['Thin product copy']);
    await choose('Area', 'all');
    await choose('Sort by', 'affected');
    expect(titles()).toEqual(['Missing descriptions', 'Titles too short', 'Thin product copy']);
  });

  it('changes one issue at once, and undoes it from the message', async () => {
    await open();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Ignore: Titles too short' })); });
    expect(updateFindingStatus).toHaveBeenCalledWith(1, 'ignored');
    expect(screen.getByRole('button', { name: 'Reopen: Titles too short' })).toBeInTheDocument();

    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Undo' })); });
    expect(updateFindingStatus).toHaveBeenLastCalledWith(1, 'open');
    expect(screen.getByRole('button', { name: 'Ignore: Titles too short' })).toBeInTheDocument();
  });

  it('says so, and changes nothing on screen, when a change is refused', async () => {
    vi.mocked(updateFindingStatus).mockRejectedValue(new ApiError('Finding not found', 404, 'FINDING_NOT_FOUND'));
    await open();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Resolve: Titles too short' })); });
    expect(document.querySelector('s-banner[heading="Not every issue was changed"]')).toHaveTextContent('The issue was not changed. Finding not found');
    expect(screen.getByRole('button', { name: 'Resolve: Titles too short' })).toBeInTheDocument();
  });

  it('confirms a bulk change, sends it in batches of 100 and reports what did not go through', async () => {
    loaded(Array.from({ length: 150 }, (_, index) => finding(index + 1, `Issue ${index + 1}`)));
    vi.mocked(updateFindingStatuses)
      .mockImplementationOnce(async (ids, status) => ids.map((id) => ({ ...finding(id, `Issue ${id}`), status })))
      .mockRejectedValueOnce(new ApiError('Something went wrong', 500));
    await open();
    expect(titles()).toHaveLength(20);

    fireEvent.click(screen.getByRole('checkbox', { name: 'Select all on this page' }));
    fireEvent.click(screen.getByRole('button', { name: 'Select all 150 matching' }));
    fireEvent.click(within(screen.getByRole('group', { name: 'Change the selected issues' })).getByRole('button', { name: 'Resolve' }));
    const dialog = screen.getByRole('alertdialog');
    expect(dialog).toHaveTextContent('Resolve 150 issues?');
    expect(updateFindingStatuses).not.toHaveBeenCalled();

    await act(async () => { fireEvent.click(within(dialog).getByRole('button', { name: 'Resolve' })); });
    expect(vi.mocked(updateFindingStatuses).mock.calls.map(([ids]) => ids.length)).toEqual([100, 50]);
    expect(document.querySelector('s-banner[heading="Not every issue was changed"]')).toHaveTextContent('50 issues were not changed. Something went wrong');
    expect(screen.getByRole('tab', { name: /^Resolved\s*100$/ })).toBeInTheDocument();
    // What was not changed stays ticked, ready to try again.
    expect(screen.getByText('50 selected')).toBeInTheDocument();
  });

  it('opens one issue beside the list, links to its page and closes on Escape', async () => {
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'Missing descriptions' }));
    const drawer = screen.getByRole('dialog');
    expect(drawer).toHaveTextContent('Missing descriptions recommendation');
    expect(drawer).toHaveTextContent('Missing descriptions evidence');
    expect(within(drawer).getByRole('link', { name: /Open Meta descriptions/ })).toHaveAttribute('href', '/seo/meta-descriptions');
    expect(within(drawer).getByRole('button', { name: 'Close issue detail' })).toHaveFocus();

    await act(async () => { fireEvent.keyDown(document.activeElement!, { key: 'Escape' }); });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Missing descriptions' })).toBeInTheDocument();
  });

  it('offers an analysis when there is none', async () => {
    vi.mocked(fetchFixCenter).mockResolvedValue({ rows: [], analysedAt: null, noAudit: 'Run an analysis to see the issues in your store.' });
    await open();
    expect(screen.getByRole('heading', { name: 'No analysis to show yet' })).toBeInTheDocument();
    expect(screen.getByText('run audit button')).toBeInTheDocument();
  });

  it('offers to try again when the issues cannot be loaded', async () => {
    vi.mocked(fetchFixCenter).mockRejectedValueOnce(new ApiError('The server is busy', 503));
    await open();
    expect(document.querySelector('s-banner[heading="Your issues could not be loaded"]')).toHaveTextContent('The server is busy');
    await act(async () => { fireEvent.click(screen.getByText('Try again')); });
    expect(titles()).toHaveLength(3);
  });
});

// ─── History ─────────────────────────────────────────────────────────

function entry(id: number, extra: Partial<FixHistoryItem> = {}): FixHistoryItem {
  return {
    id, status: 'applied', findingId: 1, findingTitle: 'Titles too short', pillar: 'seo', subPillar: 'title-tags',
    resourceType: 'product', resourceId: String(id), resourceName: `Mug ${id}`, resourcePath: `/products/mug-${id}`,
    field: 'seo.title', fieldLabel: 'SEO title', before: 'Old title', after: 'New and clearer title', beforeSource: 'store',
    detail: null, at: '2026-01-05T10:00:00Z', canRevert: true, revertBlockedReason: null,
    ...extra,
  };
}

const historyOf = (items: FixHistoryItem[]) => ({ items, pagination: { page: 1, limit: 10, total: items.length, totalPages: 1 } });

describe('Fix Center history', () => {
  beforeEach(() => {
    vi.mocked(fetchFixHistory).mockResolvedValue(historyOf([
      entry(1),
      entry(2, { status: 'failed', detail: 'Title is reserved', canRevert: false, beforeSource: null }),
      entry(3, { canRevert: false, revertBlockedReason: 'Reconnect your Shopify store.', resourceName: null }),
    ]));
  });

  it('shows what was saved and what failed, and asks the server for one result at a time', async () => {
    await open('/fix-center?tab=history');
    const list = screen.getByRole('list', { name: 'Fix history' });
    expect(list).toHaveTextContent('Mug 1');
    expect(list).toHaveTextContent('Title is reserved');
    expect(list).toHaveTextContent('Product 3');
    expect(list).toHaveTextContent('Cannot be undone here: Reconnect your Shopify store.');
    expect(screen.getAllByRole('button', { name: /^Undo the/ })).toHaveLength(1);
    expect(fetchFixCenter).not.toHaveBeenCalled();

    await act(async () => { fireEvent.click(screen.getByRole('tab', { name: 'Failed' })); });
    expect(fetchFixHistory).toHaveBeenLastCalledWith({ status: 'failed', page: 1 });
  });

  it('undoes after confirming, follows the re-analysis and reloads', async () => {
    vi.mocked(revertFix).mockResolvedValue({ proposalId: 1, resourceRef: 'product:1', written: true, reaudit: 'queued', reauditJobId: 77 });
    await open('/fix-center?tab=history');
    fireEvent.click(screen.getByRole('button', { name: 'Undo the SEO title of Mug 1' }));
    const dialog = screen.getByRole('alertdialog');
    expect(dialog).toHaveTextContent('will go back to what it was before');
    expect(revertFix).not.toHaveBeenCalled();

    await act(async () => { fireEvent.click(within(dialog).getByRole('button', { name: 'Undo change' })); });
    expect(revertFix).toHaveBeenCalledWith(1);
    expect(followAuditRun).toHaveBeenCalledWith(77);
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(screen.getByRole('status', { name: '' })).toHaveTextContent('The previous value is back in your store');
    await waitFor(() => expect(fetchFixHistory).toHaveBeenCalledTimes(2));
  });

  it('keeps the dialog open with the reason when the undo is refused', async () => {
    vi.mocked(revertFix).mockRejectedValue(new ApiError('This has been changed in your store since Rankvora AI saved it, so it was left as it is.', 409, 'FIX_CHANGED_SINCE'));
    await open('/fix-center?tab=history');
    fireEvent.click(screen.getByRole('button', { name: 'Undo the SEO title of Mug 1' }));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Undo change' })); });

    const dialog = screen.getByRole('alertdialog');
    expect(within(dialog).getByRole('alert')).toHaveTextContent('left as it is');
    expect(followAuditRun).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
  });

  it('says there is nothing yet', async () => {
    vi.mocked(fetchFixHistory).mockResolvedValue(historyOf([]));
    await open('/fix-center?tab=history');
    expect(screen.getByText(/Nothing has been saved to your store/)).toBeInTheDocument();
  });
});
