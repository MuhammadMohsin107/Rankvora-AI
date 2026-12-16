import { describe, expect, it } from 'vitest';
import { applyAuditAndFindings, BACKEND_SUBPILLAR_TO_UI, createEmptyLiveState } from './backendSync';
import { areaScore, overallScore, pillarScore } from './scoring';
import { findings } from './selectors';
import { subAreasFixture } from '../fixtures/pillars';
import type { DashboardData } from '../data/dashboard/dashboard.types';
import type { FindingRow } from '../data/api.types';

/**
 * A real audit of a connected test store, as the engine saved it: the sub-pillar rows, the findings
 * and the audit's own metadata. The dashboard must show what the audit says, not a second opinion.
 */

/** pillar/sub_pillar → [score, analyzed, healthy, measured?]. Unmeasured rows carry a placeholder zero. */
const AUDIT_ROWS: Array<[string, string, number, number, number, boolean]> = [
  ['seo', 'canonicals', 80, 72, 64, true], ['seo', 'handles-redirects', 100, 78, 78, true], ['seo', 'image-alt-text', 72, 60, 43, true],
  ['seo', 'internal-links', 0, 0, 0, false], ['seo', 'meta-descriptions', 0, 159, 0, true], ['seo', 'schema', 0, 0, 0, false],
  ['seo', 'sitemap', 33, 3, 1, true], ['seo', 'title-tags', 5, 159, 8, true],
  ['content', 'blog-freshness', 0, 0, 0, false], ['content', 'collection-descriptions', 0, 11, 0, true], ['content', 'dup-templated', 20, 5, 1, true],
  ['content', 'media-richness', 4, 142, 6, true], ['content', 'metafields', 0, 13, 0, true], ['content', 'product-descriptions', 1, 142, 1, true],
  ['speed', 'app-bloat', 50, 6, 3, true], ['speed', 'cwv', 0, 0, 0, false], ['speed', 'image-weight', 95, 97, 96, true], ['speed', 'theme-weight', 100, 70, 70, true],
  ['ai-discovery', 'agentic-attrs', 9, 55, 5, true], ['ai-discovery', 'agents-md', 0, 0, 0, false], ['ai-discovery', 'answerable-qa', 9, 55, 5, true],
  ['ai-discovery', 'feed', 35, 55, 19, true], ['ai-discovery', 'indexing-freshness', 100, 12, 12, true], ['ai-discovery', 'indexnow', 0, 0, 0, false],
  ['ai-discovery', 'prompt-tracking', 0, 0, 0, false],
];

/** id, pillar, subPillar, severity, affected, title, issueType — every non-CRO finding of that audit, all open. */
const FINDINGS: Array<[number, string, string, FindingRow['severity'], number, string, string]> = [
  [193, 'seo', 'title-tags', 'high', 72, 'Duplicate title tags', 'Duplicate'],
  [194, 'seo', 'title-tags', 'low', 79, 'Title tags under the recommended length', 'Too Short'],
  [195, 'seo', 'meta-descriptions', 'high', 151, 'Pages with no meta description', 'Missing'],
  [196, 'seo', 'meta-descriptions', 'low', 8, 'Meta descriptions under the recommended length', 'Too Short'],
  [197, 'seo', 'image-alt-text', 'high', 10, 'Products with no image alt text at all', 'Missing'],
  [198, 'seo', 'image-alt-text', 'medium', 7, 'Products with partially labelled images', 'Partial'],
  [199, 'seo', 'canonicals', 'high', 8, 'Duplicated pages under suffixed handles', 'Duplicate Handle'],
  [200, 'seo', 'sitemap', 'critical', 1, 'Storefront is password-protected — invisible to search engines', 'Blocked'],
  [201, 'content', 'product-descriptions', 'high', 20, 'Products with no description', 'Missing'],
  [202, 'content', 'product-descriptions', 'medium', 90, 'Products reusing another product’s description', 'Duplicate'],
  [203, 'content', 'product-descriptions', 'low', 31, 'Products with thin descriptions', 'Too Short'],
  [204, 'content', 'collection-descriptions', 'high', 5, 'Collections with no description', 'Missing'],
  [205, 'content', 'collection-descriptions', 'medium', 4, 'Collections reusing another collection’s description', 'Duplicate'],
  [206, 'content', 'collection-descriptions', 'low', 2, 'Collections with thin descriptions', 'Too Short'],
  [207, 'content', 'metafields', 'high', 13, 'Metafields filled in on under half the catalog', 'Critical Gap'],
  [208, 'content', 'dup-templated', 'high', 4, 'Product descriptions that are near-identical', 'Highly Templated'],
  [209, 'content', 'media-richness', 'critical', 82, 'Products with no images', 'Missing Media'],
  [210, 'content', 'media-richness', 'low', 54, 'Products with a thin gallery', 'Limited'],
  [211, 'speed', 'image-weight', 'medium', 1, 'Source images far larger than any display size', 'Oversized'],
  [212, 'speed', 'app-bloat', 'medium', 3, 'App embeds loading on every page', 'Active App Embed'],
  [215, 'ai-discovery', 'feed', 'critical', 12, 'Products with an unpriced variant', 'Critical'],
  [216, 'ai-discovery', 'feed', 'high', 23, 'Products with no GTIN for agents to match on', 'Needs Work'],
  [217, 'ai-discovery', 'feed', 'medium', 1, 'Products missing brand or category', 'Needs Work'],
  [218, 'ai-discovery', 'agentic-attrs', 'critical', 22, 'Products with no purchasable variant', 'Critical'],
  [219, 'ai-discovery', 'agentic-attrs', 'medium', 28, 'Products with too little description for an agent to qualify', 'Needs Work'],
  [220, 'ai-discovery', 'agentic-attrs', 'low', 1, 'Rendered offer data could not be checked', 'Needs Work'],
  [221, 'ai-discovery', 'answerable-qa', 'critical', 5, 'Products with no description at all', 'Critical'],
  [222, 'ai-discovery', 'answerable-qa', 'high', 45, 'Products too brief to answer a pre-purchase question', 'Needs Work'],
  [223, 'ai-discovery', 'answerable-qa', 'low', 1, 'FAQ markup could not be checked', 'Needs Work'],
  [224, 'ai-discovery', 'indexing-freshness', 'low', 1, 'One indexing signal could not be checked', 'Needs Work'],
];

function findingRows(): FindingRow[] {
  return FINDINGS.map(([id, pillar, subPillar, severity, affectedCount, title, issueType]) => ({
    id, auditId: 7, pillar, subPillar, title, severity, status: 'open', resolutionType: null, affectedCount, affectedLabel: 'products',
    scoreLift: 0, problem: title, why: 'why', recommendation: 'fix it', evidence: [], evidenceRows: null, details: { issueType }, statusChangedAt: null,
  })) as FindingRow[];
}

function dashboard(): DashboardData {
  const pillarKey = (p: string) => p as 'seo' | 'content' | 'speed' | 'ai-discovery';
  const pillarScores: Record<string, number> = { seo: 48, content: 5, speed: 82, 'ai-discovery': 38 };
  return {
    overallScore: { score: 43, status: 'needs-work', statusLabel: 'Poor', trend: 'stable', trendValue: 0, measured: true, coverageNote: null },
    pillars: Object.entries(pillarScores).map(([key, score]) => ({ key: pillarKey(key), label: key, score, status: 'critical', statusLabel: 'x', description: '', icon: '', checksTotal: 0, checksPassed: 0, subPillars: [], openIssues: 0 })),
    areas: AUDIT_ROWS.map(([pillar, sub, score, analyzed, healthy, measured]) => ({
      key: `${pillar}/${sub}`, pillar: pillarKey(pillar), pillarLabel: pillar, label: sub,
      score: measured ? score : null, status: measured ? 'good' : 'not-measured', statusLabel: measured ? 'x' : 'Not measured',
      withIssues: measured ? analyzed - healthy : null, analyzed: measured ? analyzed : null, healthy: measured ? healthy : null,
      unavailableReason: measured ? null : 'This could not be measured.', openIssues: 0, route: '/',
    })),
    priorityIssues: [],
    history: [{ id: 7, runAt: '2026-12-14T10:40:17.000Z', overall: 43, pillars: { seo: 48, content: 5, speed: 82, 'ai-discovery': 38 }, areasMeasured: 18 }],
    productsScanned: { analyzed: 142, available: 142 },
    scan: { resources: { products: 142, collections: 11, pages: 6, articles: 0 }, crawl: { available: false, pagesLoaded: 0, pagesAttempted: 0, reason: 'password_gated' }, crawlCovered: false },
    healthyItems: 0, analyzedItems: 0, lastUpdated: '2026-12-14T10:40:17.000Z', storeName: 'Test store', storeUrl: 'https://example.test',
  } as unknown as DashboardData;
}

function hydrated() {
  const state = createEmptyLiveState();
  applyAuditAndFindings(state, dashboard(), null, findingRows(), null);
  return state;
}

describe('the slug map', () => {
  it('names every area the engine writes, and each lands on an area the pages have', () => {
    const engineSlugs = AUDIT_ROWS.map((r) => r[1]);
    const areaIds = new Set(subAreasFixture.map((a) => a.id));
    for (const slug of engineSlugs) {
      expect(BACKEND_SUBPILLAR_TO_UI[slug], `${slug} has no entry`).toBeDefined();
      expect(areaIds.has(BACKEND_SUBPILLAR_TO_UI[slug]), `${slug} → ${BACKEND_SUBPILLAR_TO_UI[slug]} is not an area`).toBe(true);
    }
    // Two slugs must never share an area, or one check's score would hide the other's.
    const targets = Object.values(BACKEND_SUBPILLAR_TO_UI);
    expect(new Set(targets).size).toBe(targets.length);
  });
});

describe('a connected store shows the scores its audit saved', () => {
  it('reads all 25 measurable areas, including the six whose slugs used to be lost', () => {
    const state = hydrated();
    const byId = new Map(state.subAreas.map((a) => [a.id, a]));
    // These six were written under the engine's slug and read under the page's own, so they never arrived.
    expect(byId.get('copy-uniqueness')?.liveScore).toBe(20);
    expect(byId.get('image-optimization')?.liveScore).toBe(95);
    expect(byId.get('app-script-bloat')?.liveScore).toBe(50);
    expect(byId.get('agentic-attributes')?.liveScore).toBe(9);
    expect(byId.get('realtime-indexing')?.liveScore).toBe(100);
    expect(byId.get('agents-llms')?.status).toBe('not-measured');
    expect(state.subAreas.filter((a) => a.status === 'measured')).toHaveLength(18);
    expect(state.subAreas.filter((a) => a.unsupported)).toHaveLength(6);
  });

  it('shows each pillar and the overall score as the audit saved them', () => {
    const state = hydrated();
    const o = overallScore(state);
    expect(o.pillars.seo.score).toBe(48);
    expect(o.pillars.content.score).toBe(5);
    expect(o.pillars.speed.score).toBe(82);
    expect(o.pillars.ai.score).toBe(38);
    expect(o.score).toBe(43);
    expect(o.measured).toBe(18);
    expect(o.total).toBe(25);
    expect(o.unsupported).toBe(6);
    expect(o.provisional).toBe(true);
  });

  it('does not count an area nothing measures against a pillar\'s coverage', () => {
    const state = hydrated();
    const seo = pillarScore('seo', state);
    expect(seo.total).toBe(8);
    expect(seo.measured).toBe(6);
    expect(seo.coverage).toBe(75);
    expect(seo.insufficient).toBe(false);
    const unsupported = state.subAreas.find((a) => a.id === 'headings')!;
    expect(areaScore(unsupported, state.issueTypes, state.results).label).toBe('Not supported yet');
  });

  it('still withholds a score when too little of what CAN be measured was', () => {
    const state = hydrated();
    state.subAreas = state.subAreas.map((a) => (['theme-weight', 'app-script-bloat'].includes(a.id) ? { ...a, status: 'not-measured', liveScore: null } : a));
    const speed = pillarScore('speed', state);
    expect(speed.measured).toBe(1);
    expect(speed.coverage).toBe(25);
    expect(speed.score).toBeNull();
  });

  it('uses the engine\'s healthy and analyzed counts for an area', () => {
    const state = hydrated();
    const media = areaScore(state.subAreas.find((a) => a.id === 'media-richness')!, state.issueTypes, state.results);
    expect(media.score).toBe(4);
    expect(media.analyzed).toBe(142);
    expect(media.healthy).toBe(6);
  });

  it('keeps nothing about an unmeasurable store when the audit measured nothing', () => {
    const state = createEmptyLiveState();
    const dash = dashboard();
    dash.overallScore = { ...dash.overallScore, measured: false };
    dash.pillars = dash.pillars.map((p) => ({ ...p, score: null }));
    dash.areas = dash.areas.map((a) => ({ ...a, score: null, status: 'not-measured' as const }));
    applyAuditAndFindings(state, dash, null, [], null);
    const o = overallScore(state);
    expect(o.score).toBeNull();
    expect(o.measured).toBe(0);
  });
});

describe('every finding of the audit reaches the dashboard', () => {
  it('keeps all 30 findings, none replacing another, with the audit\'s own severities', () => {
    const state = hydrated();
    const open = findings(state).filter((f) => f.result.status === 'open');
    const count = (s: string) => open.filter((f) => f.severity === s).length;
    expect(open).toHaveLength(30);
    expect(count('critical')).toBe(5);
    expect(count('high')).toBe(10);
    expect(count('medium')).toBe(7);
    expect(count('low')).toBe(8);
  });

  it('shows the two critical findings that used to be swallowed by a lesser one beside them', () => {
    const state = hydrated();
    const titles = findings(state).filter((f) => f.result.status === 'open' && f.severity === 'critical').map((f) => f.result.observed);
    expect(titles).toContain('Products with an unpriced variant');
    expect(titles).toContain('Products with no purchasable variant');
    expect(titles).toContain('Storefront is password-protected — invisible to search engines');
    expect(titles).toContain('Products with no images');
    expect(titles).toContain('Products with no description at all');
  });

  it('gives a finding that no page issue fits an issue of its own, in its own area', () => {
    const state = hydrated();
    const own = state.issueTypes.find((t) => t.id === 'backend-219')!;
    expect(own.subArea).toBe('agentic-attributes');
    expect(own.title).toBe('Products with too little description for an agent to qualify');
    expect(state.results.find((r) => r.issueId === 'backend-219')?.affectedCount).toBe(28);
  });
});

describe('what the audit read of the storefront', () => {
  it('says no page was read, and why, rather than claiming every URL was scanned', () => {
    const state = hydrated();
    const scan = state.scans[0];
    expect(scan.urlsPlanned).toBe(142 + 11 + 6 + 0 + 1);
    expect(scan.urlsCrawled).toBe(0);
    expect(scan.crawlNote).toMatch(/password-protected/);
    expect(scan.areasMeasured).toBe(18);
    expect(scan.areasTotal).toBe(25);
  });

  it('counts the store from the audit when Sync has never been pressed', () => {
    const state = hydrated();
    expect(state.store.counts.products).toBe(142);
    expect(state.store.counts.publicUrls).toBe(160);
  });
});
