import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '../components/Toast';
import type { BatchOutcome, CoveragePage, CoverageView } from '../data/indexCoverage.repository';
import { api, ApiError } from '../lib/api';
import IndexCoverage from './IndexCoverage';

vi.mock('../lib/api', async (importActual) => ({
  ...(await importActual<typeof import('../lib/api')>()),
  api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), delete: vi.fn(), download: vi.fn(), upload: vi.fn() },
}));

const page = (changes: Partial<CoveragePage> = {}): CoveragePage => ({
  url: 'https://shop.example/products/mug', status: 'not-indexed', due: false, reason: 'Crawled - currently not indexed',
  checkedAt: '2026-12-09T10:00:00.000Z', lastCrawlTime: '2026-12-01T10:00:00.000Z', googleCanonical: null, userCanonical: null,
  robotsTxtState: 'ALLOWED', indexingState: null, pageFetchState: null, inspectionLink: 'https://search.google.com/inspect', error: null,
  change: null, changes: [], ...changes,
});

const checked = (changes: Partial<NonNullable<CoverageView['check']>> = {}): CoverageView => ({
  connection: { connected: true, siteUrl: 'sc-domain:shop.example' },
  quota: { used: 3, limit: 2000 },
  check: {
    siteUrl: 'sc-domain:shop.example', propertyChanged: false, listedAt: '2026-12-09T09:00:00.000Z', pages: 3, sitemapUrlCount: 3,
    outsideProperty: 0, notes: [], counts: { indexed: 2, notIndexed: 1, unanswered: 0, pending: 0 }, run: null,
    reasons: [{ reason: 'Crawled - currently not indexed', status: 'not-indexed', count: 1 }], history: [], ...changes,
  },
  results: { items: [page()], total: 1, page: 1, pageSize: 25 },
});

const empty: CoverageView = {
  connection: { connected: true, siteUrl: 'sc-domain:shop.example' }, quota: { used: 0, limit: 2000 }, check: null,
  results: { items: [], total: 0, page: 1, pageSize: 25 },
};

const outcome = (changes: Partial<BatchOutcome> = {}): BatchOutcome => ({ checked: 3, remaining: 0, total: 3, done: 3, finished: true, stopped: null, retryAfterMs: null, ...changes });

let view: CoverageView;
let batches: Array<BatchOutcome | ApiError>;

beforeEach(() => {
  view = empty;
  batches = [];
  vi.mocked(api.get).mockReset().mockImplementation(async () => view as never);
  vi.mocked(api.post).mockReset().mockImplementation(async (path: string) => {
    if (path.endsWith('/start')) {
      view = checked({ counts: { indexed: 0, notIndexed: 0, unanswered: 0, pending: 3 }, run: { kind: 'all', startedAt: '', total: 3, done: 0, failed: 0, remaining: 3 } });
      return { pages: 3 } as never;
    }
    if (path.endsWith('/recheck')) return { queued: 1 } as never;
    const next = batches.shift() ?? outcome();
    if (next instanceof ApiError) throw next;
    if (next.finished) view = checked();
    return next as never;
  });
});

const open = () => render(<ToastProvider><MemoryRouter><IndexCoverage /></MemoryRouter></ToastProvider>);
const button = (container: HTMLElement, label: string) =>
  [...container.querySelectorAll('s-button')].find((element) => element.textContent?.startsWith(label)) as HTMLElement | undefined;
const posts = () => vi.mocked(api.post).mock.calls.map(([path]) => path.replace('/ai-discovery/index-coverage', ''));

describe('index coverage', () => {
  it('asks for Search Console to be connected before offering a check', async () => {
    view = { ...empty, connection: { connected: false, siteUrl: null } };
    const { container } = open();
    expect(await screen.findByText('Connect Google Search Console')).toBeTruthy();
    expect(button(container, 'Check all pages')).toBeUndefined();
    expect(button(container, 'Open Integrations')).toBeTruthy();
  });

  it('reads the sitemap, then asks group by group until none are left', async () => {
    batches = [outcome({ finished: false, done: 2, remaining: 1 }), outcome()];
    const { container } = open();
    await screen.findByText('Not checked yet');
    await act(async () => { fireEvent.click(button(container, 'Check all pages')!); });
    await waitFor(() => expect(posts()).toEqual(['/start', '/batch', '/batch']));
    await screen.findByText('What Google says');
    expect(screen.getByText('Crawled - currently not indexed', { selector: 'p' })).toBeTruthy();
  });

  it('stops when Google’s limit is reached and offers to continue', async () => {
    batches = [outcome({ finished: false, done: 1, remaining: 2, stopped: 'google-limit' })];
    const { container } = open();
    await screen.findByText('Not checked yet');
    await act(async () => { fireEvent.click(button(container, 'Check all pages')!); });
    await waitFor(() => expect(container.querySelector('s-banner[tone="warning"]')?.textContent).toMatch(/URL Inspection limit/));
    expect(posts()).toEqual(['/start', '/batch']);
    expect(button(container, 'Continue (3 left)')).toBeTruthy();
  });

  it('shows the server’s reason when a group fails, and keeps the results', async () => {
    view = checked({ run: { kind: 'all', startedAt: '', total: 3, done: 2, failed: 0, remaining: 1 } });
    batches = [new ApiError('Reconnect Google to continue.', 401, 'GOOGLE_REAUTH_REQUIRED')];
    const { container } = open();
    await screen.findByText('What Google says');
    await act(async () => { fireEvent.click(button(container, 'Continue (1 left)')!); });
    await waitFor(() => expect(container.querySelector('s-banner[tone="critical"]')?.textContent).toMatch(/Reconnect Google/));
    expect(screen.getByText('What Google says')).toBeTruthy();
  });

  it('checks one page again from its row, and shows its details', async () => {
    view = checked();
    const { container } = open();
    await screen.findByText('/products/mug');
    await act(async () => { fireEvent.click(button(container, 'Details')!); });
    expect(screen.getByText('Open in Search Console', { exact: false })).toBeTruthy();
    // The row's own button is labelled exactly "Check".
    const row = [...container.querySelectorAll('s-button')].find((element) => element.textContent === 'Check') as HTMLElement;
    await act(async () => { fireEvent.click(row); });
    await waitFor(() => expect(posts()).toEqual(['/recheck', '/batch']));
    expect(vi.mocked(api.post).mock.calls[0]![1]).toEqual({ scope: 'selected', urls: ['https://shop.example/products/mug'] });
  });

  it('filters by Google’s reason and exports what is filtered', async () => {
    view = checked();
    vi.mocked(api.download).mockResolvedValue({ blob: new Blob(['a']), filename: 'x.csv' });
    URL.createObjectURL = vi.fn(() => 'blob:x');
    URL.revokeObjectURL = vi.fn();
    const { container } = open();
    await screen.findByText('Reasons');
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Crawled - currently not indexed/ })); });
    await waitFor(() => expect(vi.mocked(api.get).mock.calls[vi.mocked(api.get).mock.calls.length - 1]![0]).toContain('reason=Crawled'));
    await act(async () => { fireEvent.click(button(container, 'Export CSV')!); });
    expect(vi.mocked(api.download).mock.calls[0]![0]).toMatch(/\/export\?filter=not-indexed&reason=Crawled/);
  });
});
