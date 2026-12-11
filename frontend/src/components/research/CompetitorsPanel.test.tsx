import { act, configure, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '../Toast';
import type { CompetitorPage, CompetitorStanding, SiteFacts } from '../../data/aiVisibility.repository';
import { ApiError, api } from '../../lib/api';
import CompetitorsPanel from './CompetitorsPanel';

// The suite's files run side by side, and a first render under that load can pass the default second.
configure({ asyncUtilTimeout: 5_000 });

// Only the network is stood in for.
vi.mock('../../lib/api', async (importActual) => ({
  ...(await importActual<typeof import('../../lib/api')>()),
  api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), delete: vi.fn(), download: vi.fn(), upload: vi.fn() },
}));

const rival = (domain: string, over: Partial<CompetitorStanding> = {}): CompetitorStanding => ({
  domain, term: domain.split('.')[0]!, addedAt: null, answers: 0, named: 0, namedWithoutYou: 0, aheadOfYou: 0, youNamed: 0, byEngine: {}, ...over,
});
const page = (competitors: CompetitorStanding[]): CompetitorPage => ({ days: 90, storeDomain: 'northline.example', max: 5, recordedAnswers: 0, competitors });

const facts = (domain: string, over: Partial<SiteFacts> = {}): SiteFacts => ({
  domain, origin: `https://${domain}`, problem: null, title: `${domain} title`, metaDescription: null, schemaTypes: ['Organization'],
  robots: { found: true, crawlers: [{ name: 'GPTBot', vendor: 'OpenAI', allowed: true }] }, llmsTxt: true, agentsMd: false,
  sitemap: { found: true, url: `https://${domain}/sitemap.xml`, urls: 12, isIndex: false }, ...over,
});

const renderPanel = () =>
  render(
    <ToastProvider>
      <MemoryRouter>
        <CompetitorsPanel />
      </MemoryRouter>
    </ToastProvider>,
  );

const button = (label: string) => screen.getByText(label, { selector: 's-button' });

function type(label: string, value: string) {
  const field = document.querySelector(`s-text-field[label="${label}"]`) as HTMLElement & { value: string };
  act(() => {
    field.value = value;
    field.dispatchEvent(new Event('input'));
  });
}

beforeEach(() => {
  vi.resetAllMocks();
});

describe('competitors', () => {
  it('adds one from an empty list and shows why a bad address was refused', async () => {
    vi.mocked(api.get).mockResolvedValue(page([]) as never);
    vi.mocked(api.post)
      .mockRejectedValueOnce(new ApiError('Enter a website address, for example rival.com.', 400))
      .mockResolvedValueOnce(page([rival('rivalco.example')]) as never);
    renderPanel();
    expect(await screen.findByText(/No competitors listed yet/)).toBeInTheDocument();

    type('Competitor website', 'localhost');
    fireEvent.click(button('Add competitor'));
    await waitFor(() => expect(document.querySelector('s-text-field')).toHaveAttribute('error', 'Enter a website address, for example rival.com.'));

    type('Competitor website', 'rivalco.example');
    fireEvent.click(button('Add competitor'));
    expect(await screen.findByText('Looked for in answers as “rivalco”')).toBeInTheDocument();
    expect(screen.getByText(/No answers have been recorded since/)).toBeInTheDocument();
  });

  it('asks before removing, and edits in place', async () => {
    vi.mocked(api.get).mockResolvedValue(page([rival('rivalco.example', { answers: 4, named: 3, youNamed: 1, namedWithoutYou: 2, byEngine: { claude: { answers: 4, named: 3 } } })]) as never);
    vi.mocked(api.patch).mockResolvedValue(page([rival('other.example')]) as never);
    vi.mocked(api.delete).mockResolvedValue(page([]) as never);
    renderPanel();
    expect(await screen.findByText('3 of 4')).toBeInTheDocument();
    expect(screen.getByText('3/4')).toBeInTheDocument();

    fireEvent.click(button('Edit'));
    type('New address for rivalco.example', 'other.example');
    fireEvent.click(button('Save'));
    expect(await screen.findByText('Looked for in answers as “other”')).toBeInTheDocument();
    expect(api.patch).toHaveBeenCalledWith('/ai-discovery/competitors', { current: 'rivalco.example', domain: 'other.example' });

    fireEvent.click(button('Remove'));
    expect(api.delete).not.toHaveBeenCalled();
    expect(screen.getByText('Remove other.example?')).toBeInTheDocument();
    fireEvent.click(button('Remove'));
    expect(await screen.findByText(/No competitors listed yet/)).toBeInTheDocument();
    expect(api.delete).toHaveBeenCalledWith('/ai-discovery/competitors?domain=other.example');
  });

  it('puts the two sites side by side, saying when a fact could not be checked', async () => {
    vi.mocked(api.get).mockResolvedValue(page([rival('rivalco.example')]) as never);
    vi.mocked(api.post).mockResolvedValue({
      checkedAt: '2026-12-01T10:00:00Z',
      store: facts('northline.example'),
      competitor: facts('rivalco.example', { problem: 'The site refused the check (HTTP 403).', title: null, schemaTypes: null, robots: null, llmsTxt: null, agentsMd: null, sitemap: null }),
    } as never);
    renderPanel();
    await screen.findByText('Looked for in answers as “rivalco”');

    fireEvent.click(button('Compare with rivalco.example'));
    expect(await screen.findByText('northline.example title')).toBeInTheDocument();
    expect(screen.getByText('rivalco.example: The site refused the check (HTTP 403).')).toBeInTheDocument();
    expect(screen.getAllByText('Could not check').length).toBeGreaterThanOrEqual(6);
    expect(screen.getByText('12 URLs')).toBeInTheDocument();
    expect(screen.getByText('Allowed')).toBeInTheDocument();
  });
});
