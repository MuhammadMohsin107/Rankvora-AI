import type { StoreState, IssueType, IssueResult, Severity, PillarId, ResourceType } from './types';
import { severityOrder } from './scoring';
import { words, subjectsCovered } from '../lib/textFacts';

export interface Finding { issue: IssueType; result: IssueResult; severity: Severity }

export function findings(state: StoreState, opts: { pillar?: PillarId; open?: boolean; subArea?: string } = {}): Finding[] {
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
export const openFindings = (state: StoreState, pillar?: PillarId) => findings(state, { pillar, open: true });
export const runningWork = (state: StoreState) => [
  ...state.scans.filter((s) => s.status === 'running').map((s) => ({ id: s.id, kind: 'scan' as const, title: `Audit ${s.id}`, status: 'running', href: `/dashboard/audits/${s.id}` })),
  ...state.batches.filter((b) => b.status === 'applying' || b.status === 'verifying').map((b) => ({ id: b.id, kind: 'batch' as const, title: b.title, status: b.status, href: `/content/history/${b.id}` })),
];
export const recentlyVerified = (state: StoreState, n = 5) => state.batches.filter((b) => b.status === 'verified' && b.kind === 'change').sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, n);
export const lastCompleteScan = (state: StoreState) => state.scans.find((s) => s.status === 'complete' || s.status === 'partial') ?? null;

export function resourceHref(type: ResourceType, id: string): string {
  if (type === 'product') return `/content/products/${id}`;
  if (type === 'collection') return `/content/collections/${id}`;
  if (type === 'page') return `/content/pages/${id}`;
  if (type === 'article') return `/content/articles/${id}`;
  if (type === 'template') return '/speed';
  return '/seo';
}

export function nextScanAt(state: StoreState): string | null {
  const s = state.schedule;
  // A connected store: the server's own answer. It knows whether scheduled audits run at all, the store's
  // timezone and preferred hour, and when the last audit ran. Null = off, or not known yet; never a guess.
  return s.enabled ? s.nextScanAt ?? null : null;
}

/** Per-resource checks: every issue type that applies to the resource type, with pass/fail from the current results. */
export interface ResourceCheck { issue: IssueType; status: 'pass' | 'fail' | 'unknown'; severity: Severity; group: string; detail: string; }
const groupOf: Record<string, string> = { 'product-descriptions': 'Basic information', 'copy-uniqueness': 'Basic information', 'collection-descriptions': 'Basic information', 'blog-freshness': 'Basic information', 'title-tags': 'Search engine listing', 'meta-descriptions': 'Search engine listing', canonicals: 'Search engine listing', 'sitemap-indexability': 'Search engine listing', 'media-richness': 'Media', 'image-alt': 'Media', 'image-optimization': 'Media', schema: 'AI visibility & structured data', 'agentic-attributes': 'AI visibility & structured data', 'catalog-feed': 'AI visibility & structured data', 'answerable-qa': 'AI visibility & structured data', metafields: 'AI visibility & structured data' };

export function resourceChecks(state: StoreState, type: ResourceType, id: string): ResourceCheck[] {
  const applies = (t: IssueType) => t.resourceType === type || (t.resourceType === 'page' && ['product', 'collection', 'page', 'article'].includes(type) && t.id === 'meta-missing') || (t.id === 'dup-handles' && (type === 'product' || type === 'page'));
  const out: ResourceCheck[] = [];
  for (const issue of state.issueTypes.filter(applies)) {
    const r = state.results.find((x) => x.issueId === issue.id); if (!r) continue;
    // A finding the server counted but did not list by resource cannot say whether THIS resource is one of them:
    // that is unknown, never a pass.
    const unlisted = r.status === 'open' && r.affectedCount > 0 && r.affectedIds.length === 0;
    const status: ResourceCheck['status'] = r.status === 'unknown' || unlisted ? 'unknown' : r.affectedIds.includes(id) ? 'fail' : 'pass';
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
