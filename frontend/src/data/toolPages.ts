/**
 * ─── The app's tool pages ────────────────────────────────────────────
 * Pages that are not a pillar or a catalog list. The sidebar, the Shopify admin navigation,
 * breadcrumbs and search all read this one list, so they cannot disagree about what exists.
 */
export interface ToolPage {
  to: string;
  label: string;
  detail: string;
  keywords: string[];
}

export const TOOL_PAGES: ToolPage[] = [
  { to: '/fix-center', label: 'Fix Center', detail: 'Every issue, its status, and the fixes applied to your store', keywords: ['fix', 'issues', 'resolve', 'ignore', 'history', 'undo'] },
  { to: '/ai-visibility', label: 'AI visibility', detail: 'What AI assistants say when shoppers ask about what you sell', keywords: ['ai', 'chatgpt', 'prompt', 'sentiment', 'fan-out', 'mentions'] },
  { to: '/content-studio', label: 'Content studio', detail: 'Draft blog posts, pages and descriptions, then publish them', keywords: ['blog', 'write', 'faq', 'page', 'description', 'draft'] },
  { to: '/product-readiness', label: 'Product readiness', detail: 'What AI shopping needs from each product, and a product data file', keywords: ['feed', 'catalog', 'gtin', 'barcode', 'faq', 'q&a', 'shopping', 'missing'] },
  { to: '/research', label: 'Research', detail: 'Search queries, tracked keywords and competitors', keywords: ['keyword', 'competitor', 'rank', 'search console'] },
  { to: '/index-coverage', label: 'Index coverage', detail: 'Which of your pages Google has indexed, and why the others are not', keywords: ['google', 'indexed', 'indexing', 'sitemap', 'url inspection', 'search console'] },
  { to: '/publishing', label: 'Publishing', detail: 'IndexNow, llms.txt, agents.md and schema on your storefront', keywords: ['indexnow', 'llms', 'agents', 'schema', 'json-ld', 'publish'] },
  { to: '/reports', label: 'Reports', detail: 'Compare analyses and export them', keywords: ['report', 'export', 'csv', 'pdf', 'compare'] },
  { to: '/notifications', label: 'Notifications', detail: 'What changed in your store, and which alerts you get', keywords: ['alerts', 'bell', 'weekly summary', 'preferences'] },
];
