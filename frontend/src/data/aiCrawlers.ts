// AI crawlers a store can allow or block in robots.txt. Names are the user-agent tokens the vendors publish.
export type CrawlerPurpose = 'search' | 'user' | 'training';
export interface Crawler { id: string; company: string; shownIn: string; purpose: CrawlerPurpose; note: string }
export const PURPOSE: Record<CrawlerPurpose, [string, 'success' | 'info' | 'neutral']> = { search: ['AI search', 'success'], user: ['Opens pages for a user', 'info'], training: ['Model training', 'neutral'] };

export const AI_CRAWLERS: Crawler[] = [
  { id: 'OAI-SearchBot', company: 'OpenAI', shownIn: 'ChatGPT search', purpose: 'search', note: 'Decides whether your pages can appear as results and citations in ChatGPT.' },
  { id: 'ChatGPT-User', company: 'OpenAI', shownIn: 'ChatGPT', purpose: 'user', note: 'Fetches a page when someone asks ChatGPT to open or check it.' },
  { id: 'GPTBot', company: 'OpenAI', shownIn: 'OpenAI models', purpose: 'training', note: 'Collects pages to train OpenAI models. Blocking it does not remove you from ChatGPT search.' },
  { id: 'Claude-SearchBot', company: 'Anthropic', shownIn: 'Claude search', purpose: 'search', note: 'Indexes pages so Claude can find and cite them.' },
  { id: 'Claude-User', company: 'Anthropic', shownIn: 'Claude', purpose: 'user', note: 'Fetches a page when someone asks Claude to open it.' },
  { id: 'ClaudeBot', company: 'Anthropic', shownIn: 'Anthropic models', purpose: 'training', note: 'Collects pages to train Anthropic models.' },
  { id: 'Googlebot', company: 'Google', shownIn: 'Google Search and AI Overviews', purpose: 'search', note: 'Google Search. AI Overviews and AI Mode draw on the same index.' },
  { id: 'Google-Extended', company: 'Google', shownIn: 'Gemini', purpose: 'training', note: 'Controls use of your pages for Gemini training and grounding. It does not affect Google Search.' },
  { id: 'Google-CloudVertexBot', company: 'Google', shownIn: 'Vertex AI agents', purpose: 'user', note: 'Fetches pages for agents that businesses build on Google Cloud.' },
  { id: 'Bingbot', company: 'Microsoft', shownIn: 'Bing and Copilot', purpose: 'search', note: 'Bing Search. Copilot and ChatGPT search both draw on Bing’s index.' },
  { id: 'PerplexityBot', company: 'Perplexity', shownIn: 'Perplexity', purpose: 'search', note: 'Indexes pages so Perplexity can cite them in answers.' },
  { id: 'Perplexity-User', company: 'Perplexity', shownIn: 'Perplexity', purpose: 'user', note: 'Fetches a page when a Perplexity user asks about it.' },
  { id: 'Applebot', company: 'Apple', shownIn: 'Siri and Spotlight', purpose: 'search', note: 'Powers search results in Siri, Spotlight and Safari.' },
  { id: 'Applebot-Extended', company: 'Apple', shownIn: 'Apple Intelligence', purpose: 'training', note: 'Controls use of your pages to train Apple’s models.' },
  { id: 'Meta-ExternalFetcher', company: 'Meta', shownIn: 'Meta AI', purpose: 'user', note: 'Fetches a page when someone shares or asks about a link in Meta AI.' },
  { id: 'Meta-ExternalAgent', company: 'Meta', shownIn: 'Meta AI models', purpose: 'training', note: 'Collects pages to train Meta’s models.' },
  { id: 'Amazonbot', company: 'Amazon', shownIn: 'Alexa and Rufus', purpose: 'search', note: 'Used for answers in Alexa and Amazon’s shopping assistant.' },
  { id: 'DuckAssistBot', company: 'DuckDuckGo', shownIn: 'DuckAssist', purpose: 'search', note: 'Fetches pages for DuckDuckGo’s AI answers.' },
  { id: 'MistralAI-User', company: 'Mistral', shownIn: 'Le Chat', purpose: 'user', note: 'Fetches a page when a Le Chat user asks about it.' },
  { id: 'YouBot', company: 'You.com', shownIn: 'You.com', purpose: 'search', note: 'Indexes pages for You.com answers.' },
  { id: 'cohere-ai', company: 'Cohere', shownIn: 'Cohere models', purpose: 'training', note: 'Collects pages for Cohere’s models.' },
  { id: 'Bytespider', company: 'ByteDance', shownIn: 'ByteDance models', purpose: 'training', note: 'Collects pages to train ByteDance’s models.' },
  { id: 'CCBot', company: 'Common Crawl', shownIn: 'Open web dataset', purpose: 'training', note: 'Builds a public dataset that many AI companies train on.' },
];
const TRAINING = AI_CRAWLERS.filter((c) => c.purpose === 'training').map((c) => c.id);
/** Crawlers blocked right now: the saved list, or what the onboarding choice implies when nothing was saved yet. */
export function blockedCrawlers(saved: string[] | undefined, policy: string): string[] {
  if (saved) return saved;
  return policy === 'block-all' ? AI_CRAWLERS.map((c) => c.id) : policy === 'search-only' ? TRAINING : ['CCBot', 'Bytespider'];
}
/** The onboarding choice a blocked list amounts to, when it matches one exactly. */
export function policyFor(blocked: string[]): 'allow-all' | 'search-only' | 'block-all' | null {
  if (blocked.length === 0) return 'allow-all'; if (blocked.length === AI_CRAWLERS.length) return 'block-all';
  return blocked.length === TRAINING.length && TRAINING.every((id) => blocked.includes(id)) ? 'search-only' : null;
}
export const companyOf = (name: string) => AI_CRAWLERS.find((c) => name.startsWith(c.id))?.company ?? '';
