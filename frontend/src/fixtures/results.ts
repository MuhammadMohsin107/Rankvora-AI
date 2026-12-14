import type { IssueType, IssueResult, Product, Collection, InfoPage, Article } from '../state/types';
import { daysAgo } from './util';

export const words = (s: string) => (s.trim() ? s.trim().split(/\s+/).length : 0);
export const subjects = [/\bwide\b|\bmeasures\b|\bin wide\b|\bdimensions?\b/, /\bwash|\bwipe|\bcare\b/, /\bships?\b|\bshipping\b|\bdeliver/, /\bwarranty\b|\breturns?\b/, /\bmade in\b|\bmade by\b|\bworkshop\b/, /\bseats\b|\bfits\b|\bsuits\b/];
export const subjectsCovered = (d: string) => subjects.filter((re) => re.test(d.toLowerCase())).length;

export interface Catalog { products: Product[]; collections: Collection[]; pages: InfoPage[]; articles: Article[]; qa?: { question: string; answer: string }[] }

/** Affected resource ids per issue type, derived from the catalogue so counts stay consistent everywhere. */
export function affectedFor(id: string, c: Catalog): string[] {
  const { products, collections, pages, articles } = c;
  const active = products.filter((p) => p.status === 'active');
  switch (id) {
    case 'meta-missing': return [...active.filter((p) => !p.seoDescription).map((p) => p.id), ...collections.filter((x) => !x.seoDescription).map((x) => x.id), ...pages.filter((x) => !x.seoDescription).map((x) => x.id), ...articles.filter((a) => a.status === 'published' && !a.seoDescription).map((a) => a.id)];
    case 'title-duplicate': { const counts = new Map<string, number>(); products.forEach((p) => counts.set(p.seoTitle, (counts.get(p.seoTitle) ?? 0) + 1)); return products.filter((p) => (counts.get(p.seoTitle) ?? 0) > 1).map((p) => p.id); }
    case 'title-long': return products.filter((p) => p.seoTitle.length > 60).map((p) => p.id);
    case 'title-short': return products.filter((p) => p.seoTitle.length < 30).map((p) => p.id);
    case 'alt-missing': return products.filter((p) => !p.imageAlt && p.imageCount > 0).map((p) => p.id);
    case 'dup-handles': return [...products.filter((p) => /-1$/.test(p.handle)).map((p) => p.id), ...pages.filter((p) => /-1$/.test(p.handle)).map((p) => p.id)];
    case 'canonical-404': return ['outdoor', 'made-in-usa'];
    case 'noindex': return ['small-spaces', 'outdoor', 'new-arrivals'];
    case 'sitemap-stale': return Array.from({ length: 14 }, (_, i) => `retired-${i + 1}`);
    case 'internal-404': return ['pg-faq', 'pg-care', 'a02', 'a05', 'a09', 'a12', 'living-room', 'textiles', 'pg-about'];
    case 'offer-conflict': return products.filter((_, i) => i % 10 === 7).map((p) => p.id);
    case 'redirect-chains': return ['chain-1', 'chain-2', 'chain-3', 'chain-4'];
    case 'backlink-404': return ['woodworking-journal.test', 'home-finishes-blog.test', 'interiors-roundup.test', 'care-and-repair.test', 'sunday-reads.test', 'deal-aggregator.test'];
    case 'h1-missing': return ['pg-trade', 'pg-care', 'pg-contact', 'small-spaces', 'outdoor', 'made-in-usa'];
    case 'h1-multiple': return ['tpl-collection'];
    case 'heading-order': return articles.filter((a, i) => a.status === 'published' && i % 6 === 2).map((a) => a.id);
    case 'og-image-missing': return [...articles.filter((a, i) => a.status === 'published' && i % 3 === 1).map((a) => a.id), ...pages.slice(0, 5).map((x) => x.id)];
    case 'og-tags-missing': return collections.filter((_, i) => i % 3 === 0).map((x) => x.id);
    case 'hreflang-missing': return Array.from({ length: 9 }, (_, i) => `ca-page-${i + 1}`);
    case 'currency-mismatch': return Array.from({ length: 4 }, (_, i) => `ca-product-${i + 1}`);
    case 'nap-inconsistent': return ['Apple Maps: Brooklyn', 'Yelp: Manhattan'];
    case 'gbp-missing': return ['Google Business Profile: Brooklyn'];
    case 'mixed-content': return ['pg-about', 'pg-care', 'a03', 'a11'];
    case 'js-only-content': return ['tpl-product'];
    case 'orphan-pages': return [...products.filter((_, i) => i % 40 === 13).map((p) => p.id), 'pg-trade'];
    case 'schema-article-missing': return articles.filter((a) => a.status === 'published').map((a) => a.id);
    case 'schema-breadcrumb-missing': return collections.filter((_, i) => i % 4 === 1).map((x) => x.id);
    case 'title-default-other': return [...collections.filter((x) => !/\|/.test(x.seoTitle)).map((x) => x.id), ...articles.filter((a) => a.status === 'published' && !/\|/.test(a.seoTitle)).map((a) => a.id)].slice(0, 14);
    case 'alt-missing-other': return [...collections.filter((x) => !x.imageAlt).map((x) => x.id), ...articles.filter((a) => a.status === 'published' && !a.imageAlt).map((a) => a.id), ...pages.filter((x) => x.imageAlt === '').map((x) => x.id)];
    case 'image-filenames': return products.filter((p, i) => p.imageCount > 0 && i % 9 === 4).map((p) => p.id);
    case 'toxic-links': return ['deal-aggregator.test', 'free-links-4u.test', 'seo-directory-hub.test', 'cheap-furniture-links.test'];
    case 'anchor-generic': return Array.from({ length: 38 }, (_, i) => `generic-anchor-${i + 1}`);
    case 'filter-urls-indexable': return collections.filter((_, i) => i % 3 !== 2).map((x) => x.id);
    case 'no-reviews': return active.filter((_, i) => i % 5 < 2).map((p) => p.id);
    case 'review-markup-missing': return active.filter((_, i) => i % 5 === 3).map((p) => p.id).slice(0, 30);
    case 'policy-incomplete': return ['pg-returns', 'pg-shipping'];
    case 'trust-pages': return ['pg-about', 'pg-contact'];
    case 'oos-no-path': return active.filter((p) => p.inventory === 0).map((p) => p.id).concat(active.filter((_, i) => i % 34 === 21).map((p) => p.id));
    case 'discontinued-404': return ['/products/hudson-oak-table-72', '/products/mercer-loveseat-v1', '/products/cove-lamp-2019', '/products/ridge-shelf-narrow', '/products/harbor-throw-xl'];
    case 'inp-slow': return ['tpl-product'];
    case 'cls-high': return [];
    case 'tap-targets': return ['tpl-collection', 'tpl-product'];
    case 'small-text': return ['tpl-product'];
    case 'questions-unanswered': if (c.qa) return c.qa.filter((q) => !q.answer.trim()).map((q) => q.question);
      return ['Does Northline Home deliver to Canada?', 'What ceramic table lamp works with a dimmer?', 'Which walnut bookshelf is sturdiest for heavy books?'];
    case 'faq-no-markup': return ['pg-faq', 'pg-care', 'pg-shipping'];
    case 'answer-buried': return articles.filter((a, i) => a.status === 'published' && i % 4 === 3).map((a) => a.id);
    case 'few-mentions': return ['oakandlinen.test', 'hearthfurniture.test'];
    case 'unlinked-mentions': return ['apartment-therapy-like.test', 'design-roundup.test', 'reddit-thread-furniture', 'brooklyn-makers-list.test', 'sunday-reads.test', 'slow-home-podcast.test', 'nyc-gift-guide.test'];
    case 'facts-wrong-in-answers': return ['Perplexity: Hudson table width', 'Gemini: returns window'];
    case 'no-images': return products.filter((p) => p.imageCount === 0).map((p) => p.id);
    case 'no-description': return products.filter((p) => !p.description).map((p) => p.id);
    case 'thin-description': return products.filter((p) => p.description && words(p.description) < 40).map((p) => p.id);
    case 'near-identical': return products.filter((p) => /built for daily use\. Finished by hand/.test(p.description)).map((p) => p.id);
    case 'collection-no-desc': return collections.filter((x) => !x.description).map((x) => x.id);
    case 'collection-thin': return collections.filter((x) => x.description && words(x.description) < 20).map((x) => x.id);
    case 'metafields-coverage': return ['specs.care', 'specs.origin', 'specs.warranty', 'specs.assembly', 'specs.weight', 'specs.capacity', 'specs.seat_height', 'specs.cover_fabric', 'specs.bulb', 'specs.fringe', 'specs.pile_height', 'specs.load'];
    case 'thin-gallery': return products.filter((p) => p.imageCount > 0 && p.imageCount < 3).map((p) => p.id);
    case 'articles-stale': return articles.filter((a) => a.status === 'published' && a.publishedAt && (Date.now() - new Date(a.publishedAt).getTime()) / 86400000 >= 90).map((a) => a.id);
    case 'lcp-slow': return ['tpl-home', 'tpl-product', 'tpl-collection'];
    case 'app-embeds': return ['Currency converter', 'Reviews widget', 'Legacy slider', 'Chat bubble', 'Back-in-stock popup'];
    case 'large-images': return products.filter((_, i) => [4, 19, 61, 88, 140].includes(i)).map((p) => p.id);
    case 'heavy-scripts': return ['reviews.js (142 KB)', 'currency-converter.js (180 KB)', 'legacy-slider.js (104 KB)'];
    case 'heavy-css': return ['theme.css (131 KB)'];
    case 'no-gtin': return products.filter((p) => !p.gtin).map((p) => p.id);
    case 'no-category': return products.filter((p) => !p.category).map((p) => p.id);
    case 'answers-nothing': return products.filter((p) => words(p.description) >= 40 && !/built for daily use\. Finished by hand/.test(p.description) && subjectsCovered(p.description) < 2).map((p) => p.id);
    case 'llms-missing': return ['llms.txt', 'agents.md'];
    case 'crawler-blocked': return [];
    case 'agent-blocked-variants': return products.filter((p) => p.variants.length > 1 && p.variants.every((v) => v.title === 'Standard')).map((p) => p.id).concat(products.filter((_, i) => i % 50 === 9).map((p) => p.id));
    default: return [];
  }
}

const observed: Record<string, (n: number) => string> = {
  'meta-missing': (n) => `${n} pages have no meta description. Search engines are generating snippets from the first paragraph of page copy.`,
  'canonical-404': () => 'Two collections carry a canonical tag pointing at /collections/all-furniture, which returns 404 (checked twice, 6 hours apart).',
  noindex: () => 'Three published collections include <meta name="robots" content="noindex"> from a theme setting and are linked from the main navigation.',
  'sitemap-stale': () => 'sitemap.xml returned 200 and lists 299 URLs; 14 of them return 404 when fetched.',
  'internal-404': () => 'Crawled 285 URLs and followed 3,412 internal links; 14 returned 404 on 9 pages.',
  'offer-conflict': (n) => `${n} products emit two Offer objects (theme and reviews app) whose prices differ by the compare-at amount.`,
  'lcp-slow': () => 'Mobile lab LCP: product 4.6 s, home 4.1 s, collection 3.3 s (median of 3 runs). LCP element is the hero image served 3–6× larger than displayed.',
  'app-embeds': () => 'Theme settings list 5 enabled app embeds; network trace shows all 5 scripts (612 KB) on every template.',
  'llms-missing': () => 'GET /llms.txt and GET /agents.md both returned 404 from the storefront root.',
  'crawler-blocked': () => 'robots.txt allows all 12 selected crawlers on /products/ and /collections/.',
};

export function buildResults(issueTypes: IssueType[], c: Catalog, measuredAreas: Set<string>, now = daysAgo(1)): IssueResult[] {
  return issueTypes.map((it) => {
    const ids = affectedFor(it.id, c);
    const unknown = !measuredAreas.has(it.subArea);
    const open = ids.length > 0 && !unknown;
    const n = ids.length;
    return {
      issueId: it.id, status: unknown ? 'unknown' : open ? 'open' : 'passed', affectedIds: unknown ? [] : ids, affectedCount: unknown ? 0 : n,
      observed: unknown ? 'Not assessed in the last audit.' : open ? (observed[it.id]?.(n) ?? it.summary.replace('{n}', String(n)).replace('{m}', String(Math.min(9, n)))) : `Checked on the last audit: no ${it.unit} affected.`,
      expected: it.why,
      evidence: unknown ? [] : open ? [`Found on the audit of ${now.slice(0, 10)}: ${n} ${it.unit} affected.`, 'Evidence rows list every affected resource with the value read from Shopify.', ...(it.supportedAction === 'none' ? ['Rankvora cannot change this in the store; what to change is described in the recommendation and it is re-measured on every audit.'] : ['A prepared change is available; nothing is written until it is approved and verified.'])] : [`Assessed on ${now.slice(0, 10)}.`],
      findingStatus: open ? 'open' : 'resolved', fixAvailable: open && it.supportedAction !== 'none', lastAssessedAt: unknown ? null : now,
    };
  });
}
