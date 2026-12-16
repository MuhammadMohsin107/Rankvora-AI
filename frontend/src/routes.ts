// Shared route manifest: preview host navigation, in-page tabs and (embedded) s-app-nav links.
import { isAreaVisible } from './config/modules';
export type SectionId = 'onboarding' | 'dashboard' | 'seo' | 'keywords' | 'studio' | 'content' | 'speed' | 'ai' | 'integrations' | 'billing' | 'support';
export interface TabRoute { id: string; label: string }
export const PRIMARY_NAV: { id: SectionId; title: string; path: string }[] = [
  { id: 'onboarding', title: 'Onboarding', path: '/onboarding' },
  { id: 'dashboard', title: 'Dashboard', path: '/dashboard' },
  { id: 'seo', title: 'SEO', path: '/seo' },
  { id: 'keywords', title: 'Keyword Research', path: '/keywords' },
  { id: 'studio', title: 'AI Content Studio', path: '/studio' },
  { id: 'content', title: 'Content Optimization', path: '/content' },
  { id: 'speed', title: 'Speed', path: '/speed' },
  { id: 'ai', title: 'AI Discovery', path: '/ai' },
  { id: 'integrations', title: 'Integrations', path: '/integrations' },
  { id: 'billing', title: 'Billing', path: '/billing' },
  { id: 'support', title: 'Support', path: '/support' },
];
export const SECTION_TABS: Record<SectionId, TabRoute[]> = {
  onboarding: [{ id: 'store', label: 'Your store' }, { id: 'goals', label: 'Goal and keywords' }, { id: 'competitors', label: 'Competitors' }, { id: 'ai', label: 'AI search' }, { id: 'finish', label: 'Finish' }],
  dashboard: [],
  seo: [{ id: 'title-tags', label: 'Meta title' }, { id: 'meta-descriptions', label: 'Meta description' }, { id: 'schema', label: 'Schema' }, { id: 'image-alt', label: 'Image alt text' }, { id: 'canonicals', label: 'Duplicates & canonicals' }, { id: 'handles-redirects', label: 'Handles & redirects' }, { id: 'sitemap-indexability', label: 'Sitemaps & indexability' }, { id: 'internal-links', label: 'Internal links & 404' }, { id: 'backlinks', label: 'Backlinks' }, { id: 'headings', label: 'Headings & structure' }, { id: 'social-previews', label: 'Social previews' }, { id: 'international', label: 'International' }, { id: 'local-seo', label: 'Local SEO' }],
  keywords: [{ id: 'tracker', label: 'Keyword Rank Tracker' }, { id: 'mapping', label: 'Keyword Mapping' }, { id: 'suggestions', label: 'Keyword Suggestions' }, { id: 'competitors', label: 'Competitor Analysis' }, { id: 'gsc', label: 'GSC Data Analysis' }],
  studio: [{ id: 'articles', label: 'Articles' }, { id: 'planner', label: 'Find keywords' }, { id: 'generator', label: 'Write article' }, { id: 'automation', label: 'Automation' }, { id: 'calendar', label: 'Calendar' }],
  content: [{ id: 'home', label: 'Home' }, { id: 'products', label: 'Products' }, { id: 'collections', label: 'Collections' }, { id: 'articles', label: 'Articles' }, { id: 'pages', label: 'Pages' }],
  speed: [{ id: 'image-optimization', label: 'Image optimization' }, { id: 'app-script-bloat', label: 'Apps & script load' }, { id: 'theme-weight', label: 'Theme weight' }, { id: 'mobile-usability', label: 'Mobile usability' }].filter((tab) => isAreaVisible(tab.id)),
  ai: [{ id: 'overview', label: 'Overview' }, { id: 'visibility', label: 'AI visibility' }, { id: 'questions', label: 'Questions & answers' }, { id: 'mentions', label: 'Brand mentions' }, { id: 'products', label: 'Product data' }, { id: 'crawlers', label: 'Crawler access' }],
  integrations: [{ id: 'gsc', label: 'Google Search Console' }, { id: 'ga4', label: 'Google Analytics' }, { id: 'gmc', label: 'Google Merchant Center' }, { id: 'gbp', label: 'Google Business Profile' }, { id: 'bing', label: 'Bing Webmaster Tools' }, { id: 'clarity', label: 'Microsoft Clarity' }, { id: 'shopify', label: 'Shopify' }, { id: 'psi', label: 'PageSpeed Insights' }, { id: 'ai', label: 'AI assistants' }, { id: 'kw', label: 'Keyword and backlink data' }],
  billing: [], support: [],
};
/** Where a sub-area lives: a tab in SEO or Speed, otherwise its own area page. */
export function areaHref(areaId: string, _pillar?: string): string {
  if (SECTION_TABS.seo.some((t) => t.id === areaId)) return `/seo/${areaId}`;
  if (SECTION_TABS.speed.some((t) => t.id === areaId)) return `/speed/${areaId}`;
  return `/area/${areaId}`;
}
export const pillarHref = (pillar: string) => ({ seo: '/seo', content: '/content', speed: '/speed', ai: '/ai' }[pillar] ?? '/dashboard');
export function sectionForPath(pathname: string): SectionId {
  const first = pathname.split('/')[1] as SectionId;
  return PRIMARY_NAV.some((p) => p.id === first) ? first : 'dashboard';
}
