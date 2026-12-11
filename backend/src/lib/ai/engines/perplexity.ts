import { env } from '../../../config/env.js';
import { link, postJson, records, uniqueLinks } from './http.js';
import type { AskOptions, Engine, EngineLink, EngineResult } from './types.js';

/**
 * Perplexity, asked through its Agent API with the web search tool.
 *
 * The response lists the searches and their results as `search_results` output items, and the answer
 * as a message. `max_steps` is how many rounds of searching one answer may take.
 */
const URL_ = 'https://api.perplexity.ai/v1/agent';
const MAX_OUTPUT_TOKENS = 4_000;

async function ask(question: string, options: AskOptions): Promise<EngineResult> {
  const apiKey = env.perplexityApiKey!;
  const model = env.perplexityModel;
  const response = await postJson(
    URL_,
    { authorization: `Bearer ${apiKey}` },
    {
      model,
      input: question,
      max_output_tokens: MAX_OUTPUT_TOKENS,
      store: false,
      ...(options.search ? { tools: [{ type: 'web_search' }], max_steps: options.maxSearches } : {}),
    },
    apiKey,
  );
  if (!response.ok) return response;

  const data = response.data as Record<string, unknown>;
  if (data.status !== 'completed') {
    const why = (data.error as { message?: string } | null)?.message ?? 'no reason given';
    return { ok: false, reason: 'invalid_response', detail: `The response was ${String(data.status ?? 'not completed')} (${why}).` };
  }

  const texts: string[] = [];
  const queries: string[] = [];
  const sources: Array<EngineLink | null> = [];
  const cited: Array<EngineLink | null> = [];
  let searched = false;

  for (const item of records(data.output)) {
    if (item.type === 'search_results') {
      searched = true;
      if (Array.isArray(item.queries)) queries.push(...item.queries.filter((q): q is string => typeof q === 'string'));
      for (const result of records(item.results)) sources.push(link(result.url, result.title));
    } else if (item.type === 'message') {
      for (const part of records(item.content)) {
        if (part.type !== 'output_text' || typeof part.text !== 'string') continue;
        texts.push(part.text);
        for (const note of records(part.annotations)) cited.push(link(note.url, note.title));
      }
    }
  }

  const text = texts.join('\n\n').trim();
  if (!text) return { ok: false, reason: 'invalid_response', detail: 'The response held no answer.' };

  // Rows are told apart by their model name, and Perplexity can route to other vendors' models, so the
  // name always says it came through Perplexity.
  const answeredBy = typeof data.model === 'string' && data.model ? data.model : model;

  return {
    ok: true,
    answer: {
      text,
      model: /perplexity|sonar/i.test(answeredBy) ? answeredBy : `perplexity/${answeredBy}`,
      searched,
      queries: [...new Set(queries.map((q) => q.trim()).filter(Boolean))],
      sources: uniqueLinks(sources),
      cited: uniqueLinks(cited),
      suggestionsHtml: null,
    },
  };
}

export const perplexityEngine: Engine = {
  id: 'perplexity',
  label: 'Perplexity',
  vendor: 'Perplexity',
  keyName: 'PERPLEXITY_API_KEY',
  apiKey: () => env.perplexityApiKey,
  model: () => env.perplexityModel,
  webSearch: () => true,
  ask,
};
