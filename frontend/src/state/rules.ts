// Per-feature settings ("rules") for every sub-area, and the pure helpers that read them.
// No imports from generators or the store, so both can depend on this file.
import type { DemoState, AreaSettingsState, FeatureState, ResourceType } from './types';

export interface OptionDef { id: string; label: string; type: 'select' | 'switch'; choices?: [string, string][]; default: string | boolean; details?: string }
export interface FeatureDef {
  id: string; title: string; description: string; icon: string; on: boolean;
  /** Template rule: which resource type it writes, the variables on offer and the default order. */
  resource?: ResourceType; tokens?: string[]; template?: string[]; limit?: number;
  /** When on, open issues this rule covers are fixed with it (on Save, and after each audit in Autopilot). */
  prepares?: boolean;
  /** Issue checks that pass for as long as this feature is on. */
  resolves?: string[];
  /** Schema types: heading the type is listed under, the pages it is added to, and who outputs it today. */
  group?: string; where?: string; found?: string;
  options?: OptionDef[]; example?: string; action?: { label: string; toast: string };
}
/** How an area page is laid out: tabs (Issues, Settings) for areas with template rules, settings only, or everything on one page. */
export type AreaMode = 'tabs' | 'settings' | 'single';
export interface AreaConfig { layout: 'rows' | 'cards'; intro: string; features: FeatureDef[]; faq: [string, string][]; mode?: AreaMode }

const SEPS = ['|', '-', ':', ','];
const overwrite = (what: string): OptionDef => ({ id: 'overwrite', label: `Overwrite existing ${what}`, type: 'switch', default: false, details: `Off: only fill ${what} that are empty or flagged by the audit.` });
const len = (id: string, label: string, list: number[], def: number): OptionDef => ({ id, label, type: 'select', choices: list.map((n) => [String(n), `${n} characters`]), default: String(def) });
const writtenBy: OptionDef = { id: 'source', label: 'Written by', type: 'select', choices: [['rule', 'My template'], ['ai', 'AI rewrite']], default: 'rule' };
const tpl = (id: ResourceType, title: string, what: string, tokens: string[], template: string[], limit: number, extra: OptionDef[] = []): FeatureDef => ({ id, title, description: `Keep ${what} filled in automatically. Rankvora writes one whenever it is missing or flagged.`, icon: id === 'product' ? 'product' : id === 'collection' ? 'collection' : id === 'article' ? 'blog' : 'page', on: false, resource: id, tokens, template, limit, prepares: true, options: [...extra, overwrite(what.split(' ').slice(-1)[0])] });
const jsonld = (o: object) => JSON.stringify({ '@context': 'https://schema.org', ...o }, null, 2);
const freq: OptionDef = { id: 'frequency', label: 'Check frequency', type: 'select', choices: [['audit', 'With every audit'], ['daily', 'Daily'], ['weekly', 'Weekly']], default: 'audit' };
const sw = (id: string, label: string, def = true, details?: string): OptionDef => ({ id, label, type: 'switch', default: def, details });
const sel = (id: string, label: string, choices: [string, string][], def: string): OptionDef => ({ id, label, type: 'select', choices, default: def });
const STORE = 'Store-wide'; const CATALOG = 'Products and collections'; const CONTENT = 'Blog and pages';
const THEME = 'Your theme'; const NONE = 'Nothing yet';
const sc = (id: string, group: string, title: string, description: string, icon: string, where: string, found: string, on: boolean, example: object, options?: OptionDef[], resolves?: string[]): FeatureDef => ({ id, group, title, description, icon, where, found, on, options, resolves, example: jsonld(example) });

export const AREA_CONFIG: Record<string, AreaConfig> = {
  'title-tags': { layout: 'rows', mode: 'tabs', intro: 'How the meta title is written for each kind of page. Choose a template or let AI write it.', features: [
    tpl('product', 'Products', 'product meta titles', ['{{Product title}}', '{{Product type}}', '{{Material}}', '{{Product vendor}}', '{{Shop name}}'], ['{{Product title}}', '|', '{{Shop name}}'], 60, [writtenBy, len('max', 'Maximum length', [55, 60, 65], 60)]),
    tpl('collection', 'Collections', 'collection meta titles', ['{{Collection title}}', '{{Product count}}', '{{Shop name}}'], ['{{Collection title}}', '|', '{{Shop name}}'], 60, [writtenBy, len('max', 'Maximum length', [55, 60, 65], 60)]),
    tpl('article', 'Blog posts', 'article meta titles', ['{{Article title}}', '{{Blog name}}', '{{Shop name}}'], ['{{Article title}}', '|', '{{Shop name}}'], 60, [writtenBy, len('max', 'Maximum length', [55, 60, 65], 60)]),
    tpl('page', 'Pages', 'page meta titles', ['{{Page title}}', '{{Shop name}}'], ['{{Page title}}', '|', '{{Shop name}}'], 60, [writtenBy, len('max', 'Maximum length', [55, 60, 65], 60)]),
  ], faq: [['What makes a good meta title?', 'It names the page, then the brand, in under about 60 characters so search engines show it in full. Each page needs its own.'], ['Template or AI: which should I use?', 'A template gives every page the same predictable pattern. AI rewrite gives each page its own wording from the page’s facts. Both keep to your maximum length.'], ['How long until search results change?', 'Search engines pick up a new title the next time they crawl the page, usually within days.']] },
  'meta-descriptions': { layout: 'rows', mode: 'tabs', intro: 'How the meta description is written for each kind of page. Choose a template or let AI write it.', features: [
    tpl('product', 'Products', 'product meta descriptions', ['{{Smart summary}}', '{{Product title}}', '{{Product type}}', '{{Material}}', '{{Product description}}', '{{Shipping promise}}', '{{Shop name}}'], ['{{Smart summary}}'], 155, [writtenBy, len('max', 'Maximum length', [150, 155, 160], 155)]),
    tpl('collection', 'Collections', 'collection meta descriptions', ['{{Smart summary}}', '{{Collection title}}', '{{Product count}}', '{{Collection description}}', '{{Shop name}}'], ['{{Smart summary}}'], 155, [writtenBy, len('max', 'Maximum length', [150, 155, 160], 155)]),
    tpl('article', 'Blog posts', 'article meta descriptions', ['{{Smart summary}}', '{{Article title}}', '{{Article description}}', '{{Shop name}}'], ['{{Smart summary}}'], 155, [writtenBy, len('max', 'Maximum length', [150, 155, 160], 155)]),
    tpl('page', 'Pages', 'page meta descriptions', ['{{Smart summary}}', '{{Page title}}', '{{Shop name}}'], ['{{Smart summary}}'], 155, [writtenBy, len('max', 'Maximum length', [150, 155, 160], 155)]),
  ], faq: [['What does a meta description do?', 'It is the text under the title in a search result. It does not move rankings directly, but a specific description earns more clicks.'], ['What is “Smart summary”?', 'A description assembled from the page’s own facts: product type, material, options and your shipping policy. Nothing in it is invented.']] },
  'image-alt': { layout: 'rows', mode: 'tabs', intro: 'How alt text is written for images on each kind of page. Alt text always comes from these templates.', features: [
    tpl('product', 'Product images', 'product image alt text', ['{{Smart alt text}}', '{{Product title}}', '{{Product type}}', '{{Material}}', '{{Product vendor}}', '{{Shop name}}'], ['{{Smart alt text}}'], 125),
    tpl('collection', 'Collection images', 'collection image alt text', ['{{Collection title}}', '{{Shop name}}'], ['{{Collection title}}', '-', '{{Shop name}}'], 125),
    tpl('article', 'Blog post images', 'article image alt text', ['{{Article title}}', '{{Blog name}}', '{{Shop name}}'], ['{{Article title}}'], 125),
    tpl('page', 'Page images', 'page image alt text', ['{{Page title}}', '{{Shop name}}'], ['{{Page title}}', '-', '{{Shop name}}'], 125),
  ], faq: [['What is alt text?', 'A short description of an image. Screen readers read it aloud, and search engines use it to understand the picture.'], ['Why is there no AI option here?', 'Alt text should state plainly what the image shows. A template built from the page’s own title and material does that reliably for every image.']] },
  schema: { layout: 'rows', mode: 'settings', intro: 'Structured data Rankvora adds to your storefront.', features: [
    sc('organization', STORE, 'Organization', 'Your brand as an entity: name, logo, contact details and social profiles.', 'store', 'Home page', THEME, true, { '@type': 'Organization', name: 'Northline Home', url: 'https://northline.example', logo: 'https://northline.example/logo.png', sameAs: ['https://instagram.com/northlinehome'] }, [sel('profiles', 'Social profiles', [['none', 'None'], ['instagram', 'Instagram and Pinterest'], ['all', 'All linked profiles']], 'all'), sw('contact', 'Include customer service contact')]),
    sc('website', STORE, 'Website', 'The site name shown in search results, and your store search.', 'globe', 'Home page', THEME, true, { '@type': 'WebSite', name: 'Northline Home', url: 'https://northline.example', potentialAction: { '@type': 'SearchAction', target: 'https://northline.example/search?q={search_term_string}', 'query-input': 'required name=search_term_string' } }, [sw('search', 'Include store search')]),
    sc('breadcrumb', STORE, 'Breadcrumb', 'The path to a page, shown in place of the raw URL in search results.', 'arrow-right', 'Products, collections, blog posts and pages', NONE, false, { '@type': 'BreadcrumbList', itemListElement: [{ '@type': 'ListItem', position: 1, name: 'Dining', item: 'https://northline.example/collections/dining' }, { '@type': 'ListItem', position: 2, name: 'Hudson Oak Dining Table' }] }, [sel('pages', 'Add to', [['catalog', 'Products and collections'], ['all', 'Every page']], 'all')], ['schema-breadcrumb-missing']),
    sc('local-business', STORE, 'Local business', 'Address, opening hours and phone number for each showroom.', 'location', 'Home page and contact page', NONE, false, { '@type': 'FurnitureStore', name: 'Northline Home Brooklyn', telephone: '+1-212-555-0148', address: { '@type': 'PostalAddress', streetAddress: '214 Wythe Ave', addressLocality: 'Brooklyn', addressRegion: 'NY', postalCode: '11249' }, openingHours: 'Mo-Sa 10:00-18:00' }, [sel('locations', 'Locations', [['all', 'Manhattan and Brooklyn'], ['manhattan', 'Manhattan only'], ['brooklyn', 'Brooklyn only']], 'all'), sw('hours', 'Include opening hours')]),
    sc('product', CATALOG, 'Product', 'Price, availability, brand, SKU and images for rich product results and AI shopping answers.', 'product', 'Product pages', 'Your theme and a reviews app (two conflicting copies)', false, { '@type': 'Product', name: 'Hudson Oak Dining Table', sku: 'HUD-OAK-72', brand: { '@type': 'Brand', name: 'Northline Home' }, image: 'https://northline.example/cdn/hudson-oak.jpg', offers: { '@type': 'Offer', price: '1290.00', priceCurrency: 'USD', availability: 'https://schema.org/InStock', url: 'https://northline.example/products/hudson-oak-dining-table' } }, [sw('shipping', 'Include shipping details'), sw('returns', 'Include return policy'), sel('brand', 'Brand comes from', [['shop', 'Shop name'], ['vendor', 'Product vendor']], 'shop'), sel('ids', 'Identifiers', [['sku-gtin', 'SKU and GTIN (barcode)'], ['sku', 'SKU only']], 'sku-gtin')], ['offer-conflict']),
    sc('product-group', CATALOG, 'Product variants', 'Groups sizes and colours of one product so each variant can appear with its own price.', 'variant', 'Product pages with variants', NONE, false, { '@type': 'ProductGroup', name: 'Mercer Linen Sofa', productGroupID: 'MERCER-SOFA', variesBy: ['https://schema.org/color'], hasVariant: [{ '@type': 'Product', name: 'Mercer Linen Sofa, Oat', offers: { '@type': 'Offer', price: '1890.00', priceCurrency: 'USD' } }] }, [sel('varies', 'Variants differ by', [['auto', 'Detect from product options'], ['color', 'Colour'], ['size', 'Size']], 'auto')]),
    sc('reviews', CATALOG, 'Reviews and ratings', 'Star rating and review count under your product results.', 'star', 'Product pages with reviews', NONE, false, { '@type': 'Product', name: 'Hudson Oak Dining Table', aggregateRating: { '@type': 'AggregateRating', ratingValue: '4.8', reviewCount: '36' } }, [sel('source', 'Ratings come from', [['metafield', 'Review metafields'], ['app', 'Your reviews app']], 'metafield'), sel('min', 'Show ratings from', [['1', '1 review'], ['3', '3 reviews'], ['5', '5 reviews']], '1')], ['review-markup-missing']),
    sc('collection', CATALOG, 'Collection', 'Marks a collection page as a list of products, in the order shoppers see them.', 'collection', 'Collection pages', NONE, false, { '@type': 'CollectionPage', name: 'Dining', mainEntity: { '@type': 'ItemList', itemListElement: [{ '@type': 'ListItem', position: 1, url: 'https://northline.example/products/hudson-oak-dining-table' }] } }, [sel('items', 'Products listed', [['12', 'First 12'], ['24', 'First 24'], ['page', 'Everything on the page']], '24')]),
    sc('video', CATALOG, 'Video', 'Title, thumbnail and length for product videos, so they can appear in video results.', 'play', 'Product pages with a video', NONE, false, { '@type': 'VideoObject', name: 'Hudson Oak Dining Table: assembly', thumbnailUrl: 'https://northline.example/cdn/hudson-video.jpg', uploadDate: '2026-08-02', duration: 'PT1M45S' }),
    sc('article', CONTENT, 'Article', 'Headline, author, image and dates for every blog post.', 'blog', 'Blog posts', NONE, false, { '@type': 'BlogPosting', headline: 'Caring for oiled wood furniture', datePublished: '2026-09-14', dateModified: '2026-10-02', author: { '@type': 'Organization', name: 'Northline Home' } }, [sel('author', 'Author shown as', [['org', 'Your brand'], ['person', 'The post’s author']], 'org'), sw('modified', 'Include last updated date')], ['schema-article-missing']),
    sc('blog', CONTENT, 'Blog', 'Marks the blog index as a collection of posts.', 'text', 'Blog index pages', NONE, false, { '@type': 'Blog', name: 'Journal', url: 'https://northline.example/blogs/journal' }),
    sc('faq', CONTENT, 'FAQ', 'Questions and answers that are already written on a page.', 'question-circle', 'FAQ page and pages with a question list', NONE, false, { '@type': 'FAQPage', mainEntity: [{ '@type': 'Question', name: 'Do you deliver to Canada?', acceptedAnswer: { '@type': 'Answer', text: 'Yes, duties are calculated at checkout.' } }] }, [sel('source', 'Questions come from', [['page', 'FAQ page only'], ['products', 'FAQ page and product page accordions']], 'products')], ['faq-no-markup']),
    sc('howto', CONTENT, 'How-to', 'Steps, tools and time for guides such as care and assembly instructions.', 'list-numbered', 'Guides with numbered steps', NONE, false, { '@type': 'HowTo', name: 'Re-oil a walnut table', totalTime: 'PT30M', step: [{ '@type': 'HowToStep', text: 'Wipe the surface with a damp cloth and let it dry.' }] }),
    sc('about', CONTENT, 'About page', 'Marks your About page as the page that describes the business.', 'info', 'About page', NONE, false, { '@type': 'AboutPage', name: 'About Northline Home', url: 'https://northline.example/pages/about' }),
    sc('contact', CONTENT, 'Contact page', 'Marks your Contact page and the ways to reach you.', 'email', 'Contact page', NONE, false, { '@type': 'ContactPage', name: 'Contact', url: 'https://northline.example/pages/contact' }),
    sc('person', CONTENT, 'Author', 'Name, role and profile links for the people who write your blog posts.', 'person', 'Blog posts with a named author', NONE, false, { '@type': 'Person', name: 'Dana Whitfield', jobTitle: 'Head of Design', worksFor: { '@type': 'Organization', name: 'Northline Home' } }),
    sc('recipe', CONTENT, 'Recipe', 'Ingredients, time and steps. For stores that publish recipes.', 'list-bulleted', 'Blog posts tagged as recipes', NONE, false, { '@type': 'Recipe', name: 'Example recipe', recipeIngredient: ['2 cups flour'], totalTime: 'PT45M' }, [sel('tag', 'Recipe posts are tagged', [['recipe', 'recipe'], ['recipes', 'recipes']], 'recipe')]),
    sc('event', CONTENT, 'Event', 'Date, place and tickets. For stores that run workshops or pop-ups.', 'calendar', 'Pages tagged as events', NONE, false, { '@type': 'Event', name: 'Brooklyn showroom open evening', startDate: '2026-12-04T18:00', location: { '@type': 'Place', name: 'Northline Home Brooklyn' } }),
  ], faq: [['Does schema change how my pages look?', 'No. It is data in the page source that search engines and AI assistants read. Shoppers see nothing different.'], ['What happens to the schema my theme already has?', 'When you switch a type on, Rankvora outputs it and switches off the copy from your theme or other apps, so every page carries one clean version. Switch the type off and the theme’s copy comes back.'], ['Which types should I turn on?', 'Organization, Website, Breadcrumb and Product suit every store. Add Reviews, Article and FAQ once your pages show that content. Leave the rest off unless you publish that kind of page.']] },
  canonicals: { layout: 'rows', intro: 'How Rankvora keeps one address for each page.', features: [
    { id: 'self', title: 'Each page points to itself', description: 'Every page names its own URL as the canonical, so search engines index the right address.', icon: 'link', on: true },
    { id: 'filters', title: 'Filtered and sorted collections', description: 'Collection URLs with a filter or sort order point back to the plain collection instead of being indexed as separate pages.', icon: 'filter', on: false, resolves: ['filter-urls-indexable'], options: [sel('params', 'Tracking parameters (utm, fbclid)', [['strip', 'Ignore'], ['keep', 'Keep']], 'strip')] },
    { id: 'duplicates', title: 'Duplicate pages', description: 'When a “-1” copy of a product or page is found, unpublish the copy and redirect it to the original.', icon: 'duplicate', on: false, prepares: true },
  ], faq: [['What is a canonical URL?', 'The address you want search engines to treat as the real one when the same content can be reached at several URLs.'], ['What is a “-1” copy?', 'When a product or page is duplicated in Shopify, the copy gets the same handle with “-1” added. If both stay published, search engines see two identical pages.']] },
  'social-previews': { layout: 'rows', intro: 'What people see when a link to your store is shared on WhatsApp, Facebook, X or LinkedIn, or pasted into a chat.', features: [
    { id: 'og-tags', title: 'Share tags on every page', description: 'Add the title, description and image tags that social apps and chat apps read (Open Graph and X cards).', icon: 'share', on: false, resolves: ['og-tags-missing'], options: [sel('title', 'Share title uses', [['meta', 'The meta title'], ['page', 'The page title']], 'meta'), sel('card', 'Card size on X', [['large', 'Large image'], ['summary', 'Small image']], 'large')] },
    { id: 'fallback-image', title: 'Fallback share image', description: 'Pages that have no image of their own are shared with this image instead of a blank card.', icon: 'image', on: false, resolves: ['og-image-missing'], options: [sel('image', 'Use', [['logo', 'Store logo on a plain background'], ['product', 'Best-selling product image']], 'logo')] },
  ], faq: [['What is a social preview?', 'The card with an image, title and short text that appears when someone shares a link. Pages without share tags show a bare URL or a random image.']] },
  international: { layout: 'rows', intro: 'Signals that tell search engines which country and language each page is for.', features: [
    { id: 'hreflang', title: 'Language and country tags', description: 'Add hreflang tags to every page for each market you sell in, so shoppers land on the version for their country.', icon: 'globe', on: false, resolves: ['hreflang-missing'], options: [sel('default', 'Default market', [['us', 'United States'], ['ca', 'Canada']], 'us')] },
    { id: 'currency', title: 'Local currency in product data', description: 'Product structured data shows the price in the currency of the market the page is for.', icon: 'money', on: false, resolves: ['currency-mismatch'] },
  ], faq: [['What is hreflang?', 'A tag that links the versions of one page for different countries or languages. Without it, a Canadian shopper can be sent to the US page.']] },
  headings: { layout: 'rows', intro: 'Heading checks. Headings come from your theme, so Rankvora reports them and you fix them in the theme editor.', features: [
    { id: 'h1', title: 'One main heading per page', description: 'Flag pages with no H1 or more than one.', icon: 'text', on: true },
    { id: 'order', title: 'Heading order in blog posts', description: 'Flag posts that skip a level, for example H2 straight to H4.', icon: 'list-numbered', on: true },
  ], faq: [['Why can Rankvora not fix headings for me?', 'Headings are part of the theme template. The issue shows which template to edit and what to change.']] },
  'local-seo': { layout: 'rows', intro: 'Business listings for your showrooms. Listings live on other sites, so Rankvora checks them against your details.', features: [
    { id: 'monitor', title: 'Check listings against your details', description: 'Compare name, address and phone on Google, Apple Maps and Yelp with your store details.', icon: 'location', on: true, options: [sel('source', 'Correct details come from', [['shopify', 'Shopify locations'], ['onboarding', 'Details entered in Rankvora']], 'shopify'), sel('frequency', 'Check', [['weekly', 'Weekly'], ['monthly', 'Monthly']], 'weekly')] },
    { id: 'alerts', title: 'Alert me when a listing changes', description: 'Send a notification when a listing stops matching your details.', icon: 'notification', on: true },
  ], faq: [['Can Rankvora edit my Google listing?', 'No. It shows which listing differs and what to change. Connect Google Business Profile under Integrations to see your listing here.']] },
  'handles-redirects': { layout: 'rows', intro: 'Rules for URL handles and redirects.', features: [
    { id: 'auto-redirect', title: 'Redirect when a handle changes', description: 'Create a 301 from the old URL whenever a handle is edited.', icon: 'redo', on: true },
    { id: 'chains', title: 'Flatten redirect chains', description: 'Point every redirect straight at its final destination.', icon: 'arrow-right', on: false, prepares: true },
    { id: 'broken', title: 'Broken link redirects', description: 'Redirect a 404 URL when one close match exists.', icon: 'alert-triangle', on: false, prepares: true, options: [{ id: 'match', label: 'How close a match', type: 'select', choices: [['exact', 'Same handle, different folder'], ['close', 'Close match']], default: 'exact' }] },
  ], faq: [['Will redirects slow my store?', 'A single redirect costs a few milliseconds. Chains of several are what hurt, which is why Rankvora flattens them.']] },
  'sitemap-indexability': { layout: 'rows', intro: 'Crawling and indexing controls.', features: [
    { id: 'html-sitemap', title: 'HTML sitemap', description: 'A sitemap page shoppers and crawlers can browse.', icon: 'list-bulleted', on: true, options: [{ id: 'include', label: 'Include', type: 'select', choices: [['all', 'Products, collections, pages and articles'], ['no-articles', 'Everything except articles']], default: 'all' }], action: { label: 'Preview', toast: 'The sitemap preview opens your storefront in the live app.' } },
    { id: 'resubmit', title: 'Resubmit sitemap after changes', description: 'Tell Search Console when the XML sitemap changes.', icon: 'refresh', on: true },
    { id: 'noindex-guard', title: 'Noindex guard', description: 'Flag any published page that is set to noindex.', icon: 'lock', on: true },
    { id: 'instant', title: 'Instant indexing', description: 'Submit changed URLs through IndexNow as soon as a change is saved.', icon: 'bolt', on: false, action: { label: 'Submit now', toast: 'IndexNow submission is simulated in this preview.' } },
  ], faq: [['Why are some pages not indexed?', 'The usual causes are a noindex tag, a canonical pointing elsewhere, or a page that nothing links to.']] },
  'internal-links': { layout: 'rows', intro: 'Link monitoring and repair.', features: [
    { id: 'monitor', title: 'Monitor internal links', description: 'Follow every internal link and report the ones that return 404.', icon: 'link', on: true, options: [freq] },
    { id: 'fix-404', title: 'Repair broken links', description: 'Create a redirect for each broken internal link.', icon: 'wand', on: false, prepares: true },
    { id: 'orphans', title: 'Orphan page alerts', description: 'Tell me when a published page has no internal links pointing to it.', icon: 'notification', on: true },
  ], faq: [['What is an orphan page?', 'A page that no other page links to. Crawlers and shoppers can only reach it from the sitemap.']] },
  backlinks: { layout: 'rows', intro: 'Backlink monitoring.', features: [
    { id: 'monitor', title: 'Monitor backlinks', description: 'Record new and lost referring domains.', icon: 'globe', on: true, options: [{ id: 'frequency', label: 'Check frequency', type: 'select', choices: [['weekly', 'Weekly'], ['monthly', 'Monthly']], default: 'weekly' }] },
    { id: 'lost', title: 'Lost link alerts', description: 'Notify me when a referring domain stops linking.', icon: 'notification', on: true },
    { id: 'reclaim', title: 'Reclaim linked 404s', description: 'Create a redirect when another site links to a page that no longer exists.', icon: 'redo', on: false, prepares: true },
  ], faq: [['Can Rankvora build links for me?', 'No. It shows who links to you and recovers links that point at missing pages.']] },
  'image-optimization': { layout: 'rows', intro: 'How images are served.', features: [
    { id: 'resize', title: 'Resize oversized images', description: 'Request images at the size the theme displays them.', icon: 'image', on: false, prepares: true, options: [{ id: 'width', label: 'Largest width', type: 'select', choices: [['1600', '1600 px'], ['2000', '2000 px'], ['2400', '2400 px']], default: '2000' }] },
    { id: 'formats', title: 'Modern formats', description: 'Serve WebP or AVIF when the browser supports it.', icon: 'wand', on: true },
    { id: 'lazy', title: 'Lazy-load below the fold', description: 'Load images only as they come into view.', icon: 'view', on: true },
  ], faq: [['Will resizing lower image quality?', 'No. Images are requested at the size they are shown, so nothing visible is lost.']] },
  'app-script-bloat': { layout: 'rows', intro: 'App embeds and scripts.', features: [
    { id: 'unused', title: 'Flag unused app embeds', description: 'Report embeds whose code never runs on the storefront.', icon: 'app-extension', on: true, options: [{ id: 'days', label: 'Unused for', type: 'select', choices: [['14', '14 days'], ['30', '30 days'], ['60', '60 days']], default: '30' }] },
    { id: 'defer', title: 'Defer non-critical scripts', description: 'Load chat and popups after the page is usable.', icon: 'clock', on: false, prepares: true },
  ], faq: [['Can Rankvora remove an app for me?', 'No. It shows what each embed costs; you switch embeds off in the theme editor.']] },
  'theme-weight': { layout: 'rows', intro: 'Theme weight budgets.', features: [
    { id: 'budget', title: 'Page weight budget', description: 'Warn when a template grows past the budget.', icon: 'target', on: true, options: [{ id: 'size', label: 'Budget', type: 'select', choices: [['2', '2 MB'], ['3', '3 MB'], ['4', '4 MB']], default: '3' }] },
    { id: 'fonts', title: 'Font display swap', description: 'Show text immediately while web fonts load.', icon: 'text', on: true },
    { id: 'preload', title: 'Preload the main image', description: 'Add a preload hint for the largest image on each template.', icon: 'bolt', on: false, prepares: true },
  ], faq: [['What counts toward page weight?', 'Everything the browser downloads for the page: images, scripts, fonts, styles and the HTML itself.']] },
};
const GENERIC = (name: string): AreaConfig => ({ layout: 'rows', intro: `How Rankvora works on ${name.toLowerCase()}.`, features: [
  { id: 'auto', title: 'Fix automatically', description: 'Fix the issues listed below as soon as they are found.', icon: 'wand', on: false, prepares: true },
  { id: 'alerts', title: 'Alert me when this gets worse', description: 'Send a notification when the score for this area drops.', icon: 'notification', on: true, options: [{ id: 'drop', label: 'Alert on a drop of', type: 'select', choices: [['5', '5 points'], ['10', '10 points']], default: '5' }] },
], faq: [['When do these settings take effect?', 'When you press Save. If a rule you switched on covers pages that are flagged now, Rankvora tells you how many it will change before you confirm.']] });

export const areaConfig = (areaId: string, name = 'this area'): AreaConfig => AREA_CONFIG[areaId] ?? GENERIC(name);
export const areaMode = (areaId: string): AreaMode => AREA_CONFIG[areaId]?.mode ?? 'single';
export const SEPARATORS = SEPS;
/** Areas where a fix can be written by AI as well as by the saved template. */
export const AI_AREAS = ['title-tags', 'meta-descriptions'];
/** The setting that makes an issue check pass, when one exists. */
export function settingForIssue(issueId: string): { areaId: string; feature: FeatureDef } | null {
  for (const [areaId, cfg] of Object.entries(AREA_CONFIG)) { const feature = cfg.features.find((f) => f.resolves?.includes(issueId)); if (feature) return { areaId, feature }; }
  return null;
}

export type FeatureValue = Required<Pick<FeatureState, 'on' | 'template'>> & { options: Record<string, string | boolean> };
export function featureState(state: Pick<DemoState, 'areaSettings'>, areaId: string, f: FeatureDef): FeatureValue {
  const saved = state.areaSettings[areaId]?.features[f.id];
  const options = Object.fromEntries((f.options ?? []).map((o) => [o.id, saved?.options?.[o.id] ?? o.default]));
  return { on: saved?.on ?? f.on, template: saved?.template ?? f.template ?? [], options };
}
export const featureDefault = (f: FeatureDef): FeatureValue => ({ on: f.on, template: f.template ?? [], options: Object.fromEntries((f.options ?? []).map((o) => [o.id, o.default])) });
export const blankArea = (): AreaSettingsState => ({ features: {} });

/** Joins template parts into text: variables are replaced, separators keep natural spacing. */
export function renderTemplate(parts: string[], values: Record<string, string>, limit?: number): string {
  let out = parts.map((p) => (p.startsWith('{{') ? values[p] ?? '' : p)).filter(Boolean).join(' ').replace(/\s+([,:])/g, '$1').replace(/\s{2,}/g, ' ').replace(/^[|\-:,]\s*|\s*[|\-:,]$/g, '').trim();
  if (limit && out.length > limit) out = out.slice(0, limit - 1).replace(/\s\S*$/, '') + '…';
  return out;
}
/** Resource types whose rule is switched on in an area, or null when the area's rules are not per resource type. */
export function enabledTypes(state: Pick<DemoState, 'areaSettings'>, areaId: string, name?: string): { any: boolean; types: ResourceType[] | null } {
  const cfg = areaConfig(areaId, name); const prep = cfg.features.filter((f) => f.prepares);
  const on = prep.filter((f) => featureState(state, areaId, f).on);
  return { any: on.length > 0, types: prep.some((f) => f.resource) ? on.map((f) => f.resource!).filter(Boolean) : null };
}
