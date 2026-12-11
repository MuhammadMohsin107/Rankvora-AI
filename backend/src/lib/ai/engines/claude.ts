import { env } from '../../../config/env.js';
import { link, postJson, records, uniqueLinks } from './http.js';
import type { AskOptions, Engine, EngineLink, EngineResult } from './types.js';

/**
 * Claude, asked through Anthropic's Messages API with its web search server tool.
 *
 * · The searches run on Anthropic's side, inside the one request. `server_tool_use` blocks carry the
 *   queries and `web_search_tool_result` blocks the pages; citations sit on the text blocks.
 * · `allowed_callers: ['direct']` keeps the plain search behaviour, so every search is reported as one.
 * · A long run of searches can stop with `pause_turn`; the turn is sent back unchanged to continue it.
 * · No temperature, top_p or top_k: the API version used here refuses them.
 */
const URL_ = 'https://api.anthropic.com/v1/messages';
const API_VERSION = '2026-10-21';
const MAX_TOKENS = 4_000;
const MAX_CONTINUATIONS = 2;

/**
 * Models whose safety classifiers can decline a request, and which accept a server-side fallback that
 * re-runs it on another model inside the same call. Other models refuse the parameter.
 */
const FALLBACK_MODELS = /^claude-(sonnet-5-5|opus-5|fable-5-[12])/;
const FALLBACK_BETA = 'server-side-fallback-2026-07-01';

/** Older small models do not take an effort setting. */
const NO_EFFORT = /^claude-(haiku-4|sonnet-4-5|3)/;

async function ask(question: string, options: AskOptions): Promise<EngineResult> {
  const apiKey = env.anthropicApiKey!;
  const model = env.anthropicModel;
  const fallback = FALLBACK_MODELS.test(model);
  const headers: Record<string, string> = {
    'x-api-key': apiKey,
    'anthropic-version': API_VERSION,
    ...(fallback ? { 'anthropic-beta': FALLBACK_BETA } : {}),
  };

  const messages: Array<{ role: 'user' | 'assistant'; content: unknown }> = [{ role: 'user', content: question }];
  const texts: string[] = [];
  const queries: string[] = [];
  const sources: Array<EngineLink | null> = [];
  const cited: Array<EngineLink | null> = [];
  let answeredBy = model;
  let searched = false;

  for (let turn = 0; turn <= MAX_CONTINUATIONS; turn += 1) {
    const response = await postJson(
      URL_,
      headers,
      {
        model,
        max_tokens: MAX_TOKENS,
        messages,
        ...(NO_EFFORT.test(model) ? {} : { output_config: { effort: 'low' } }),
        ...(fallback ? { fallbacks: 'default' } : {}),
        ...(options.search
          ? { tools: [{ type: 'web_search_20260318', name: 'web_search', max_uses: options.maxSearches, allowed_callers: ['direct'] }] }
          : {}),
      },
      apiKey,
    );
    if (!response.ok) return response;

    const data = response.data as Record<string, unknown>;
    if (data.stop_reason === 'refusal') return { ok: false, reason: 'invalid_response', detail: 'The model declined to answer this question.' };
    if (typeof data.model === 'string' && data.model) answeredBy = data.model;

    // The blocks of one text run are pieces of the same sentence (a citation splits it), so they are
    // joined with nothing between them; a search in between ends the run.
    let run = '';
    const endRun = () => {
      if (run.trim()) texts.push(run.trim());
      run = '';
    };
    for (const block of records(data.content)) {
      if (block.type === 'text' && typeof block.text === 'string') {
        run += block.text;
        for (const note of records(block.citations)) cited.push(link(note.url, note.title));
        continue;
      }
      endRun();
      if (block.type === 'server_tool_use' && block.name === 'web_search') {
        const query = (block.input as { query?: unknown } | null)?.query;
        if (typeof query === 'string' && query.trim()) queries.push(query.trim());
      } else if (block.type === 'web_search_tool_result' && Array.isArray(block.content)) {
        // An array of results means the search ran; an error comes back as a single object instead.
        searched = true;
        for (const result of records(block.content)) sources.push(link(result.url, result.title));
      }
    }
    endRun();

    if (data.stop_reason === 'pause_turn') {
      messages.push({ role: 'assistant', content: data.content });
      continue;
    }
    if (data.stop_reason !== 'end_turn' && data.stop_reason !== 'stop_sequence') {
      return { ok: false, reason: 'invalid_response', detail: `The answer was cut off (${String(data.stop_reason)}).` };
    }

    const text = texts.join('\n\n').trim();
    if (!text) return { ok: false, reason: 'invalid_response', detail: 'The response held no answer.' };
    return {
      ok: true,
      answer: {
        text,
        model: answeredBy,
        searched,
        queries: [...new Set(queries)],
        sources: uniqueLinks(sources),
        cited: uniqueLinks(cited),
        suggestionsHtml: null,
      },
    };
  }

  return { ok: false, reason: 'invalid_response', detail: 'The search did not finish.' };
}

export const claudeEngine: Engine = {
  id: 'claude',
  label: 'Claude',
  vendor: 'Anthropic',
  keyName: 'ANTHROPIC_API_KEY',
  apiKey: () => env.anthropicApiKey,
  model: () => env.anthropicModel,
  webSearch: () => true,
  ask,
};
