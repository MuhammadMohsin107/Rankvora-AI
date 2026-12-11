import type { AiFailureReason } from '../provider.js';

/**
 * ─── An assistant a shopper might ask ────────────────────────────────
 * The four engines prompt tracking, brand sentiment and query fan-out put questions to. This is a
 * different seam from lib/ai/provider.ts: that one picks ONE vendor to write text for the app, while
 * these are all asked, side by side, because what each of them says is the thing being measured.
 *
 * Every field of an answer is what the vendor returned. An engine that did not report a search has no
 * searches listed — none is ever inferred from the answer.
 */

export const ENGINE_IDS = ['chatgpt', 'gemini', 'claude', 'perplexity'] as const;
export type EngineId = (typeof ENGINE_IDS)[number];

export const ENGINE_LABELS: Record<EngineId, string> = {
  chatgpt: 'ChatGPT',
  gemini: 'Gemini',
  claude: 'Claude',
  perplexity: 'Perplexity',
};

export interface EngineLink {
  url: string;
  title: string | null;
  /** Host without "www.". For a link the vendor wraps in its own redirect, the domain it names. */
  domain: string;
}

export interface EngineAnswer {
  text: string;
  /** The model as the vendor named it in its answer. */
  model: string;
  /** True when a web search really ran for this answer. */
  searched: boolean;
  /** The searches the vendor says it performed. */
  queries: string[];
  /** Pages the searches returned. */
  sources: EngineLink[];
  /** Pages the answer itself cites. */
  cited: EngineLink[];
  /** Gemini only: the Search Suggestions block Google requires beside a grounded answer. */
  suggestionsHtml: string | null;
}

export type EngineResult =
  | { ok: true; answer: EngineAnswer }
  | { ok: false; reason: AiFailureReason; detail: string };

export interface AskOptions {
  /** Ask with web search, where the engine offers it. */
  search: boolean;
  /** The most searches one answer may run, where the vendor lets that be limited. */
  maxSearches: number;
}

export interface Engine {
  id: EngineId;
  label: string;
  vendor: string;
  /** The environment variable that turns the engine on, named to the operator when it is missing. */
  keyName: string;
  apiKey(): string | undefined;
  model(): string;
  /** Whether answers come from a web search on this installation. */
  webSearch(): boolean;
  /** Asks one question, with no system prompt: nothing steers the answer toward any store. */
  ask(question: string, options: AskOptions): Promise<EngineResult>;
}
