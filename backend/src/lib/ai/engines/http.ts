import { env } from '../../../config/env.js';
import type { AiFailureReason } from '../provider.js';
import type { EngineLink } from './types.js';

/**
 * One POST to an engine's API, over fetch, with a time limit and the failure classified.
 *
 * NO RETRY. A web-search answer is the most expensive call this app makes, so a failed one is reported
 * and left for the next run rather than silently paid for twice. It also keeps the number of outbound
 * requests a sweep makes predictable, which Cloudflare limits per invocation.
 */

export type PostResult =
  | { ok: true; data: unknown }
  | { ok: false; reason: AiFailureReason; detail: string };

/** The vendor's own error message, shortened, with the key cut out in case it was echoed back. */
function vendorMessage(body: unknown, apiKey: string): string {
  const record = body as { error?: { message?: unknown; code?: unknown } | string; message?: unknown } | null;
  const error = record && typeof record === 'object' ? record.error : null;
  const raw = typeof error === 'string' ? error : (error?.message ?? record?.message ?? '');
  const text = typeof raw === 'string' ? raw : '';
  return text.split(apiKey).join('[key]').slice(0, 300);
}

function classify(status: number, message: string): AiFailureReason {
  if (status === 401 || status === 403) return 'auth';
  if (status === 402 || /quota|billing|credit balance|insufficient/i.test(message)) return 'quota';
  if (status === 429) return 'rate_limit';
  if (status >= 500) return 'server';
  return 'invalid_response';
}

export async function postJson(url: string, headers: Record<string, string>, body: unknown, apiKey: string): Promise<PostResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), env.aiSearchTimeoutMs);
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    const data = (await response.json().catch(() => null)) as unknown;
    if (!response.ok) {
      const message = vendorMessage(data, apiKey);
      return { ok: false, reason: classify(response.status, message), detail: `HTTP ${response.status}${message ? `: ${message}` : ''}` };
    }
    if (data === null || typeof data !== 'object') {
      return { ok: false, reason: 'invalid_response', detail: 'The response was not JSON.' };
    }
    return { ok: true, data };
  } catch (error) {
    if (controller.signal.aborted) return { ok: false, reason: 'timeout', detail: `No answer within ${env.aiSearchTimeoutMs}ms.` };
    return { ok: false, reason: 'network', detail: error instanceof Error ? error.message.split(apiKey).join('[key]').slice(0, 300) : 'network error' };
  } finally {
    clearTimeout(timer);
  }
}

/** Host of an http(s) address without "www.", or null for anything else. */
export function domainOf(url: string): string | null {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return parsed.hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return null;
  }
}

/** A link as an engine returned it, or null when it is not a web address worth showing. */
export function link(url: unknown, title?: unknown): EngineLink | null {
  if (typeof url !== 'string') return null;
  const domain = domainOf(url);
  if (!domain) return null;
  return { url, title: typeof title === 'string' && title.trim() ? title.trim().slice(0, 200) : null, domain };
}

/** Keeps the first of each address, in order. */
export function uniqueLinks(links: Array<EngineLink | null>): EngineLink[] {
  const seen = new Map<string, EngineLink>();
  for (const entry of links) {
    if (entry && !seen.has(entry.url)) seen.set(entry.url, entry);
  }
  return [...seen.values()];
}

export const records = (value: unknown): Array<Record<string, unknown>> =>
  Array.isArray(value) ? value.filter((entry): entry is Record<string, unknown> => typeof entry === 'object' && entry !== null) : [];
