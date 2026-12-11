import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '../components/Toast';
import type { AnalysisComparison, AnalysisSummary, ReportIssue } from '../data/reports.repository';
import { ApiError, api } from '../lib/api';
import Reports from './Reports';

// Only the network is stood in for, with analyses that exist for this test only.
vi.mock('../lib/api', async (importActual) => ({
  ...(await importActual<typeof import('../lib/api')>()),
  api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), delete: vi.fn(), download: vi.fn(), upload: vi.fn() },
}));

const ref = (id: number, score: number | null) => ({ id, runAt: `2026-11-0${id}T10:00:00.000Z`, overallScore: score });
const list = [
  { ...ref(3, 72), issues: 2, critical: 1 },
  { ...ref(2, null), issues: 0, critical: 0 },
  { ...ref(1, 60), issues: 1, critical: 0 },
];

const issue = (id: number, title: string): ReportIssue => ({
  id, pillar: 'seo', subPillar: 'title-tags', title, severity: 'high', status: 'open', affectedCount: 4, affectedLabel: 'pages',
});

const comparison: AnalysisComparison = {
  current: ref(3, 72),
  previous: ref(1, 60),
  overall: { current: 72, previous: 60, delta: 12 },
  pillars: [{ pillar: 'seo', current: 80, previous: 70, delta: 10, areas: [{ subPillar: 'title-tags', current: 80, previous: null, delta: null }] }],
  issues: { appeared: [{ ...issue(10, 'A new problem'), firstCheck: true }], gone: [{ ...issue(11, 'A fixed problem'), status: 'resolved' }], notRechecked: [], continuing: 1 },
};

const summary = (id: number): AnalysisSummary => ({
  ...ref(id, 60),
  previous: null,
  pillars: [{ pillar: 'seo', score: 60, checksPassed: 6, checksTotal: 10, areas: [{ subPillar: 'title-tags', score: null, analyzed: null, healthy: null, unavailableReason: 'The storefront could not be read' }] }],
  issues: [issue(20, 'Pages with long titles'), { ...issue(21, 'A problem set aside'), status: 'ignored' }],
});

let analyses = list;

beforeEach(() => {
  vi.resetAllMocks();
  analyses = list;
  vi.mocked(api.get).mockImplementation(async (path: string) => {
    if (path.startsWith('/reports/audits?')) return { items: analyses, total: analyses.length } as never;
    if (path.startsWith('/reports/audits/99')) throw new ApiError('Report not found', 404, 'REPORT_NOT_FOUND');
    const one = /^\/reports\/audits\/(\d+)/.exec(path);
    if (one) return summary(Number(one[1])) as never;
    if (path.startsWith('/reports/comparison')) return comparison as never;
    if (path.startsWith('/reports/trend')) return [] as never;
    if (path === '/stores/current') return { name: 'Test Store' } as never;
    throw new Error(`unexpected ${path}`);
  });
  vi.mocked(api.download).mockResolvedValue({ blob: new Blob(['a']), filename: 'report.csv' });
  URL.createObjectURL = vi.fn(() => 'blob:test');
  URL.revokeObjectURL = vi.fn();
  // jsdom would try to navigate to the blob when the download link is clicked.
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
});
afterEach(() => { vi.restoreAllMocks(); });

function Where() {
  const { search } = useLocation();
  return <p data-testid="where">{search}</p>;
}

function open(url = '/reports') {
  render(
    <ToastProvider>
      <MemoryRouter initialEntries={[url]}>
        <Where />
        <Reports />
      </MemoryRouter>
    </ToastProvider>,
  );
}

const button = (text: string) => screen.getByText((_, element) => element?.tagName === 'S-BUTTON' && element.textContent?.trim() === text);
const select = (label: string) => document.querySelector(`s-select[label="${label}"]`) as HTMLElement & { value: string };

describe('an issue’s status', () => {
  it('is named beside each issue, so one the merchant ignored is recognisable', async () => {
    open('/reports?view=summary&audit=3');
    const row = (await screen.findByText('A problem set aside')).closest('li') as HTMLElement;
    expect(within(row).getByText('Ignored')).toBeInTheDocument();
    const other = screen.getByText('Pages with long titles').closest('li') as HTMLElement;
    expect(within(other).getByText('Open')).toBeInTheDocument();
  });
});

describe('comparing', () => {
  it('opens on the latest analysis against the measured one before it', async () => {
    open();
    expect(await screen.findByText('A new problem')).toBeInTheDocument();
    // The unmeasured run between them is skipped.
    expect(api.get).toHaveBeenCalledWith('/reports/comparison?currentId=3&previousId=1&exclude=cro');
    expect(screen.getByText('12 points')).toBeInTheDocument();
    expect(screen.getByText('1 issue is in both analyses.')).toBeInTheDocument();
    expect(screen.getByText('The earlier analysis did not check this area.')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: /^Gone/ }));
    expect(screen.getByText('A fixed problem')).toBeInTheDocument();
    expect(screen.getByText('Resolved')).toBeInTheDocument();
    expect(screen.getByText('Their status is the one recorded on the earlier analysis.')).toBeInTheDocument();
    expect(screen.queryByText('A new problem')).not.toBeInTheDocument();
  });

  it('keeps the earlier one earlier, whichever way round they are picked', async () => {
    open('/reports?view=compare&from=1&to=2');
    await screen.findByText('A new problem');
    await act(async () => {
      select('Earlier analysis').value = '3';
      fireEvent(select('Earlier analysis'), new Event('change'));
    });
    expect(screen.getByTestId('where')).toHaveTextContent('from=2&to=3');
  });

  it('asks for two different analyses', async () => {
    open('/reports?view=compare&from=3&to=3');
    expect(await screen.findByText('Pick two different analyses to compare.')).toBeInTheDocument();
    expect(api.get).not.toHaveBeenCalledWith(expect.stringContaining('/reports/comparison'));
  });

  it('exports the comparison on screen, without hidden pillars', async () => {
    open();
    await screen.findByText('A new problem');
    await act(async () => { fireEvent.click(button('Export CSV')); });
    expect(api.download).toHaveBeenCalledWith('/reports/export?auditId=3&previousId=1&exclude=cro', 'rankvora-ai-report.csv');
  });

  it('says a second analysis is needed when there is only one', async () => {
    analyses = [list[0]];
    open('/reports?view=compare');
    expect(await screen.findByText(/A comparison needs two analyses/)).toBeInTheDocument();
  });
});

describe('one analysis', () => {
  it('opens the one the address names', async () => {
    open('/reports?audit=1');
    expect(await screen.findByText('Pages with long titles')).toBeInTheDocument();
    expect(api.get).toHaveBeenCalledWith('/reports/audits/1?exclude=cro');
    expect(screen.getByText('The storefront could not be read')).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Summary' })).toHaveAttribute('aria-selected', 'true');
  });

  it('says when the address names one that cannot be opened, and offers the latest', async () => {
    open('/reports?audit=99');
    expect(await screen.findByText('Report not found')).toBeInTheDocument();
    fireEvent.click(button('Open the latest analysis'));
    expect(await screen.findByText('Pages with long titles')).toBeInTheDocument();
    expect(screen.getByTestId('where')).toHaveTextContent('audit=3');
  });

  it('is opened from the list of all analyses', async () => {
    open('/reports?view=history');
    const table = await screen.findByRole('region', { name: 'All analyses' });
    expect(within(table).getAllByRole('row')).toHaveLength(4);
    fireEvent.click(within(table).getAllByText('Open')[2]);
    expect(await screen.findByText('Pages with long titles')).toBeInTheDocument();
    expect(screen.getByTestId('where')).toHaveTextContent('audit=1');
  });
});

describe('printing', () => {
  it('says when no print window opens, and offers the report as a file', async () => {
    // A frame that may not open dialogs ignores the call: nothing is announced.
    window.print = vi.fn();
    open('/reports?audit=1');
    await screen.findByText('Pages with long titles');

    fireEvent.click(button('Print or save as PDF'));
    expect(window.print).toHaveBeenCalledTimes(1);
    expect(await screen.findByText(/may not allow printing/, undefined, { timeout: 3000 })).toBeInTheDocument();

    fireEvent.click(button('Download printable file'));
    const file = vi.mocked(URL.createObjectURL).mock.calls[0][0] as Blob;
    expect(file.type).toBe('text/html;charset=utf-8');
    const html = await file.text();
    expect(html).toContain('<h1>Rankvora AI report,');
    expect(html).toContain('Pages with long titles');
    expect(html).toContain('Test Store');
  });

  it('says nothing when printing starts', async () => {
    window.print = vi.fn(() => { window.dispatchEvent(new Event('beforeprint')); });
    open('/reports?audit=1');
    await screen.findByText('Pages with long titles');
    fireEvent.click(button('Print or save as PDF'));
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 1200)); });
    expect(screen.queryByText(/may not allow printing/)).not.toBeInTheDocument();
  });
});

describe('with nothing to show', () => {
  it('offers to create the first report, which runs an analysis', async () => {
    analyses = [];
    vi.mocked(api.post).mockRejectedValue(new ApiError('Connect your store first', 409, 'STORE_NOT_CONNECTED'));
    open();
    expect(await screen.findByText('No analysis of this store yet')).toBeInTheDocument();
    await act(async () => { fireEvent.click(document.querySelector('s-button[accessibilitylabel^="Create report"]')!); });
    expect(api.post).toHaveBeenCalledWith('/audits/run');
  });

  it('says when the reports could not be loaded, and tries again', async () => {
    const serve = vi.mocked(api.get).getMockImplementation()!;
    vi.mocked(api.get).mockRejectedValue(new Error('The server is unavailable'));
    open();
    expect(await screen.findByText('The server is unavailable')).toBeInTheDocument();
    vi.mocked(api.get).mockImplementation(serve);
    fireEvent.click(button('Try again'));
    await waitFor(() => expect(screen.getByRole('tablist', { name: 'Report view' })).toBeInTheDocument());
  });
});
