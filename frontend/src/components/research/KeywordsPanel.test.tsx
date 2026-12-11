import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ConsoleInfo, QueryReport, TrackedReport } from '../../data/keywords.repository';
import { api } from '../../lib/api';
import { ToastProvider } from '../Toast';
import KeywordsPanel from './KeywordsPanel';

vi.mock('../../lib/api', async (importActual) => ({
  ...(await importActual<typeof import('../../lib/api')>()),
  api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), delete: vi.fn(), download: vi.fn(), upload: vi.fn() },
}));

const ready: ConsoleInfo = { state: 'ready', siteUrl: 'sc-domain:mugs.example', startDate: '2026-11-01', endDate: '2026-11-28', message: null };
const notConnected: ConsoleInfo = { state: 'not_connected', siteUrl: null, startDate: null, endDate: null, message: null };

let queries: QueryReport;
let tracked: TrackedReport;

beforeEach(() => {
  queries = {
    console: ready,
    truncated: false,
    thresholds: { minImpressions: 10, lowCtrMinImpressions: 50 },
    rows: [
      { query: 'blue mug', clicks: 12, impressions: 300, ctr: 0.04, position: 6.4, previousPosition: 9.4, opportunity: 'striking', usualCtr: null },
      { query: 'mug shop', clicks: 40, impressions: 200, ctr: 0.2, position: 1.2, previousPosition: null, opportunity: null, usualCtr: null },
    ],
  };
  tracked = {
    console: ready,
    limit: 50,
    aiConfigured: true,
    suggestions: ['clay cups'],
    keywords: [{
      keyword: 'blue mug', addedAt: null, source: 'setup', previousPosition: 9.4,
      current: { clicks: 12, impressions: 300, ctr: 0.04, position: 6.4 },
      history: [
        { date: '2026-11-02', clicks: 1, impressions: 20, ctr: 0.05, position: 7 },
        { date: '2026-11-03', clicks: 2, impressions: 30, ctr: 0.066, position: 5 },
      ],
    }],
  };
  vi.mocked(api.get).mockImplementation(async (path: string) => {
    if (path.startsWith('/research/keywords/queries')) return queries as never;
    if (path.startsWith('/research/keywords/tracked')) return tracked as never;
    throw new Error(`unexpected GET ${path}`);
  });
  vi.mocked(api.post).mockImplementation(async (path: string) => {
    if (path === '/research/keywords/ideas') {
      return { model: 'test-model', ideas: [{ keyword: 'mug care guide', intent: 'informational', reason: 'You sell mugs.', seen: null }] } as never;
    }
    return [] as never;
  });
  vi.mocked(api.delete).mockResolvedValue([] as never);
});

function open() {
  render(
    <ToastProvider>
      <MemoryRouter>
        <KeywordsPanel />
      </MemoryRouter>
    </ToastProvider>,
  );
}

const sButton = (text: string) => screen.getByText((_, element) => element?.tagName === 'S-BUTTON' && element.textContent?.trim() === text);
const tab = (name: RegExp) => screen.getByRole('tab', { name });

describe('keyword research', () => {
  it('says what to connect, with a way there, when there is no search data', async () => {
    queries = { ...queries, console: notConnected, rows: [] };
    open();
    await waitFor(() => expect(document.querySelector('s-banner[heading="Connect Google Search Console"]')).not.toBeNull());
    expect(sButton('Open Integrations')).toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    expect(screen.getByText(/needs a paid keyword data source/)).toBeInTheDocument();
  });

  it('lists real searches, sorts them, and tracks or writes about one', async () => {
    open();
    const row = (await screen.findByRole('rowheader', { name: 'mug shop' })).closest('tr')!;
    expect(within(row).getByText('20.0%')).toBeInTheDocument();
    // Most clicks first, until another column is asked for.
    const names = () => screen.getAllByRole('rowheader').map((cell) => cell.textContent);
    expect(names()).toEqual(['mug shop', 'blue mug']);
    fireEvent.click(screen.getByRole('button', { name: 'Impressions' }));
    expect(names()).toEqual(['blue mug', 'mug shop']);

    expect(screen.getByRole('link', { name: 'Write about mug shop' })).toHaveAttribute('href', '/content-studio?new=blog&keyword=mug%20shop');
    expect(await screen.findByRole('button', { name: 'blue mug is tracked' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Track mug shop' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/research/keywords/tracked', { keywords: ['mug shop'], source: 'search-console' }));
  });

  it('shows only what is worth working on, with the reason', async () => {
    open();
    await screen.findByRole('rowheader', { name: 'mug shop' });
    fireEvent.click(tab(/^Opportunities/));
    expect(screen.getByText('Within reach.')).toBeInTheDocument();
    expect(screen.getByText(/Ranking between 4 and 20/)).toBeInTheDocument();
    expect(screen.queryByRole('rowheader', { name: 'mug shop' })).not.toBeInTheDocument();
  });

  it('follows tracked keywords over time, and a removal can be undone', async () => {
    open();
    await screen.findByRole('rowheader', { name: 'mug shop' });
    fireEvent.click(tab(/^Tracked/));

    fireEvent.click(screen.getByRole('button', { name: 'Position over time for blue mug' }));
    const slider = screen.getByRole('slider', { name: 'Position of blue mug, day by day' });
    expect(slider.getAttribute('aria-valuetext')).toContain('position 5.0');
    fireEvent.keyDown(slider, { key: 'Home' });
    expect(slider.getAttribute('aria-valuetext')).toContain('position 7.0');

    fireEvent.click(screen.getByRole('button', { name: 'Track clay cups' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/research/keywords/tracked', { keywords: ['clay cups'], source: 'setup' }));

    const stop = screen.getByRole('button', { name: 'Stop tracking blue mug' });
    await waitFor(() => expect(stop).toBeEnabled());
    fireEvent.click(stop);
    await waitFor(() => expect(api.delete).toHaveBeenCalledWith('/research/keywords/tracked?keyword=blue%20mug'));
    fireEvent.click(await screen.findByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/research/keywords/tracked', { keywords: ['blue mug'], source: 'setup' }));
  });

  it('adds a typed keyword on Enter', async () => {
    open();
    await screen.findByRole('rowheader', { name: 'mug shop' });
    fireEvent.click(tab(/^Tracked/));
    const input = document.querySelector('s-text-field[label="Add a keyword"]') as HTMLElement & { value: string };
    await act(async () => {});
    await act(async () => { input.value = 'travel mug'; input.dispatchEvent(new Event('input')); });
    await act(async () => { fireEvent.keyDown(input, { key: 'Enter' }); });
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/research/keywords/tracked', { keywords: ['travel mug'], source: 'manual' }));
  });

  it('labels ideas as suggestions with no search data', async () => {
    open();
    await screen.findByRole('rowheader', { name: 'mug shop' });
    fireEvent.click(tab(/^Ideas/));
    expect(screen.getByText(/AI suggestions to check, not search data/)).toBeInTheDocument();
    fireEvent.click(sButton('Suggest ideas'));
    expect(await screen.findByText('mug care guide')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Write about mug care guide' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Track mug care guide' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/research/keywords/tracked', { keywords: ['mug care guide'], source: 'idea' }));
  });

  it('offers no ideas button when AI is not set up', async () => {
    tracked = { ...tracked, aiConfigured: false };
    open();
    await screen.findByRole('rowheader', { name: 'mug shop' });
    fireEvent.click(tab(/^Ideas/));
    expect(screen.getByText(/AI ideas are not set up on this server/)).toBeInTheDocument();
    expect(screen.queryByText('Suggest ideas')).not.toBeInTheDocument();
  });
});
