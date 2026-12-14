// Where each piece of data comes from, in the words shown to the merchant at the foot of a card.
export const SRC = {
  shopify: 'Shopify',
  crawl: 'Rankvora’s crawl of your storefront',
  audit: 'Rankvora audit: Shopify data and a crawl of your storefront',
  score: 'Calculated by Rankvora from your last audit',
  pageScore: 'Calculated by Rankvora from this page’s content in Shopify',
  gsc: 'Google Search Console',
  ga4: 'Google Analytics',
  psi: 'PageSpeed Insights',
  bing: 'Bing Webmaster Tools',
  indexnow: 'IndexNow (Bing and other search engines)',
  gmc: 'Google Merchant Center',
  gbp: 'Google Business Profile',
  clarity: 'Microsoft Clarity',
  keywords: 'Keyword data (included with Rankvora)',
  links: 'Backlink data (included with Rankvora)',
  ai: 'AI assistants: ChatGPT, Gemini, Perplexity and Claude',
  mentions: 'Brand mention monitoring (included with Rankvora)',
  robots: 'Your storefront’s robots.txt',
  requests: 'Requests to your storefront, grouped by crawler',
  liveTest: 'A live request from Rankvora to your storefront',
  activity: 'Your activity in Rankvora',
} as const;

const AREA: Record<string, string> = {
  'title-tags': SRC.shopify, 'meta-descriptions': SRC.shopify, 'image-alt': SRC.shopify,
  canonicals: SRC.crawl, headings: SRC.crawl, 'social-previews': SRC.crawl, international: SRC.crawl, 'internal-links': SRC.crawl,
  'handles-redirects': `${SRC.shopify} redirects and ${SRC.crawl}`, 'sitemap-indexability': `${SRC.crawl} and ${SRC.gsc}`, backlinks: SRC.links, 'local-seo': `${SRC.gbp} and public listings`,
  'product-descriptions': SRC.shopify, 'collection-descriptions': SRC.shopify, metafields: SRC.shopify, 'copy-uniqueness': SRC.shopify, 'blog-freshness': SRC.shopify, 'media-richness': SRC.shopify, availability: SRC.shopify, 'reviews-trust': `${SRC.shopify} review data and ${SRC.crawl}`,
  'core-web-vitals': `${SRC.psi}: lab test and real-visitor data`, 'image-optimization': SRC.psi, 'theme-weight': SRC.psi, 'app-script-bloat': `${SRC.psi} and your Shopify theme`, 'mobile-usability': 'Rankvora’s mobile test of your storefront',
  'agents-llms': `${SRC.robots} and AI files`, 'agentic-attributes': SRC.shopify, 'catalog-feed': SRC.shopify, 'answerable-qa': `${SRC.shopify} content and ${SRC.crawl}`,
  'realtime-indexing': `${SRC.indexnow} and ${SRC.gsc}`, indexnow: SRC.indexnow, 'prompt-tracking': SRC.ai, 'brand-mentions': SRC.mentions,
};
/** Source of an audited area's numbers and rows. */
export const areaSource = (areaId: string): string => AREA[areaId] ?? SRC.audit;
