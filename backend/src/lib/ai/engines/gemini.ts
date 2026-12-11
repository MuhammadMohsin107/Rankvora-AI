import { env } from '../../../config/env.js';
import { domainOf, link, postJson, records, uniqueLinks } from './http.js';
import type { AskOptions, Engine, EngineLink, EngineResult } from './types.js';

/**
 * Gemini, asked through generateContent.
 *
 * WITHOUT WEB SEARCH unless GEMINI_SEARCH_GROUNDING is set — see config/env.ts for why. With it,
 * Google reports the searches (`webSearchQueries`), the pages (`groundingChunks`) and a Search
 * Suggestions block that has to be shown beside the answer. Chunk addresses are Google redirects, so
 * the site is read from the chunk's title (a domain) and the link is never followed.
 */
const BASE = 'https://generativelanguage.googleapis.com/v1beta/models/';
const MAX_OUTPUT_TOKENS = 4_000;

const REDIRECT_HOST = 'vertexaisearch.cloud.google.com';
const LOOKS_LIKE_DOMAIN = /^[a-z0-9-]+(\.[a-z0-9-]+)+$/i;

function chunkLink(web: unknown): EngineLink | null {
  const record = (web ?? {}) as { uri?: unknown; title?: unknown };
  const entry = link(record.uri, record.title);
  if (!entry || domainOf(entry.url) !== REDIRECT_HOST) return entry;
  const named = entry.title && LOOKS_LIKE_DOMAIN.test(entry.title) ? entry.title.toLowerCase().replace(/^www\./, '') : null;
  return named ? { ...entry, domain: named } : entry;
}

async function ask(question: string, options: AskOptions): Promise<EngineResult> {
  const apiKey = env.geminiApiKey!;
  const model = env.geminiModel;
  const grounded = options.search && env.geminiSearchGrounding;
  const response = await postJson(
    `${BASE}${encodeURIComponent(model)}:generateContent`,
    { 'x-goog-api-key': apiKey },
    {
      contents: [{ role: 'user', parts: [{ text: question }] }],
      generationConfig: { maxOutputTokens: MAX_OUTPUT_TOKENS },
      ...(grounded ? { tools: [{ google_search: {} }] } : {}),
    },
    apiKey,
  );
  if (!response.ok) return response;

  const data = response.data as Record<string, unknown>;
  const blocked = (data.promptFeedback as { blockReason?: string } | null)?.blockReason;
  if (blocked) return { ok: false, reason: 'invalid_response', detail: `The question was blocked (${blocked}).` };

  const candidate = records(data.candidates)[0];
  if (!candidate) return { ok: false, reason: 'invalid_response', detail: 'The response held no answer.' };
  if (candidate.finishReason && candidate.finishReason !== 'STOP') {
    return { ok: false, reason: 'invalid_response', detail: `The answer was not completed (${String(candidate.finishReason)}).` };
  }
  const text = records((candidate.content as { parts?: unknown } | null)?.parts)
    .filter((part) => part.thought !== true && typeof part.text === 'string')
    .map((part) => part.text as string)
    .join('')
    .trim();
  if (!text) return { ok: false, reason: 'invalid_response', detail: 'The response held no answer.' };

  const grounding = (candidate.groundingMetadata ?? {}) as Record<string, unknown>;
  const chunks = records(grounding.groundingChunks).map((chunk) => chunkLink(chunk.web));
  const citedIndexes = new Set<number>();
  for (const support of records(grounding.groundingSupports)) {
    if (Array.isArray(support.groundingChunkIndices)) {
      for (const index of support.groundingChunkIndices) if (typeof index === 'number') citedIndexes.add(index);
    }
  }
  const queries = Array.isArray(grounding.webSearchQueries)
    ? grounding.webSearchQueries.filter((q): q is string => typeof q === 'string' && q.trim().length > 0)
    : [];
  const rendered = (grounding.searchEntryPoint as { renderedContent?: unknown } | null)?.renderedContent;

  return {
    ok: true,
    answer: {
      text,
      model: typeof data.modelVersion === 'string' && data.modelVersion ? data.modelVersion : model,
      searched: grounded && (queries.length > 0 || chunks.length > 0),
      queries: [...new Set(queries)],
      sources: uniqueLinks(chunks),
      cited: uniqueLinks(chunks.filter((_, index) => citedIndexes.has(index))),
      suggestionsHtml: typeof rendered === 'string' ? rendered : null,
    },
  };
}

export const geminiEngine: Engine = {
  id: 'gemini',
  label: 'Gemini',
  vendor: 'Google',
  keyName: 'AI_API_KEY',
  apiKey: () => env.geminiApiKey,
  model: () => env.geminiModel,
  webSearch: () => env.geminiSearchGrounding,
  ask,
};
