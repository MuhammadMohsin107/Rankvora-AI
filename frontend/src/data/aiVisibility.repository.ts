import { ApiError, api } from '../lib/api';

// ─── AI visibility ───────────────────────────────────────────────────
// Prompt tracking per assistant, brand sentiment, query fan-out and competitors. No mock and no
// fallback: an assistant that is not set up arrives as `configured: false`, a rate nobody has
// measured as null, and the pages render exactly that.

export type EngineId = 'chatgpt' | 'gemini' | 'claude' | 'perplexity';

export const ENGINE_LABELS: Record<EngineId, string> = {
  chatgpt: 'ChatGPT',
  gemini: 'Gemini',
  claude: 'Claude',
  perplexity: 'Perplexity',
};

export interface Engine {
  id: EngineId;
  label: string;
  vendor: string;
  configured: boolean;
  selected: boolean;
  model: string | null;
  webSearch: boolean;
  keyName: string;
}

export interface Rate {
  samples: number;
  mentions: number;
  rate: number | null;
  provisional: boolean;
}

export interface VisibilityCell extends Rate {
  engine: EngineId;
  latest: {
    mentioned: boolean;
    checkedAt: string;
    mentionContext: string | null;
    brandRank: number | null;
    brandsNamed: number | null;
    competitors: string[];
    model: string;
  } | null;
}

export interface VisibilityQuestion {
  queryId: number;
  query: string;
  brandTerm: string;
  active: boolean;
  cells: VisibilityCell[];
}

export interface CompetitorStanding {
  domain: string;
  /** The name looked for in answers; null when the domain's name is too short for that. */
  term: string | null;
  addedAt: string | null;
  answers: number;
  named: number;
  namedWithoutYou: number;
  aheadOfYou: number;
  youNamed: number;
  byEngine: Partial<Record<EngineId, { answers: number; named: number }>>;
}

export interface Visibility {
  days: number;
  granularity: 'day' | 'week';
  engines: Array<Engine & Rate & { lastCheckedAt: string | null }>;
  questions: VisibilityQuestion[];
  history: Array<{ date: string; engines: Partial<Record<EngineId, { samples: number; mentions: number }>> }>;
  overall: Rate;
  competitors: CompetitorStanding[];
  caps: { batchSize: number; callsPerAnalysis: number; callsPerRound: number; maxQuestions: number };
  minSamples: number;
  healthyRate: number;
  criticalRate: number;
}

export interface Pair {
  queryId: number;
  engine: EngineId;
}

export interface RunResult {
  checked: number;
  mentioned: number;
  skipped: number;
  failures: Array<{ queryId: number; query: string; engine: EngineId; detail: string }>;
}

export const fetchVisibility = (days = 90) => api.get<Visibility>(`/ai-discovery/visibility?days=${days}`);

export const saveEngines = (engines: EngineId[]) => api.put<{ engines: Engine[] }>('/ai-discovery/visibility/engines', { engines });

export const runPairs = (pairs: Pair[]) => api.post<RunResult>('/ai-discovery/visibility/run', { pairs });

/** Every active question of every chosen assistant, the ones checked longest ago first. */
export function planRound(view: Visibility): Pair[] {
  const asked = view.engines.filter((engine) => engine.selected && engine.configured).map((engine) => engine.id);
  return view.questions
    .filter((question) => question.active)
    .flatMap((question) => asked.map((engine) => ({
      pair: { queryId: question.queryId, engine },
      at: question.cells.find((cell) => cell.engine === engine)?.latest?.checkedAt ?? '',
    })))
    .sort((a, b) => a.at.localeCompare(b.at))
    .map((entry) => entry.pair);
}

export interface RoundResult extends RunResult {
  /** Why the round stopped before the end, or null when every pair was sent. */
  stopped: string | null;
}

/**
 * Sends a round a few calls at a time, so no single request runs long and the page can show progress.
 * A request that fails ends the round; what was already asked stays recorded and is counted.
 */
export async function runInBatches(pairs: Pair[], batchSize: number, onProgress: (sent: number) => void): Promise<RoundResult> {
  const total: RoundResult = { checked: 0, mentioned: 0, skipped: 0, failures: [], stopped: null };
  for (let start = 0; start < pairs.length; start += batchSize) {
    try {
      const result = await runPairs(pairs.slice(start, start + batchSize));
      total.checked += result.checked;
      total.mentioned += result.mentioned;
      total.skipped += result.skipped;
      total.failures.push(...result.failures);
    } catch (error) {
      total.stopped = describeError(error);
      break;
    }
    onProgress(Math.min(pairs.length, start + batchSize));
  }
  return total;
}

/** One sentence about a finished round. */
export function roundSummary(result: RoundResult): string {
  const parts = [`${result.checked} ${result.checked === 1 ? 'answer' : 'answers'} recorded; ${result.mentioned} named your store.`];
  if (result.failures.length > 0) parts.push(`${result.failures.length} could not be asked: ${[...new Set(result.failures.map((failure) => failure.detail))].join(' ')}`);
  if (result.skipped > 0) parts.push(`${result.skipped} left for the next run.`);
  if (result.stopped) parts.push(`Stopped early: ${result.stopped}`);
  return parts.join(' ');
}

export function describeError(error: unknown): string {
  return error instanceof ApiError ? error.message : 'Could not reach the Rankvora AI API.';
}

// ─── Brand sentiment ─────────────────────────────────────────────────

export type Tone = 'positive' | 'neutral' | 'mixed' | 'negative' | 'unknown';

export interface SourceLink {
  url: string;
  title: string | null;
  domain: string;
}

export interface SentimentResult {
  engine: EngineId;
  model: string;
  searched: boolean;
  answer: string;
  sources: SourceLink[];
  suggestionsHtml: string | null;
  analysis: {
    knows: 'yes' | 'partly' | 'no';
    tone: Tone;
    summary: string;
    praised: string[];
    concerns: string[];
    claims: Array<{ claim: string; why: string }>;
  } | null;
  analysisProblem: string | null;
}

export interface SentimentRun {
  id: string;
  at: string;
  brand: string;
  domain: string | null;
  results: SentimentResult[];
  failures: Array<{ engine: EngineId; detail: string }>;
}

export interface SentimentPage {
  brand: string;
  domain: string | null;
  classifierReady: boolean;
  engines: Engine[];
  runs: SentimentRun[];
}

export const fetchSentiment = () => api.get<SentimentPage>('/ai-discovery/sentiment');
export const runSentiment = () => api.post<SentimentPage>('/ai-discovery/sentiment', {});

// ─── Query fan-out ───────────────────────────────────────────────────

export type PageGroup = 'store' | 'competitor' | 'marketplace' | 'editorial' | 'community' | 'video' | 'reference' | 'other';

export const PAGE_GROUP_LABELS: Record<PageGroup, string> = {
  store: 'Your store',
  competitor: 'Competitors',
  marketplace: 'Marketplaces',
  editorial: 'Reviews and editorial',
  community: 'Forums and social',
  video: 'Video',
  reference: 'Reference',
  other: 'Other sites',
};

export interface FanoutAnalysis {
  id: string;
  at: string;
  question: string;
  engine: EngineId;
  model: string;
  searched: boolean;
  queries: string[];
  pages: Array<SourceLink & { group: PageGroup; cited: boolean }>;
  pagesOmitted: number;
  store: { named: boolean; cited: boolean; context: string | null };
  competitors: Array<{ domain: string; named: boolean; cited: boolean }>;
  answer: string;
  suggestionsHtml: string | null;
  actions: string[];
}

export interface FanoutPageData {
  engines: Engine[];
  analyses: FanoutAnalysis[];
}

export const fetchFanouts = () => api.get<FanoutPageData>('/ai-discovery/fanout');
export const runFanout = (question: string, engine: EngineId) => api.post<FanoutAnalysis>('/ai-discovery/fanout', { question, engine });

// ─── Competitors ─────────────────────────────────────────────────────

export interface CompetitorPage {
  days: number;
  storeDomain: string | null;
  max: number;
  recordedAnswers: number;
  competitors: CompetitorStanding[];
}

export interface SiteFacts {
  domain: string;
  origin: string;
  problem: string | null;
  title: string | null;
  metaDescription: string | null;
  schemaTypes: string[] | null;
  robots: { found: boolean; crawlers: Array<{ name: string; vendor: string; allowed: boolean }> } | null;
  llmsTxt: boolean | null;
  agentsMd: boolean | null;
  sitemap: { found: boolean; url: string; urls: number | null; isIndex: boolean } | null;
}

export interface Comparison {
  checkedAt: string;
  store: SiteFacts;
  competitor: SiteFacts;
}

export const fetchCompetitors = () => api.get<CompetitorPage>('/ai-discovery/competitors');
export const addCompetitor = (domain: string) => api.post<CompetitorPage>('/ai-discovery/competitors', { domain });
export const updateCompetitor = (current: string, domain: string) => api.patch<CompetitorPage>('/ai-discovery/competitors', { current, domain });
export const removeCompetitor = (domain: string) => api.delete<CompetitorPage>(`/ai-discovery/competitors?domain=${encodeURIComponent(domain)}`);
export const compareCompetitor = (domain: string) => api.post<Comparison>('/ai-discovery/competitors/compare', { domain });
