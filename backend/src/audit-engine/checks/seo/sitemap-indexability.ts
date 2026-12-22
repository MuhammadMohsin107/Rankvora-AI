import type { AuditCheck, SubPillarEvidenceRow, SubPillarFindingResult, SubPillarResult } from '../../types.js';
import { unavailableResult } from '../../types.js';
import { scoreSubPillar } from '../../scoring.js';
import { isAllowed, parseRobots } from '../../storefront/robots.js';
import type { StoreSnapshot } from '../../store-data/types.js';
import { isTemporaryRefusal } from '../../storefront/refusals.js';

/**
 * ─── SEO · Sitemap & indexability ────────────────────────────────────
 * Scores the three signals that decide whether the store can be indexed AT ALL, from real HTTP
 * probes performed by the provider (never inferred):
 *
 *   1. STOREFRONT REACHABILITY — a password-protected storefront redirects every page to
 *      /password. That is not a measurement gap; it is the single most severe indexability
 *      finding a store can have: no search engine can see any page.
 *   2. robots.txt — present, fetchable, and not shutting a search engine out of the whole site. The
 *      rules are read per crawler, as the crawlers read them: Shopify's own file disallows
 *      everything for one named bot (Nutch), which says nothing about Google or Bing.
 *   3. sitemap.xml — present and fetchable.
 *
 * Per-page noindex/canonical coverage needs a full crawl of rendered pages and is explicitly
 * NOT claimed here; the summary says so.
 */

const HEALTHY = 'Healthy';
const BLOCKED = 'Blocked';
const MISSING = 'Missing';

/** The search engines whose being shut out means the store cannot be found. */
const SEARCH_CRAWLERS = ['Googlebot', 'Bingbot'] as const;

/**
 * True when `agent` may fetch nothing: the rules written for it refuse both the home page and a page
 * below it, and allow nothing back.
 */
function blockedEntirely(robotsBody: string, agent: string): boolean {
  const robots = { ...parseRobots(robotsBody, agent), fetched: true };
  if (robots.rules.some((rule) => rule.allow)) return false;
  return ['/', '/any/page'].every((path) => !isAllowed(robots, path));
}

export const sitemapIndexabilityCheck: AuditCheck = {
  id: 'seo.sitemap',
  pillar: 'seo',
  subPillar: 'sitemap',

  execute(snapshot: StoreSnapshot): SubPillarResult {
    const storefront = snapshot.storefront;
    if (!snapshot.coverage.storefront || !storefront) {
      return unavailableResult('sitemap', 'The storefront could not be probed, so indexability is unknown.');
    }

    const rows: SubPillarEvidenceRow[] = [];
    const findings: SubPillarFindingResult[] = [];
    let healthy = 0;
    // Each probe the storefront actually answered. One refused with "not now" says nothing about the
    // store, so it gets no row, no finding and no place in the score.
    const gated = storefront.passwordProtected;
    // Status 0 is "no answer at all" (timeout, DNS or network failure): the storefront was not looked at,
    // so it is not a missing page and must not be scored as one.
    const answered = {
      homepage: gated || (storefront.homepage.status !== 0 && !isTemporaryRefusal(storefront.homepage.status)),
      robots: storefront.robots.status !== 0 && !isTemporaryRefusal(storefront.robots.status),
      sitemap: storefront.sitemap.status !== 0 && !isTemporaryRefusal(storefront.sitemap.status),
    };
    const analyzed = Object.values(answered).filter(Boolean).length;
    if (analyzed === 0) {
      return unavailableResult('sitemap', storefront.homepage.status === 0 ? 'Your storefront did not answer (timeout or network failure), so indexability was not checked. Run the audit again later.' : `Your storefront answered HTTP ${storefront.homepage.status}, which means “too busy, try again later”, so indexability was not checked. Run the audit again later.`);
    }

    // ── 1. Storefront gate ──
    if (answered.homepage) rows.push({
      id: 'probe:homepage',
      status: gated ? BLOCKED : storefront.homepage.status === 200 ? HEALTHY : MISSING,
      facet: 'Storefront',
      cells: { url: '/', pageType: 'Storefront', title: gated ? 'Redirects to /password' : `HTTP ${storefront.homepage.status}`, length: storefront.homepage.status },
      current: { label: 'Homepage', value: gated ? 'Password-protected' : `HTTP ${storefront.homepage.status}`, meta: 'live probe' },
    });
    // Filled in once the sitemap probe below has answered: the gate accounts for the homepage and,
    // when it hides it, the sitemap too — the one root cause is charged once, for both.
    let gateFinding: SubPillarFindingResult | null = null;
    if (gated) {
      gateFinding = {
        title: 'Storefront is password-protected — invisible to search engines',
        severity: 'critical',
        affectedCount: 1,
        affectedLabel: 'storefront',
        scoreLift: 0,
        resolutionType: 'settings',
        problem: 'Every storefront URL redirects to the password screen.',
        why: 'While the password is on, Google and every other crawler receive the password page instead of your content — nothing on the store can rank, and existing rankings decay. This single setting outweighs every other SEO signal.',
        recommendation: 'Remove the storefront password in Shopify admin → Online Store → Preferences (available once the store is on a paid plan).',
        evidence: [
          `Homepage probe: HTTP ${storefront.homepage.status}, redirected to /password.`,
          `Sitemap probe: HTTP ${storefront.sitemap.status}.`,
        ],
        details: { issueType: BLOCKED },
      };
      findings.push(gateFinding);
    } else if (storefront.homepage.status === 200) {
      healthy += 1;
    }

    // ── 2. robots.txt ──
    const robots = storefront.robots;
    const robotsBody = robots.body ?? '';
    const blocked = robots.status === 200 ? SEARCH_CRAWLERS.filter((agent) => blockedEntirely(robotsBody, agent)) : [];
    const everyone = blocked.length === SEARCH_CRAWLERS.length;
    const robotsHealthy = robots.status === 200 && robotsBody.length > 0 && blocked.length === 0;
    if (answered.robots) rows.push({
      id: 'probe:robots',
      status: robots.status !== 200 ? MISSING : blocked.length > 0 ? BLOCKED : HEALTHY,
      facet: 'robots.txt',
      cells: { url: '/robots.txt', pageType: 'robots.txt', title: robots.status === 200 ? `${robotsBody.split('\n').length} lines` : `HTTP ${robots.status}`, length: robots.status },
      current: {
        label: 'robots.txt',
        value: robots.status !== 200 ? `HTTP ${robots.status}`
          : blocked.length === 0 ? 'Present and permissive'
            : everyone ? 'Disallows everything' : `Blocks ${blocked.join(' and ')}`,
        meta: 'live probe',
      },
    });
    if (robotsHealthy) healthy += 1;
    else if (blocked.length > 0) {
      const names = blocked.join(' and ');
      findings.push({
        title: everyone ? 'robots.txt disallows the entire site' : `robots.txt blocks ${names} from the entire site`,
        // Google alone is most of search; Bing alone is serious, but the store can still be found.
        severity: blocked.includes('Googlebot') ? 'critical' : 'high',
        affectedCount: 1,
        affectedLabel: 'robots.txt',
        // One of the three probes. It was a typed-in 67.
        scoreLift: Math.round((1 / analyzed) * 100),
        resolutionType: 'settings',
        problem: `The robots.txt rules that apply to ${names} disallow every page, with no Allow rule to let any back in.`,
        why: `${everyone ? 'Search engines' : names} will not fetch any page, so the store cannot be indexed there regardless of its content.`,
        recommendation: 'Remove the blanket Disallow from the group that applies to these crawlers, or replace robots.txt with Shopify’s default.',
        evidence: blocked.map((agent) => `${agent} may not fetch "/" under the live robots.txt.`),
        details: { issueType: BLOCKED },
      });
    }

    // ── 3. sitemap.xml ──
    const sitemap = storefront.sitemap;
    const sitemapHealthy = sitemap.status === 200;
    if (answered.sitemap) rows.push({
      id: 'probe:sitemap',
      status: sitemapHealthy ? HEALTHY : gated ? BLOCKED : MISSING,
      facet: 'sitemap.xml',
      cells: { url: '/sitemap.xml', pageType: 'sitemap.xml', title: `HTTP ${sitemap.status}`, length: sitemap.status },
      current: { label: 'sitemap.xml', value: sitemapHealthy ? 'Reachable' : `HTTP ${sitemap.status}${gated ? ' (behind password)' : ''}`, meta: 'live probe' },
    });
    if (sitemapHealthy) healthy += 1;
    else if (!gated && answered.sitemap) {
      // Behind the password gate the sitemap 404 is a SYMPTOM of the critical finding above —
      // raising a second finding for it would double-charge one root cause.
      findings.push({
        title: 'sitemap.xml is not reachable',
        severity: 'high',
        affectedCount: 1,
        affectedLabel: 'sitemap',
        scoreLift: Math.round((1 / analyzed) * 100),
        resolutionType: 'settings',
        problem: `GET /sitemap.xml returned HTTP ${sitemap.status}.`,
        why: 'Without a sitemap, search engines rely on link discovery alone, so deep products and new pages are indexed late or not at all.',
        recommendation: 'Shopify serves /sitemap.xml automatically on public stores — investigate what is intercepting it.',
        evidence: [`Live probe returned HTTP ${sitemap.status}.`],
        details: { issueType: MISSING },
      });
    }

    if (gateFinding) gateFinding.scoreLift = Math.round(((sitemapHealthy || !answered.sitemap ? 1 : 2) / analyzed) * 100);

    return {
      subPillar: 'sitemap',
      status: 'ok',
      score: scoreSubPillar(analyzed, healthy, findings),
      analyzedCount: analyzed,
      healthyCount: healthy,
      details: {
        status: 'ok',
        summary: `${healthy} of ${analyzed} indexability probes passed (storefront reachability, robots.txt, sitemap.xml — all live HTTP checks). Per-page noindex and canonical coverage need a full page crawl and are not claimed here.${analyzed < 3 ? ` ${3 - analyzed} of the probes got “try again later” from your storefront and were not measured.` : ''}`,
        healthChip: `${healthy}/${analyzed} probes pass`,
        contextLabel: 'Storefront',
        contextValue: gated ? 'Password-protected' : 'Publicly reachable',
        evidenceRows: rows,
      },
      findings,
    };
  },
};
