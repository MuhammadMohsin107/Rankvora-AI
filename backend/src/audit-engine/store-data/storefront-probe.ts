import type { SnapshotStorefront, StorefrontProbe } from './types.js';
import { env } from '../../config/env.js';
import { RetryBudget, fetchStorefront } from '../storefront/refusals.js';

/**
 * ─── Storefront reachability probes ──────────────────────────────────
 * Three small, read-only GETs against the merchant's public storefront, run ONCE per snapshot.
 * Every crawl-dependent check consumes these results instead of fetching for itself, which
 * keeps checks pure (no network) and means a password-protected storefront is detected in one
 * place with one unambiguous signal.
 *
 * This is deliberately NOT the full crawler (audit-engine/storefront/crawler.ts) — that exists
 * for page-level analysis once the storefront is reachable. These probes answer a smaller
 * question: CAN it be reached at all, and are robots.txt / sitemap.xml present.
 */

const PROBE_TIMEOUT_MS = 12_000;

async function probe(url: string, captureBody: boolean, retries: RetryBudget): Promise<StorefrontProbe> {
  try {
    const response = await fetchStorefront(url, {
      redirect: 'follow',
      headers: { 'User-Agent': env.crawlUserAgent, Accept: 'text/html,text/plain,application/xml;q=0.9,*/*;q=0.8' },
    }, retries, PROBE_TIMEOUT_MS);
    // Shopify's storefront gate answers with a redirect chain ending at /password.
    const passwordGated = new URL(response.url).pathname === '/password';
    const body = captureBody && response.ok ? (await response.text()).slice(0, 65_536) : undefined;
    return { status: response.status, passwordGated, body };
  } catch {
    // Network failure is status 0 — "could not look", which checks report as unavailable.
    return { status: 0, passwordGated: false };
  }
}

export async function probeStorefront(origin: string): Promise<SnapshotStorefront> {
  const retries = new RetryBudget(3);
  const [homepage, robots, sitemap] = await Promise.all([
    probe(`${origin}/`, false, retries),
    probe(`${origin}/robots.txt`, true, retries),
    probe(`${origin}/sitemap.xml`, true, retries),
  ]);
  return {
    homepage,
    robots,
    sitemap,
    passwordProtected: homepage.passwordGated || robots.passwordGated || sitemap.passwordGated,
  };
}
