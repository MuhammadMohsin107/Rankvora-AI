import { env } from '../../../config/env.js';
import { chatgptEngine } from './openai-search.js';
import { claudeEngine } from './claude.js';
import { geminiEngine } from './gemini.js';
import { perplexityEngine } from './perplexity.js';
import { ENGINE_IDS, type Engine, type EngineId } from './types.js';
import type { AiFailureReason } from '../provider.js';

export * from './types.js';
export { domainOf } from './http.js';

export const ENGINES: Record<EngineId, Engine> = {
  chatgpt: chatgptEngine,
  gemini: geminiEngine,
  claude: claudeEngine,
  perplexity: perplexityEngine,
};

/** A key, and the AI switch on. An engine that is not configured is never called. */
export function engineConfigured(id: EngineId): boolean {
  return env.aiRecommendationsEnabled && Boolean(ENGINES[id].apiKey());
}

export const configuredEngines = (): EngineId[] => ENGINE_IDS.filter(engineConfigured);

/** Whether any question can be put to any assistant on this installation. */
export const anyEngineConfigured = (): boolean => configuredEngines().length > 0;

/**
 * Which engine produced a recorded answer, read from the model name stored with it (prompt_checks has
 * no engine column). Rows from before there were several engines carry an OpenAI or Gemini model name,
 * so they fall in the right place too.
 */
export function engineOfModel(model: string): EngineId {
  const name = model.toLowerCase();
  if (name.includes('perplexity') || name.includes('sonar')) return 'perplexity';
  if (name.includes('claude')) return 'claude';
  if (name.includes('gemini') || name.includes('gemma')) return 'gemini';
  return 'chatgpt';
}

const FAILURE_SENTENCES: Record<AiFailureReason, string> = {
  disabled: 'AI features are switched off on this installation.',
  timeout: 'It did not answer in time.',
  auth: 'Its API key was refused.',
  rate_limit: 'Its rate limit was reached. Try again in a few minutes.',
  quota: 'Its account is out of credit or quota.',
  server: 'Its service had an error.',
  invalid_response: 'It did not give a complete answer.',
  network: 'It could not be reached.',
};

/** What to tell a merchant. The vendor's own message goes to the log, not to the page. */
export function engineFailureSentence(id: EngineId, reason: AiFailureReason): string {
  return `${ENGINES[id].label}: ${FAILURE_SENTENCES[reason]}`;
}

/** Asks one engine, logging why it failed when it does. */
export async function askEngine(id: EngineId, question: string, options: { search: boolean; maxSearches: number }) {
  if (!engineConfigured(id)) {
    return { ok: false as const, reason: 'disabled' as AiFailureReason, detail: `${ENGINES[id].label} is not set up.` };
  }
  const result = await ENGINES[id].ask(question, options);
  if (!result.ok) console.warn(`[scorelo-ai] ${id} failed (${result.reason}): ${result.detail}`);
  return result;
}
