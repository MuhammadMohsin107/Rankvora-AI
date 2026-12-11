// ─── robots.txt is read per crawler (npm test) ───────────────────────
// A "Disallow: /" written for one bot says nothing about the others. Shopify's own robots.txt has
// exactly that (for Nutch), and it used to be reported as the whole store being blocked.

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { sitemapIndexabilityCheck } from '../audit-engine/checks/seo/sitemap-indexability.js';
import { isAllowed, parseRobots } from '../audit-engine/storefront/robots.js';
import type { StoreSnapshot } from '../audit-engine/store-data/types.js';
import type { SubPillarResult } from '../audit-engine/types.js';

const SHOPIFY_DEFAULT = `# we use Shopify as our ecommerce platform
User-agent: *
Disallow: /admin
Disallow: /cart
Disallow: /search
Sitemap: https://brand.com/sitemap.xml

User-agent: adsbot-google
Disallow: /checkouts/

User-agent: Nutch
Disallow: /

User-agent: Pinterest
Crawl-delay: 1`;

function check(robotsBody: string): SubPillarResult {
  const probe = { status: 200, passwordGated: false };
  return sitemapIndexabilityCheck.execute({
    coverage: { storefront: true },
    storefront: { homepage: probe, robots: { ...probe, body: robotsBody }, sitemap: probe, passwordProtected: false },
  } as unknown as StoreSnapshot) as SubPillarResult;
}

const robotsRow = (result: SubPillarResult) => result.details.evidenceRows!.find((row) => row.id === 'probe:robots')!;

describe('seo/sitemap · robots.txt', () => {
  it('passes Shopify’s default file, which blocks only Nutch', () => {
    const result = check(SHOPIFY_DEFAULT);
    assert.deepEqual(result.findings, []);
    assert.equal(result.healthyCount, 3);
    assert.equal(robotsRow(result).status, 'Healthy');
  });

  it('reports a file that shuts every crawler out', () => {
    const result = check('User-agent: *\nDisallow: /\n\nUser-agent: Nutch\nDisallow: /admin');
    assert.deepEqual(result.findings.map((finding) => [finding.title, finding.severity]), [['robots.txt disallows the entire site', 'critical']]);
    assert.equal(result.healthyCount, 2);
    assert.equal(robotsRow(result).current?.value, 'Disallows everything');
  });

  it('names the one search engine whose own group blocks it', () => {
    const google = check(`${SHOPIFY_DEFAULT}\n\nUser-agent: Googlebot\nDisallow: /`);
    assert.deepEqual(google.findings.map((finding) => [finding.title, finding.severity]), [['robots.txt blocks Googlebot from the entire site', 'critical']]);
    const bing = check(`${SHOPIFY_DEFAULT}\n\nUser-agent: bingbot\nDisallow: /*`);
    assert.deepEqual(bing.findings.map((finding) => [finding.title, finding.severity]), [['robots.txt blocks Bingbot from the entire site', 'high']]);
  });

  it('does not call it the entire site when something is allowed back, or only the home page is refused', () => {
    assert.deepEqual(check('User-agent: *\nDisallow: /\nAllow: /products/').findings, []);
    assert.deepEqual(check('User-agent: *\nDisallow: /$').findings, []);
    // A crawler with its own open group is not covered by the wildcard's block.
    assert.deepEqual(check('User-agent: *\nDisallow: /\n\nUser-agent: Googlebot\nUser-agent: Bingbot\nDisallow: /admin').findings, []);
  });
});

describe('parseRobots', () => {
  it('treats every group naming the same crawler as one', () => {
    const rules = { ...parseRobots('User-agent: Googlebot\nDisallow: /a\n\nUser-agent: *\nDisallow: /z\n\nUser-agent: googlebot\nDisallow: /b', 'Googlebot'), fetched: true };
    assert.equal(isAllowed(rules, '/a'), false);
    assert.equal(isAllowed(rules, '/b'), false);
    assert.equal(isAllowed(rules, '/z'), true);
  });

  it('takes the most specific name, and ignores a blank one', () => {
    const text = 'User-agent:\nDisallow: /\n\nUser-agent: google\nDisallow: /short\n\nUser-agent: googlebot-image\nDisallow: /image';
    const image = parseRobots(text, 'Googlebot-Image');
    assert.deepEqual(image.rules.map((rule) => rule.pattern), ['/image']);
    assert.deepEqual(parseRobots(text, 'Bingbot').rules, []);
  });
});
