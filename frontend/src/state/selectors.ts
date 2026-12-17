import type { DemoState, IssueType, IssueResult, Severity, PillarId, ResourceType, Product, Collection, Article, HistoryEntry } from './types';
import { enabledTypes } from './rules';
import { severityOrder } from './scoring';
import { words, subjectsCovered } from '../fixtures/results';

export interface Finding { issue: IssueType; result: IssueResult; severity: Severity }

export function findings(state: DemoState, opts: { pillar?: PillarId; open?: boolean; subArea?: string } = {}): Finding[] {
  const out: Finding[] = [];
  for (const issue of state.issueTypes) {
    if (opts.pillar && issue.pillar !== opts.pillar && !issue.alsoIn.includes(opts.pillar)) continue;
    if (opts.subArea && issue.subArea !== opts.subArea) continue;
    const result = state.results.find((r) => r.issueId === issue.id); if (!result) continue;
    if (opts.open && result.status !== 'open') continue;
    out.push({ issue, result, severity: result.severityOverride ?? issue.severity });
  }
  return out.sort((a, b) => severityOrder[a.severity] - severityOrder[b.severity] || b.result.affectedCount - a.result.affectedCount);
}
export const openFindings = (state: DemoState, pillar?: PillarId) => findings(state, { pillar, open: true });
export const waitingApprovals = (state: DemoState) => state.approvals.filter((a) => a.status === 'waiting');
export const runningWork = (state: DemoState) => [
  ...state.scans.filter((s) => s.status === 'running').map((s) => ({ id: s.id, kind: 'scan' as const, title: `Audit ${s.id}`, status: 'running', href: `/dashboard/audits/${s.id}` })),
  ...state.batches.filter((b) => b.status === 'applying' || b.status === 'verifying').map((b) => ({ id: b.id, kind: 'batch' as const, title: b.title, status: b.status, href: `/content/history/${b.id}` })),
];
export const recentlyVerified = (state: DemoState, n = 5) => state.batches.filter((b) => b.status === 'verified' && b.kind === 'change').sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, n);
export const lastCompleteScan = (state: DemoState) => state.scans.find((s) => s.status === 'complete' || s.status === 'partial') ?? null;

export function resourceHref(type: ResourceType, id: string): string {
  if (type === 'product') return `/content/products/${id}`;
  if (type === 'collection') return `/content/collections/${id}`;
  if (type === 'page') return `/content/pages/${id}`;
  if (type === 'article') return `/content/articles/${id}`;
  if (type === 'template') return '/speed';
  return '/seo';
}

export function nextScanAt(state: DemoState, isLive = false): string | null {
  const s = state.schedule;
  // A connected store: the server's own answer. It knows whether scheduled audits run at all, the store's
  // timezone and preferred hour, and when the last audit ran. Null = off, or not known yet; never a guess.
  if (isLive) return s.enabled ? s.nextScanAt ?? null : null;
  if (s.auditInterval === 'on-demand') return null;
  const days = { daily: 1, 'every-3-days': 3, weekly: 7, monthly: 30 }[s.auditInterval];
  const last = lastCompleteScan(state); const base = last ? new Date(last.startedAt) : new Date();
  const next = new Date(base.getTime() + days * 86400000); const [h, m] = s.time.split(':').map(Number); next.setUTCHours(h + 5, m, 0, 0);
  return next.toISOString();
}

/** Per-resource checks: every issue type that applies to the resource type, with pass/fail from the current results. */
export interface ResourceCheck { issue: IssueType; status: 'pass' | 'fail' | 'unknown'; severity: Severity; group: string; detail: string; }
const groupOf: Record<string, string> = { 'product-descriptions': 'Basic information', 'copy-uniqueness': 'Basic information', 'collection-descriptions': 'Basic information', 'blog-freshness': 'Basic information', 'title-tags': 'Search engine listing', 'meta-descriptions': 'Search engine listing', canonicals: 'Search engine listing', 'sitemap-indexability': 'Search engine listing', 'media-richness': 'Media', 'image-alt': 'Media', 'image-optimization': 'Media', schema: 'AI visibility & structured data', 'agentic-attributes': 'AI visibility & structured data', 'catalog-feed': 'AI visibility & structured data', 'answerable-qa': 'AI visibility & structured data', metafields: 'AI visibility & structured data' };

export function resourceChecks(state: DemoState, type: ResourceType, id: string): ResourceCheck[] {
  const applies = (t: IssueType) => t.resourceType === type || (t.resourceType === 'page' && ['product', 'collection', 'page', 'article'].includes(type) && t.id === 'meta-missing') || (t.id === 'dup-handles' && (type === 'product' || type === 'page'));
  const out: ResourceCheck[] = [];
  for (const issue of state.issueTypes.filter(applies)) {
    const r = state.results.find((x) => x.issueId === issue.id); if (!r) continue;
    const status: ResourceCheck['status'] = r.status === 'unknown' ? 'unknown' : r.affectedIds.includes(id) ? 'fail' : 'pass';
    const p = type === 'product' ? state.products.find((x) => x.id === id) : undefined;
    const detail = status === 'fail' ? ({ 'meta-missing': 'No meta description set in Shopify.', 'title-duplicate': `Title “${p?.seoTitle}” is shared with other products.`, 'title-long': `${p?.seoTitle.length} characters; over 60 is cut off.`, 'title-short': `${p?.seoTitle.length} characters; under 30 wastes the snippet.`, 'alt-missing': `Images: ${p?.imageCount}. None has alt text.`, 'no-images': 'This product has no images. Shoppers cannot see what they would be buying.', 'no-description': 'Description is empty.', 'thin-description': `Description has ${p ? words(p.description) : 0} words.`, 'near-identical': 'Description shares the same boilerplate as other products.', 'thin-gallery': `${p?.imageCount} image${p?.imageCount === 1 ? '' : 's'}; 3 or more recommended.`, 'no-gtin': `None of ${p?.variants.length} variant${p?.variants.length === 1 ? '' : 's'} carries a barcode.`, 'no-category': 'Product category is empty.', 'answers-nothing': `Description covers ${p ? subjectsCovered(p.description) : 0} of the subjects shoppers ask about.`, 'offer-conflict': 'Two Offer blocks with different prices.', 'dup-handles': 'This page is a published copy under a suffixed handle.', 'large-images': 'Source image exceeds 6 megapixels.', 'agent-blocked-variants': 'Variants share a title or have no SKU.' } as Record<string, string>)[issue.id] ?? issue.summary : status === 'pass' ? 'Passed on the last audit.' : 'Not assessed.';
    out.push({ issue, status, severity: r.severityOverride ?? issue.severity, group: groupOf[issue.subArea] ?? 'Other', detail });
  }
  return out.sort((a, b) => severityOrder[a.severity] - severityOrder[b.severity]);
}
export function checkSummary(checks: ResourceCheck[]) {
  const failed = checks.filter((c) => c.status === 'fail'); const passed = checks.filter((c) => c.status === 'pass');
  const critical = failed.filter((c) => c.severity === 'critical').length; const warnings = failed.length - critical;
  const assessed = failed.length + passed.length;
  return { passed: passed.length, failed: failed.length, critical, warnings, assessed, passRate: assessed ? Math.round((passed.length / assessed) * 100) : null };
}
export const productChecks = (state: DemoState, p: Product) => resourceChecks(state, 'product', p.id);
export const collectionChecks = (state: DemoState, c: Collection) => resourceChecks(state, 'collection', c.id);
export const articleChecks = (state: DemoState, a: Article) => resourceChecks(state, 'article', a.id);

/** Product Truth Center: one row per fact, with every source that states it and whether they agree. */
export interface TruthFact { key: string; productId: string; productTitle: string; fact: string; sources: { source: string; value: string }[]; status: 'verified' | 'conflict' | 'missing'; resolved?: string; value: string; }
export function truthFacts(state: DemoState): TruthFact[] {
  const out: TruthFact[] = [];
  for (const p of state.products) {
    const add = (fact: string, sources: { source: string; value: string | null | undefined }[]) => {
      const present = sources.filter((s) => s.value) as { source: string; value: string }[];
      const key = `${p.id}:${fact}`; const resolved = state.truthResolutions[key];
      const norm = (v: string) => v.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
      // Two sources agree when one wording contains the other ("Solid white oak" and "Oak"); they conflict when neither does ("34 in" and "40 in").
      const vals = present.map((s) => norm(s.value)); const disagree = vals.some((a, i) => vals.some((b, j) => j > i && !a.includes(b) && !b.includes(a)));
      const status: TruthFact['status'] = present.length === 0 ? 'missing' : disagree && !resolved ? 'conflict' : 'verified';
      out.push({ key, productId: p.id, productTitle: p.title, fact, sources: present, status, resolved, value: resolved ? present.find((s) => s.source === resolved)?.value ?? present[0]?.value ?? '' : present[0]?.value ?? '' });
    };
    const descWidth = /Measures (\d+) in wide/.exec(p.description)?.[1];
    add('Material', [{ source: 'Attribute', value: p.attributes.Material }, { source: 'Metafield', value: p.metafields['specs.material'] }]);
    add('Width', [{ source: 'Metafield', value: p.metafields['specs.dimensions'] ? `${p.metafields['specs.dimensions']!.split(' ')[0]} in` : null }, { source: 'Description', value: descWidth ? `${descWidth} in` : null }, { source: 'Attribute', value: p.attributes.Width ?? null }]);
    add('Care', [{ source: 'Metafield', value: p.metafields['specs.care'] }, { source: 'Attribute', value: p.attributes.Care ?? null }]);
    add('Origin', [{ source: 'Attribute', value: p.attributes.Origin }, { source: 'Metafield', value: p.metafields['specs.origin'] }]);
    add('Barcode (GTIN)', [{ source: 'Variant', value: p.gtin }]);
    add('Category', [{ source: 'Product category', value: p.category }]);
  }
  return out;
}

/** Product 360: dimension scores for one product from its checks and facts. */
export function product360(state: DemoState, productId: string) {
  const p = state.products.find((x) => x.id === productId); if (!p) return null;
  const checks = resourceChecks(state, 'product', productId); const facts = truthFacts(state).filter((f) => f.productId === productId);
  const dim = (label: string, ids: string[], extra = 0) => { const cs = checks.filter((c) => ids.includes(c.issue.id) && c.status !== 'unknown'); const pass = cs.filter((c) => c.status === 'pass').length; return { label, score: cs.length ? Math.round(((pass + extra) / (cs.length + extra)) * 100) : 100, failed: cs.filter((c) => c.status === 'fail') }; };
  const dims = [dim('Description & answers', ['no-description', 'thin-description', 'near-identical', 'answers-nothing']), dim('Identifiers & category', ['no-gtin', 'no-category']), dim('Search listing', ['meta-missing', 'title-duplicate', 'title-long', 'title-short', 'dup-handles']), dim('Media', ['no-images', 'alt-missing', 'thin-gallery', 'large-images']), dim('Structured data & variants', ['offer-conflict', 'agent-blocked-variants'])];
  const factScore = Math.round((facts.filter((f) => f.status === 'verified').length / facts.length) * 100);
  dims.push({ label: 'Verified facts', score: factScore, failed: [] });
  const overall = Math.round(dims.reduce((a, d) => a + d.score, 0) / dims.length);
  return { product: p, checks, facts, dims, overall };
}

/** History of one feature: seeded earlier changes plus every line of the change batches made for its issues. */
export function areaHistoryRows(state: DemoState, areaId: string): HistoryEntry[] {
  const issueIds = new Set(state.issueTypes.filter((i) => i.subArea === areaId).map((i) => i.id));
  const live: HistoryEntry[] = state.batches.filter((b) => b.kind === 'change' && b.issueId && issueIds.has(b.issueId)).flatMap((b) => b.changes.map((c, i) => ({ id: `${b.id}-${i}`, areaId, resourceType: c.resourceType, resourceId: c.resourceId, resourceTitle: c.resourceTitle, fieldLabel: c.fieldLabel ?? c.field, before: c.before, after: c.after, status: b.status, at: b.updatedAt, source: b.actor === 'Rule' ? 'Rule' : b.policy?.startsWith('Auto') ? 'Applied automatically' : 'Approved by you', batchId: b.id })));
  return [...live, ...state.areaHistory.filter((h) => h.areaId === areaId)].sort((a, b) => b.at.localeCompare(a.at));
}
/** Open issues in an area that its switched-on rules would fix right now, with the pages each rule covers. */
export function areaEligible(state: Pick<DemoState, 'areaSettings' | 'subAreas' | 'issueTypes' | 'results' | 'batches' | 'products' | 'collections' | 'articles' | 'pages'>, areaId: string, opts: { ignoreSwitch?: boolean } = {}): { issueId: string; ids: string[] | undefined; count: number }[] {
  const en = enabledTypes(state, areaId, state.subAreas.find((a) => a.id === areaId)?.name); if (!en.any && !opts.ignoreSwitch) return [];
  const out: { issueId: string; ids: string[] | undefined; count: number }[] = [];
  for (const issue of state.issueTypes.filter((i) => i.subArea === areaId)) {
    const r = state.results.find((x) => x.issueId === issue.id);
    // A connected store's fixes are reviewed and saved in the Fix dialog, never by saving a setting.
    if (!r || r.status !== 'open' || !r.fixAvailable || r.liveFix || !['open', 'failed'].includes(r.findingStatus)) continue;
    if (state.batches.some((b) => b.issueId === issue.id && ['awaiting-approval', 'approved', 'applying', 'verifying'].includes(b.status))) continue;
    let ids: string[] | undefined;
    if (en.types && !opts.ignoreSwitch) { const typeOf = (id: string): ResourceType => (state.products.some((x) => x.id === id) ? 'product' : state.collections.some((x) => x.id === id) ? 'collection' : state.articles.some((x) => x.id === id) ? 'article' : state.pages.some((x) => x.id === id) ? 'page' : 'store'); ids = r.affectedIds.filter((id) => en.types!.includes(typeOf(id))); if (!ids.length) continue; }
    out.push({ issueId: issue.id, ids, count: ids ? ids.length : r.affectedCount });
  }
  return out;
}
