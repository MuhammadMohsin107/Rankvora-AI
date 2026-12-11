import { env } from '../config/env.js';
import { AI_CRAWLERS } from '../audit-engine/storefront/ai-crawlers.js';
import {
  extractJsonLd,
  extractMetaByName,
  extractRobotsSitemaps,
  extractSitemapLocations,
  extractTitle,
  isSitemapIndex,
} from '../audit-engine/storefront/html-parser.js';
import { isAllowed, parseRobots } from '../audit-engine/storefront/robots.js';
import { load, type LoadedDocument } from '../link-scan/checker.js';

/**
 * ─── What a website shows to anyone ──────────────────────────────────
 * The public facts the competitor comparison puts side by side: the homepage's title, description and
 * structured-data types, what robots.txt lets AI crawlers do, whether llms.txt and agents.md are
 * served, and the sitemap.
 *
 * Every request goes through the link scanner's loader, which checks the address AND every redirect
 * against the network guard, so a domain typed by a merchant cannot be used to reach a private network.
 *
 * `null` means "could not be checked" (the site refused, timed out or failed). It is never turned into
 * "no": a bot challenge says nothing about whether a file exists.
 */

export interface SiteFacts {
  domain: string;
  /** Where the homepage ended up after redirects. */
  origin: string;
  /** Why the homepage could not be read, or null when it was. */
  problem: string | null;
  title: string | null;
  metaDescription: string | null;
  /** Null when the homepage could not be read. */
  schemaTypes: string[] | null;
  robots: { found: boolean; crawlers: Array<{ name: string; vendor: string; allowed: boolean }> } | null;
  llmsTxt: boolean | null;
  agentsMd: boolean | null;
  sitemap: { found: boolean; url: string; urls: number | null; isIndex: boolean } | null;
}

const request = (url: string, kind: 'html' | 'xml') =>
  load(url, kind, { userAgent: env.crawlUserAgent, timeoutMs: env.crawlTimeoutMs, internal: true });

const succeeded = (doc: LoadedDocument) => doc.status !== null && doc.status >= 200 && doc.status < 300 && doc.outcome !== 'unverified';
const missing = (doc: LoadedDocument) => doc.status === 404 || doc.status === 410;
const isHtml = (doc: LoadedDocument) => /text\/html|application\/xhtml/i.test(doc.contentType ?? '');

/** True or false when the server said so; null when it did not say. A page of HTML is a "not found" page. */
function served(doc: LoadedDocument): boolean | null {
  if (succeeded(doc)) return !isHtml(doc);
  return missing(doc) ? false : null;
}

function readRobots(doc: LoadedDocument): SiteFacts['robots'] {
  const found = served(doc);
  if (found === null || (found && doc.body === null)) return null;
  const text = found ? doc.body! : '';
  return {
    found,
    crawlers: AI_CRAWLERS.map((crawler) => ({
      name: crawler.name,
      vendor: crawler.vendor,
      allowed: isAllowed({ ...parseRobots(text, crawler.name), fetched: found }, '/'),
    })),
  };
}

async function readSitemap(origin: string, robotsText: string | null): Promise<SiteFacts['sitemap']> {
  const declared = robotsText ? extractRobotsSitemaps(robotsText).find((url) => /^https?:\/\//i.test(url)) : undefined;
  const url = declared ?? `${origin}/sitemap.xml`;
  const doc = await request(url, 'xml');
  const found = served(doc);
  if (found === null) return null;
  if (!found) return { found: false, url, urls: null, isIndex: false };
  // Too large to read: it is there, and its size is not counted.
  if (doc.body === null) return { found: true, url, urls: null, isIndex: false };
  if (!/<(urlset|sitemapindex)\b/i.test(doc.body)) return { found: false, url, urls: null, isIndex: false };
  return { found: true, url, urls: extractSitemapLocations(doc.body).length, isIndex: isSitemapIndex(doc.body) };
}

export async function readSiteFacts(domain: string): Promise<SiteFacts> {
  const start = `https://${domain}/`;
  const home = await request(start, 'html');
  const facts: SiteFacts = {
    domain,
    origin: new URL(home.finalUrl ?? start).origin,
    problem: null,
    title: null,
    metaDescription: null,
    schemaTypes: null,
    robots: null,
    llmsTxt: null,
    agentsMd: null,
    sitemap: null,
  };

  if (succeeded(home) && home.body !== null) {
    facts.title = extractTitle(home.body);
    facts.metaDescription = extractMetaByName(home.body, 'description');
    facts.schemaTypes = [...new Set(extractJsonLd(home.body).flatMap((block) => block.types))].sort();
  } else {
    facts.problem = home.detail ?? (home.status === null ? 'The site could not be reached.' : `The homepage could not be read (HTTP ${home.status}).`);
    // A name that does not resolve or an address the guard refuses has nothing else to ask for.
    if (home.status === null) return facts;
  }

  // After a redirect to another path (a password page) the files are still asked for at the root.
  const robotsDoc = await request(`${facts.origin}/robots.txt`, 'xml');
  facts.robots = readRobots(robotsDoc);
  const [llms, agents, sitemap] = await Promise.all([
    request(`${facts.origin}/llms.txt`, 'xml'),
    request(`${facts.origin}/agents.md`, 'xml'),
    readSitemap(facts.origin, succeeded(robotsDoc) && !isHtml(robotsDoc) ? robotsDoc.body : null),
  ]);
  facts.llmsTxt = served(llms);
  facts.agentsMd = served(agents);
  facts.sitemap = sitemap;
  return facts;
}
