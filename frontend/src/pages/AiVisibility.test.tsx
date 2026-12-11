import { act, configure, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '../components/Toast';
import type { Engine, FanoutAnalysis, SentimentPage, Visibility } from '../data/aiVisibility.repository';
import { ApiError, api } from '../lib/api';
import AiVisibility from './AiVisibility';

// The suite's files run side by side, and a first render under that load can pass the default second.
configure({ asyncUtilTimeout: 5_000 });

// Only the network is stood in for; the page, its repository and its controls are the real code.
vi.mock('../lib/api', async (importActual) => ({
  ...(await importActual<typeof import('../lib/api')>()),
  api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), delete: vi.fn(), download: vi.fn(), upload: vi.fn() },
}));

const engine = (id: Engine['id'], over: Partial<Engine> = {}): Engine => ({
  id, label: { chatgpt: 'ChatGPT', gemini: 'Gemini', claude: 'Claude', perplexity: 'Perplexity' }[id], vendor: 'v',
  configured: true, selected: true, model: `${id}-model`, webSearch: true, keyName: `${id.toUpperCase()}_KEY`, ...over,
});

const ENGINES: Engine[] = [
  engine('chatgpt'),
  engine('gemini', { configured: false, selected: false, model: null, webSearch: false, keyName: 'AI_API_KEY' }),
  engine('claude'),
  engine('perplexity', { configured: false, selected: false, model: null, keyName: 'PERPLEXITY_API_KEY' }),
];

const visibility = (): Visibility => ({
  days: 90,
  granularity: 'day',
  engines: ENGINES.map((entry) => ({ ...entry, samples: entry.id === 'chatgpt' ? 6 : 0, mentions: entry.id === 'chatgpt' ? 3 : 0, rate: entry.id === 'chatgpt' ? 0.5 : null, provisional: entry.id !== 'chatgpt', lastCheckedAt: null })),
  questions: [{
    queryId: 7, query: 'best dog coat', brandTerm: 'Northline', active: true,
    cells: [
      { engine: 'chatgpt', samples: 6, mentions: 3, rate: 0.5, provisional: false, latest: { mentioned: true, checkedAt: '2026-12-01T10:00:00Z', mentionContext: 'Northline makes one.', brandRank: 1, brandsNamed: 2, competitors: ['rivalco'], model: 'gpt-6-luna' } },
      { engine: 'claude', samples: 0, mentions: 0, rate: null, provisional: true, latest: null },
    ],
  }],
  history: [{ date: '2026-12-01', engines: { chatgpt: { samples: 6, mentions: 3 } } }],
  overall: { samples: 6, mentions: 3, rate: 0.5, provisional: false },
  competitors: [],
  caps: { batchSize: 1, callsPerAnalysis: 30, callsPerRound: 2, maxQuestions: 25 },
  minSamples: 5, healthyRate: 0.5, criticalRate: 0.2,
});

const renderPage = (path = '/ai-visibility') =>
  render(
    <ToastProvider>
      <MemoryRouter initialEntries={[path]}>
        <AiVisibility />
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

describe('prompt tracking', () => {
  beforeEach(() => {
    vi.mocked(api.get).mockResolvedValue(visibility() as never);
  });

  it('shows rates, the matrix and which assistants are not set up', async () => {
    renderPage();
    expect(await screen.findByText('ChatGPT mention rate')).toBeInTheDocument();
    expect(screen.getAllByText('50%').length).toBeGreaterThan(0);
    expect(screen.getByText('Not asked yet')).toBeInTheDocument();
    expect(document.querySelector('s-switch[label="Perplexity"]')).toHaveAttribute('details', 'Not set up on this server yet.');
    expect(screen.queryByText('Gemini mention rate')).not.toBeInTheDocument();

    const row = screen.getByRole('row', { name: /best dog coat/ });
    expect(within(row).getByText('3 of 6')).toBeInTheDocument();
    expect(within(row).getByText('Not asked')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'best dog coat' }));
    expect(screen.getByText('Northline makes one.')).toBeInTheDocument();
    expect(screen.getByText('Competitors named: rivalco.')).toBeInTheDocument();
  });

  it('runs a round in batches, never-asked first, and reports what did not happen', async () => {
    vi.mocked(api.post)
      .mockResolvedValueOnce({ checked: 0, mentioned: 0, skipped: 0, failures: [{ queryId: 7, query: 'best dog coat', engine: 'claude', detail: 'Claude: Its API key was refused.' }] } as never)
      .mockRejectedValueOnce(new ApiError('That is a lot of checks in a short time.', 429));
    renderPage();
    await screen.findByText('ChatGPT mention rate');

    fireEvent.click(button('Check now'));
    expect(await screen.findByText(/0 answers recorded.*Claude: Its API key was refused\..*Stopped early: That is a lot of checks/)).toBeInTheDocument();
    expect(vi.mocked(api.post).mock.calls.map((call) => call[1])).toEqual([
      { pairs: [{ queryId: 7, engine: 'claude' }] },
      { pairs: [{ queryId: 7, engine: 'chatgpt' }] },
    ]);
  });

  it('says when the data cannot be loaded and offers a retry', async () => {
    vi.mocked(api.get).mockRejectedValueOnce(new ApiError('Nope.', 500));
    renderPage();
    expect(await screen.findByText('Nope.')).toBeInTheDocument();
    fireEvent.click(button('Try again'));
    expect(await screen.findByText('ChatGPT mention rate')).toBeInTheDocument();
  });
});

describe('brand sentiment', () => {
  const page = (over: Partial<SentimentPage> = {}): SentimentPage => ({ brand: 'Northline', domain: 'northline.example', classifierReady: true, engines: ENGINES, runs: [], ...over });

  it('starts empty, then shows each answer with its reading', async () => {
    vi.mocked(api.get).mockResolvedValue(page() as never);
    vi.mocked(api.post).mockResolvedValue(page({
      runs: [{
        id: 'r1', at: '2026-12-01T10:00:00Z', brand: 'Northline', domain: null, failures: [{ engine: 'claude', detail: 'Claude: It did not answer in time.' }],
        results: [{ engine: 'chatgpt', model: 'gpt-6-luna', searched: true, answer: 'Warm coats.', suggestionsHtml: null, analysisProblem: null,
          sources: [{ url: 'javascript:alert(1)', title: 'Odd', domain: 'x' }],
          analysis: { knows: 'yes', tone: 'mixed', summary: 'Known for coats.', praised: ['Warm'], concerns: [], claims: [{ claim: 'Since 1990', why: 'a date' }] } }],
      }],
    }) as never);
    renderPage('/ai-visibility?view=sentiment');
    expect(await screen.findByText(/Nothing saved yet/)).toBeInTheDocument();

    fireEvent.click(button('Ask now'));
    expect(await screen.findByText('Known for coats.', { exact: false })).toBeInTheDocument();
    expect(screen.getByText('Mixed')).toBeInTheDocument();
    expect(screen.getByText('Since 1990 (a date)')).toBeInTheDocument();
    expect(screen.getByText('No concerns raised.')).toBeInTheDocument();
    // An address that is not a web page is never made into a link.
    expect(screen.queryByRole('link', { name: 'Odd' })).not.toBeInTheDocument();
  });

  it('cannot be run without the model that reads the answers', async () => {
    vi.mocked(api.get).mockResolvedValue(page({ classifierReady: false }) as never);
    renderPage('/ai-visibility?view=sentiment');
    expect(await screen.findByText(/model that reads the answers is not set up/)).toBeInTheDocument();
    expect(button('Ask now')).toHaveAttribute('disabled');
  });
});

describe('query fan-out', () => {
  const analysis: FanoutAnalysis = {
    id: 'a1', at: '2026-12-01T10:00:00Z', question: 'best dog coat', engine: 'chatgpt', model: 'gpt-6-luna', searched: true,
    queries: ['dog coat uk'], pagesOmitted: 0, answer: 'Rivalco.', suggestionsHtml: null, actions: ['Publish a page.'],
    pages: [{ url: 'https://rivalco.example/coats', title: 'Rival coats', domain: 'rivalco.example', group: 'competitor', cited: true }],
    store: { named: false, cited: false, context: null }, competitors: [{ domain: 'rivalco.example', named: true, cited: true }],
  };

  it('shows the searches, pages by kind and actions, and keeps nothing when it fails', async () => {
    vi.mocked(api.get).mockResolvedValue({ engines: ENGINES, analyses: [] } as never);
    vi.mocked(api.post).mockRejectedValueOnce(new ApiError('ChatGPT: It did not answer in time. Nothing was saved.', 502)).mockResolvedValueOnce(analysis as never);
    renderPage('/ai-visibility?view=fanout');
    expect(await screen.findByText('No saved analyses yet.')).toBeInTheDocument();

    type('Shopper question', 'best dog coat');
    fireEvent.click(button('Analyse'));
    await waitFor(() => expect(document.querySelector('s-banner[heading="The analysis did not run"]')).not.toBeNull());
    expect(screen.getByText('No saved analyses yet.')).toBeInTheDocument();

    fireEvent.click(button('Analyse'));
    expect(await screen.findByText('dog coat uk')).toBeInTheDocument();
    expect(screen.getByText('Competitors (1)')).toBeInTheDocument();
    expect(screen.getByText('Publish a page.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Rival coats' })).toHaveAttribute('href', 'https://rivalco.example/coats');
    expect(vi.mocked(api.post)).toHaveBeenLastCalledWith('/ai-discovery/fanout', { question: 'best dog coat', engine: 'chatgpt' });
  });
});
