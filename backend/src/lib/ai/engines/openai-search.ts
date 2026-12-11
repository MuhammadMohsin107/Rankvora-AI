import { env } from '../../../config/env.js';
import { link, postJson, records, uniqueLinks } from './http.js';
import type { AskOptions, Engine, EngineLink, EngineResult } from './types.js';

/**
 * ChatGPT, asked through OpenAI's Responses API with its web search tool.
 *
 * `include: web_search_call.action.sources` is what makes the pages each search returned part of the
 * response; without it only the cited ones are reported.
 */
const URL_ = 'https://api.openai.com/v1/responses';

/** Generous because reasoning and searching are billed from the same allowance as the answer. */
const MAX_OUTPUT_TOKENS = 4_000;

/** `reasoning` is refused by models that do not reason. */
const REASONING_MODEL = /^(gpt-5|gpt-6|o\d)/;

/** OpenAI appends its own tracking parameter, which would list one page twice. */
function untracked(url: unknown): unknown {
  if (typeof url !== 'string' || !url.includes('utm_source=openai')) return url;
  try {
    const parsed = new URL(url);
    parsed.searchParams.delete('utm_source');
    return parsed.toString();
  } catch {
    return url;
  }
}

async function ask(question: string, options: AskOptions): Promise<EngineResult> {
  const apiKey = env.openaiApiKey!;
  const model = env.openaiSearchModel;
  const response = await postJson(
    URL_,
    { authorization: `Bearer ${apiKey}` },
    {
      model,
      input: question,
      max_output_tokens: MAX_OUTPUT_TOKENS,
      store: false,
      ...(REASONING_MODEL.test(model) ? { reasoning: { effort: 'low' } } : {}),
      ...(options.search
        ? { tools: [{ type: 'web_search' }], include: ['web_search_call.action.sources'], max_tool_calls: options.maxSearches }
        : {}),
    },
    apiKey,
  );
  if (!response.ok) return response;

  const data = response.data as Record<string, unknown>;
  if (data.status !== 'completed') {
    const why = (data.incomplete_details as { reason?: string } | null)?.reason
      ?? (data.error as { message?: string } | null)?.message
      ?? 'no reason given';
    return { ok: false, reason: 'invalid_response', detail: `The response was ${String(data.status ?? 'not completed')} (${why}).` };
  }

  const texts: string[] = [];
  const queries: string[] = [];
  const sources: Array<EngineLink | null> = [];
  const cited: Array<EngineLink | null> = [];
  let searched = false;

  for (const item of records(data.output)) {
    if (item.type === 'web_search_call') {
      const action = (item.action ?? {}) as Record<string, unknown>;
      if (action.type !== 'search') continue;
      searched = true;
      if (Array.isArray(action.queries)) queries.push(...action.queries.filter((q): q is string => typeof q === 'string'));
      else if (typeof action.query === 'string') queries.push(action.query);
      for (const source of records(action.sources)) sources.push(link(untracked(source.url), source.title));
    } else if (item.type === 'message') {
      for (const part of records(item.content)) {
        if (part.type === 'refusal') return { ok: false, reason: 'invalid_response', detail: 'The model declined to answer this question.' };
        if (part.type !== 'output_text' || typeof part.text !== 'string') continue;
        texts.push(part.text);
        for (const note of records(part.annotations)) {
          if (note.type === 'url_citation') cited.push(link(untracked(note.url), note.title));
        }
      }
    }
  }

  const text = texts.join('\n\n').trim();
  if (!text) return { ok: false, reason: 'invalid_response', detail: 'The response held no answer.' };

  return {
    ok: true,
    answer: {
      text,
      model: typeof data.model === 'string' && data.model ? data.model : model,
      searched,
      queries: [...new Set(queries.map((q) => q.trim()).filter(Boolean))],
      sources: uniqueLinks(sources),
      cited: uniqueLinks(cited),
      suggestionsHtml: null,
    },
  };
}

export const chatgptEngine: Engine = {
  id: 'chatgpt',
  label: 'ChatGPT',
  vendor: 'OpenAI',
  keyName: 'OPENAI_API_KEY',
  apiKey: () => env.openaiApiKey,
  model: () => env.openaiSearchModel,
  webSearch: () => true,
  ask,
};
