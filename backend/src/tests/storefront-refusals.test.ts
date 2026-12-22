import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import { agentsMdCheck } from '../audit-engine/checks/ai-discovery/agents-md.js';
import { sitemapIndexabilityCheck } from '../audit-engine/checks/seo/sitemap-indexability.js';
import { probeStorefront } from '../audit-engine/store-data/storefront-probe.js';
import { StorefrontCrawler } from '../audit-engine/storefront/crawler.js';
import { MAX_ATTEMPTS } from '../audit-engine/storefront/refusals.js';
import type { StoreSnapshot } from '../audit-engine/store-data/types.js';
import type { AuditCheck, SubPillarResult } from '../audit-engine/types.js';

// A storefront that answers 429 has said "not now", not "there is no such file". These run the real
// crawler, probe and checks; only the network underneath them is replaced.

const ORIGIN = 'https://t.myshopify.com';
const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });

type Answer = (path: string, seen: number) => Response;
const busy = () => new Response('Too Many Requests', { status: 429, headers: { 'retry-after': '0' } });
const text = (body: string) => new Response(body, { status: 200, headers: { 'content-type': 'text/plain' } });
const html = () => new Response('<html><head><title>Shop</title></head><body>Hello</body></html>', { status: 200, headers: { 'content-type': 'text/html' } });
const agentFile = () => text(`# Agent instructions\n${'This store sells goods. '.repeat(20)}`);

function storefront(answer: Answer): string[] {
  const requests: string[] = [];
  globalThis.fetch = (async (input: string | URL) => {
    const path = new URL(String(input)).pathname;
    requests.push(path);
    const response = answer(path, requests.filter((p) => p === path).length);
    // A hand-built Response has no URL, and the probe reads it to spot the password redirect.
    return Object.defineProperty(response, 'url', { value: String(input) });
  }) as typeof fetch;
  return requests;
}

function run(check: AuditCheck, snapshot: Partial<StoreSnapshot>): SubPillarResult {
  const result = check.execute(snapshot as StoreSnapshot);
  if (result instanceof Promise) throw new Error(`${check.id} unexpectedly returned a promise`);
  return result;
}

async function agentFiles(): Promise<SubPillarResult> {
  const crawl = await new StorefrontCrawler(ORIGIN, { probeBots: false, indexNowKey: null }).crawl([{ url: `${ORIGIN}/`, pageType: 'home', resourceId: null }]);
  return run(agentsMdCheck, { crawl });
}

describe('agents.md and llms.txt when the storefront says “not now”', () => {
  it('is not measured, and never a score of 0', async () => {
    const requests = storefront((path) => (path === '/agents.md' || path === '/llms.txt' ? busy() : path === '/' ? html() : text('')));
    const result = await agentFiles();
    assert.equal(result.status, 'unavailable');
    assert.equal(result.analyzedCount, 0);
    assert.deepEqual(result.findings, []);
    assert.match(result.details.unavailableReason ?? '', /HTTP 429/);
    assert.equal(requests.filter((p) => p === '/agents.md').length, MAX_ATTEMPTS, 'the refused file is asked again, up to the limit, and no more');
  });

  it('is not measured when the home page is refused too', async () => {
    storefront(() => busy());
    const result = await agentFiles();
    assert.equal(result.status, 'unavailable');
    assert.match(result.details.unavailableReason ?? '', /HTTP 429/);
  });

  it('is measured normally when the second request is answered', async () => {
    storefront((path, seen) => (path === '/agents.md' || path === '/llms.txt' ? (seen === 1 ? busy() : agentFile()) : path === '/' ? html() : text('')));
    const result = await agentFiles();
    assert.equal(result.status, 'ok');
    assert.equal(result.healthyCount, 2);
    assert.equal(result.score, 100);
  });

  it('still scores 0 when the files really are not there (404)', async () => {
    storefront((path) => (path === '/agents.md' || path === '/llms.txt' ? new Response('', { status: 404 }) : path === '/' ? html() : text('')));
    const result = await agentFiles();
    assert.equal(result.status, 'ok');
    assert.equal(result.analyzedCount, 2);
    assert.equal(result.score, 0);
  });
});

describe('SEO reachability probes when the storefront says “not now”', () => {
  const check = async () => run(sitemapIndexabilityCheck, { coverage: { storefront: true } as StoreSnapshot['coverage'], storefront: await probeStorefront(ORIGIN) });

  it('leaves a refused probe out instead of calling the sitemap unreachable', async () => {
    storefront((path) => (path === '/sitemap.xml' ? busy() : path === '/' ? html() : text('User-agent: *\nAllow: /\n')));
    const result = await check();
    assert.equal(result.status, 'ok');
    assert.equal(result.analyzedCount, 2);
    assert.equal(result.healthyCount, 2);
    assert.equal(result.score, 100);
    assert.deepEqual(result.findings, []);
  });

  it('is not measured when the storefront never answers (timeout / network failure), instead of scoring 0', async () => {
    globalThis.fetch = (async () => { throw new TypeError('fetch failed'); }) as typeof fetch;
    const result = await check();
    assert.equal(result.status, 'unavailable');
    assert.match(result.details.unavailableReason ?? '', /did not answer/);
  });

  it('is not measured when every probe is refused', async () => {
    storefront(() => busy());
    const result = await check();
    assert.equal(result.status, 'unavailable');
    assert.match(result.details.unavailableReason ?? '', /HTTP 429/);
  });
});
