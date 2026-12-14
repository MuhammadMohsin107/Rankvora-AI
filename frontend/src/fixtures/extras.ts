import type { BacklinkSnapshot, ClarityData, SearchQuery, SupportTicket, ContentPlan, ArticleTopic, HistoryEntry, Product, Collection, InfoPage, Article, QaItem } from '../state/types';
import { daysAgo, isoDate, rng } from './util';

export const backlinksFixture: BacklinkSnapshot = {
  source: 'Fictional Link Index (demo data, not a Google metric)', observedAt: daysAgo(2), referringDomains: 212, totalLinks: 1480, newDomains: 9, lostDomains: 3,
  history: Array.from({ length: 12 }, (_, i) => ({ date: isoDate(daysAgo((11 - i) * 7)), referringDomains: 178 + i * 3 + (i > 8 ? 2 : 0) })),
  domains: [
    { domain: 'brooklyn-design-weekly.test', firstSeen: daysAgo(4), lastSeen: daysAgo(2), links: 2, targetUrl: '/collections/living-room', targetStatus: 200, change: 'new', anchor: 'Northline Home' },
    { domain: 'apartment-living-guide.test', firstSeen: daysAgo(6), lastSeen: daysAgo(2), links: 1, targetUrl: '/collections/small-spaces', targetStatus: 200, change: 'new', anchor: 'compact oak tables' },
    { domain: 'nyc-home-tours.test', firstSeen: daysAgo(9), lastSeen: daysAgo(2), links: 3, targetUrl: '/products/mercer-linen-sofa', targetStatus: 200, change: 'new', anchor: 'Mercer linen sofa' },
    { domain: 'woodworking-journal.test', firstSeen: daysAgo(210), lastSeen: daysAgo(2), links: 4, targetUrl: '/products/hudson-oak-table-72', targetStatus: 404, change: 'stable', anchor: 'Hudson oak table' },
    { domain: 'home-finishes-blog.test', firstSeen: daysAgo(400), lastSeen: daysAgo(2), links: 1, targetUrl: '/products/hudson-oak-table-72', targetStatus: 404, change: 'stable', anchor: 'this oak table' },
    { domain: 'interiors-roundup.test', firstSeen: daysAgo(380), lastSeen: daysAgo(2), links: 1, targetUrl: '/products/hudson-oak-table-72', targetStatus: 404, change: 'stable', anchor: 'Northline' },
    { domain: 'care-and-repair.test', firstSeen: daysAgo(600), lastSeen: daysAgo(2), links: 2, targetUrl: '/blogs/journal/oak-care-2019', targetStatus: 404, change: 'stable', anchor: 'oiling oak furniture' },
    { domain: 'sunday-reads.test', firstSeen: daysAgo(500), lastSeen: daysAgo(2), links: 1, targetUrl: '/blogs/journal/oak-care-2019', targetStatus: 404, change: 'stable', anchor: 'care guide' },
    { domain: 'deal-aggregator.test', firstSeen: daysAgo(300), lastSeen: daysAgo(2), links: 1, targetUrl: '/collections/winter-sale', targetStatus: 404, change: 'stable', anchor: 'winter sale' },
    { domain: 'design-forum.test', firstSeen: daysAgo(120), lastSeen: daysAgo(40), links: 2, targetUrl: '/', targetStatus: 200, change: 'lost', anchor: 'northline.example' },
    { domain: 'local-news-bk.test', firstSeen: daysAgo(90), lastSeen: daysAgo(35), links: 1, targetUrl: '/pages/about', targetStatus: 200, change: 'lost', anchor: 'Brooklyn furniture maker' },
    { domain: 'student-housing-tips.test', firstSeen: daysAgo(80), lastSeen: daysAgo(31), links: 1, targetUrl: '/collections/small-spaces', targetStatus: 200, change: 'lost', anchor: 'small-space furniture' },
    { domain: 'architects-digest-like.test', firstSeen: daysAgo(700), lastSeen: daysAgo(2), links: 6, targetUrl: '/', targetStatus: 200, change: 'stable', anchor: 'Northline Home' },
    { domain: 'made-in-america-list.test', firstSeen: daysAgo(650), lastSeen: daysAgo(2), links: 2, targetUrl: '/collections/made-in-usa', targetStatus: 200, change: 'stable', anchor: 'American-made furniture' },
  ],
  landingPageProblems: [
    { url: '/products/hudson-oak-table-72', status: 404, linkingDomains: 3, suggestion: 'Redirect to /products/hudson-oak-dining-table' },
    { url: '/blogs/journal/oak-care-2019', status: 404, linkingDomains: 2, suggestion: 'Redirect to /blogs/journal/caring-for-oiled-wood-furniture' },
    { url: '/collections/winter-sale', status: 404, linkingDomains: 1, suggestion: 'Redirect to /collections/sale' },
  ],
};

export function buildClarity(): ClarityData {
  const r = rng(77);
  return {
    daily: Array.from({ length: 28 }, (_, i) => { const sessions = Math.round(620 + r() * 160 + i * 4); return { date: isoDate(daysAgo(27 - i)), sessions, rage: Math.round(sessions * (0.028 + r() * 0.012)), dead: Math.round(sessions * (0.06 + r() * 0.02)), quickBack: Math.round(sessions * (0.09 + r() * 0.02)) }; }),
    pages: [
      { url: '/products/hudson-oak-dining-table', template: 'Product', sessions: 2140, rage: 96, dead: 188, scroll: 46 },
      { url: '/products/mercer-linen-sofa', template: 'Product', sessions: 1820, rage: 71, dead: 150, scroll: 52 },
      { url: '/collections/living-room', template: 'Collection', sessions: 1650, rage: 88, dead: 214, scroll: 38 },
      { url: '/', template: 'Home', sessions: 3980, rage: 52, dead: 120, scroll: 61 },
      { url: '/collections/small-spaces', template: 'Collection', sessions: 940, rage: 44, dead: 97, scroll: 35 },
      { url: '/pages/shipping', template: 'Page', sessions: 610, rage: 6, dead: 14, scroll: 82 },
      { url: '/blogs/journal/oak-vs-walnut-which-wood-is-right-for-your-home', template: 'Article', sessions: 720, rage: 4, dead: 11, scroll: 74 },
    ],
    insights: [
      { title: 'Rage clicks on collection filter chips', detail: '88 sessions rage-clicked the filter chips on Living room. The chips are 32 px tall on mobile; the tap target is too small.', tone: 'critical' },
      { title: 'Dead clicks on the product gallery', detail: '188 sessions clicked the main image on Hudson Oak Dining Table expecting a zoom. The image is not interactive.', tone: 'warning' },
      { title: 'Half of product visitors never reach the dimensions', detail: 'Median scroll depth on product pages is 46%; the dimensions accordion sits at 68% of page height.', tone: 'warning' },
      { title: 'Policy pages are read to the end', detail: 'Shipping and returns pages average 82% scroll depth, so the copy is being used.', tone: 'info' },
    ],
  };
}

export const queriesFixture: SearchQuery[] = [
  { query: 'northline home', clicks: 1840, impressions: 2600, position: 1.0, previous: 1.0, url: '/' },
  { query: 'oak dining table', clicks: 412, impressions: 9800, position: 6.4, previous: 8.1, url: '/products/hudson-oak-dining-table' },
  { query: 'linen sofa removable cover', clicks: 388, impressions: 4100, position: 3.2, previous: 3.9, url: '/products/mercer-linen-sofa' },
  { query: 'walnut bookshelf', clicks: 196, impressions: 5300, position: 9.1, previous: 7.4, url: '/products/ridge-walnut-bookshelf' },
  { query: 'ceramic table lamp', clicks: 141, impressions: 6900, position: 14.8, previous: 19.6, url: '/products/cove-ceramic-table-lamp' },
  { query: 'oak vs walnut furniture', clicks: 132, impressions: 2100, position: 4.3, previous: 5.8, url: '/blogs/journal/oak-vs-walnut-which-wood-is-right-for-your-home' },
  { query: 'small apartment dining table', clicks: 118, impressions: 4700, position: 12.2, previous: 17.5, url: '/collections/small-spaces' },
  { query: 'how to clean linen sofa', clicks: 97, impressions: 1900, position: 7.0, previous: 10.6, url: '/blogs/journal/linen-sofa-care-washing-removable-covers' },
  { query: 'made in usa furniture', clicks: 61, impressions: 7200, position: 26.9, previous: 24.1, url: '/collections/made-in-usa' },
  { query: 'velvet accent chair', clicks: 58, impressions: 3900, position: 10.2, previous: 10.4, url: '/products/fulton-accent-chair' },
  { query: 'cotton throw blanket', clicks: 44, impressions: 5100, position: 21.7, previous: 20.3, url: '/products/harbor-cotton-throw' },
  { query: 'white glove furniture delivery', clicks: 37, impressions: 1500, position: 18.0, previous: 24.8, url: '/pages/shipping' },
];

export const ticketsFixture: SupportTicket[] = [
  { id: 'RV-1042', subject: 'Verification failed on two redirects', topic: 'Applying changes', status: 'answered', createdAt: daysAgo(9), updatedAt: daysAgo(8), messages: [{ from: 'you', text: 'Two article redirects were approved but one still returns 404 after applying.', at: daysAgo(9) }, { from: 'support', text: 'The “URL Manager” app holds a conflicting redirect for /blogs/journal/oak-care-2019. Remove it there, then press Retry on the batch in History.', at: daysAgo(8) }] },
  { id: 'RV-0988', subject: 'Which plan includes prompt tracking?', topic: 'Billing', status: 'closed', createdAt: daysAgo(31), updatedAt: daysAgo(30), messages: [{ from: 'you', text: 'Does Growth include AI prompt checks?', at: daysAgo(31) }, { from: 'support', text: 'Yes: Growth includes 200 checks a month across four providers.', at: daysAgo(30) }] },
];

const clusterTemplates: [string, ArticleTopic, string][] = [
  ['How to choose a {k} for a small apartment', 'product-guide', 'Informational'], ['{K} buying guide: sizes, materials and care', 'collection-guide', 'Commercial'], ['Caring for a {k}: weekly and seasonal steps', 'product-care', 'Informational'],
  ['{K} compared: which of our models fits your room', 'comparison', 'Commercial'], ['Delivery and returns for a {k}, explained', 'policy-explanation', 'Transactional'], ['What to measure before ordering a {k}', 'product-guide', 'Informational'],
];
export function clusterFor(keyword: string): ContentPlan['topics'] {
  const r = rng(keyword.length * 131 + keyword.charCodeAt(0));
  return clusterTemplates.map(([t, topic, intent]) => ({ title: t.replace('{k}', keyword).replace('{K}', keyword[0].toUpperCase() + keyword.slice(1)), topic, intent, volume: Math.round(200 + r() * 4600), difficulty: Math.round(12 + r() * 48) }));
}
export const plansFixture: ContentPlan[] = [{ id: 'plan-sample', keyword: 'oak dining table', createdAt: daysAgo(0.03), sample: true, topics: clusterFor('oak dining table') }];

/** Earlier changes per feature, so History is not empty on first open. Each one explains a value the catalogue has today. */
export function buildAreaHistory(products: Product[], collections: Collection[]): HistoryEntry[] {
  const out: HistoryEntry[] = []; let n = 0;
  const add = (areaId: string, p: { id: string; title: string }, type: HistoryEntry['resourceType'], fieldLabel: string, before: string, after: string, age: number, status: HistoryEntry['status'] = 'verified', source = 'Approved by you') => out.push({ id: `h${++n}`, areaId, resourceType: type, resourceId: p.id, resourceTitle: p.title, fieldLabel, before, after, status, at: daysAgo(age), source });
  const withTitle = products.filter((p) => p.seoTitle.endsWith('| Northline Home') && p.seoTitle.length <= 60).slice(8, 20);
  withTitle.forEach((p, i) => add('title-tags', p, 'product', 'Meta title', p.title, p.seoTitle, 9 + i * 2, i === 3 ? 'rolled-back' : 'verified'));
  products.filter((p) => p.seoDescription).slice(10, 24).forEach((p, i) => add('meta-descriptions', p, 'product', 'Meta description', '', p.seoDescription, 7 + i * 2, 'verified', i % 4 === 0 ? 'Rule' : 'Approved by you'));
  collections.filter((c) => c.seoDescription).slice(0, 3).forEach((c, i) => add('meta-descriptions', c, 'collection', 'Meta description', '', c.seoDescription, 16 + i * 3));
  products.filter((p) => p.imageAlt).slice(6, 18).forEach((p, i) => add('image-alt', p, 'product', 'Featured image alt text', '', p.imageAlt, 12 + i * 2));
  products.filter((p) => p.description.length > 300).slice(20, 26).forEach((p, i) => add('product-descriptions', p, 'product', 'Description', '(under 200 characters)', p.description.slice(0, 140) + '…', 20 + i * 3));
  collections.filter((c) => c.description.length > 120).slice(0, 2).forEach((c, i) => add('collection-descriptions', c, 'collection', 'Description', '', c.description.slice(0, 140) + '…', 25 + i * 4));
  products.filter((p) => p.category).slice(0, 6).forEach((p, i) => add('catalog-feed', p, 'product', 'Product category', '', p.category, 14 + i));
  return out.sort((a, b) => b.at.localeCompare(a.at));
}

/** Keyword ideas for a seed. Deterministic demo estimates, not measurements. */
export interface KeywordIdea { keyword: string; volume: number; monthly: number; trend: number; points: number[]; competition: 'Low' | 'Medium' | 'High' }
const ideaShapes = ['{k}', 'best {k}', '{k} for small spaces', 'solid wood {k}', '{k} dimensions', 'how to clean a {k}', 'modern {k}', '{k} sale', '{k} reviews', '{k} made in usa', 'round {k}', '{k} set', 'extendable {k}', '{k} near me', '{k} care', 'custom {k}', '{k} delivery', 'small {k}', '{k} ideas', 'affordable {k}', '{k} brands', 'handmade {k}', '{k} size guide', 'sustainable {k}'];
export function ideasFor(seed: string): KeywordIdea[] {
  const r = rng(seed.length * 977 + seed.charCodeAt(0) * 13 + seed.charCodeAt(seed.length - 1));
  return ideaShapes.map((shape, i) => { const monthly = Math.round((i === 0 ? 9000 : 300 + r() * 5200) / 10) * 10; const trend = Math.round((r() - 0.45) * 90); let v = 40 + r() * 20; const points = Array.from({ length: 12 }, () => { v = Math.max(8, v + (r() - 0.5 + trend / 400) * 16); return Math.round(v); }); const c = r(); return { keyword: shape.replace('{k}', seed), volume: monthly * 12, monthly, trend, points, competition: c > 0.72 ? 'High' : c > 0.42 ? 'Medium' : 'Low' }; });
}
export const competitorsFixture = [
  { domain: 'oakandlinen.test', shared: 148, theirAvg: 11.2, yourAvg: 14.6, visibility: 41 },
  { domain: 'hearthfurniture.test', shared: 121, theirAvg: 9.8, yourAvg: 12.9, visibility: 47 },
  { domain: 'smallspace-living.test', shared: 96, theirAvg: 15.4, yourAvg: 10.1, visibility: 28 },
  { domain: 'brooklyn-woodworks.test', shared: 64, theirAvg: 18.9, yourAvg: 8.4, visibility: 19 },
];
export const keywordGapFixture = [
  { keyword: 'extendable oak dining table', domain: 'hearthfurniture.test', position: 4, monthly: 2900, competition: 'Medium' },
  { keyword: 'linen slipcover sofa', domain: 'oakandlinen.test', position: 3, monthly: 2400, competition: 'Medium' },
  { keyword: 'walnut floating shelf', domain: 'oakandlinen.test', position: 6, monthly: 1900, competition: 'Low' },
  { keyword: 'narrow console table for hallway', domain: 'smallspace-living.test', position: 2, monthly: 1600, competition: 'Low' },
  { keyword: 'solid wood bed frame queen', domain: 'hearthfurniture.test', position: 5, monthly: 4400, competition: 'High' },
  { keyword: 'ceramic lamp with linen shade', domain: 'oakandlinen.test', position: 7, monthly: 880, competition: 'Low' },
  { keyword: 'oak bench with storage', domain: 'brooklyn-woodworks.test', position: 3, monthly: 1300, competition: 'Low' },
  { keyword: 'wool area rug 8x10', domain: 'hearthfurniture.test', position: 8, monthly: 5400, competition: 'High' },
];
export const sitemapsFixture = [
  { path: '/sitemap.xml', type: 'Sitemap index', submitted: 44, lastRead: 2, status: 'Success', urls: 285 },
  { path: '/sitemap_products_1.xml', type: 'Sitemap', submitted: 44, lastRead: 2, status: 'Success', urls: 240 },
  { path: '/sitemap_collections_1.xml', type: 'Sitemap', submitted: 44, lastRead: 2, status: 'Success', urls: 12 },
  { path: '/sitemap_pages_1.xml', type: 'Sitemap', submitted: 44, lastRead: 3, status: 'Success', urls: 8 },
  { path: '/sitemap_blogs_1.xml', type: 'Sitemap', submitted: 44, lastRead: 9, status: 'Has warnings', urls: 24 },
];

/** Customer questions found in search data and on the store, with the answer already on the page where there is one. */
export function buildQa(products: Product[], collections: Collection[], pages: InfoPage[], articles: Article[]): QaItem[] {
  const prod = (re: RegExp) => products.find((p) => re.test(p.type))?.id ?? products[0]?.id ?? ''; const art = (re: RegExp) => articles.find((a) => a.status === 'published' && re.test(a.title))?.id ?? articles.find((a) => a.status === 'published')?.id ?? '';
  const sofa = products.find((p) => /Sofa/.test(p.type)); const throwP = products.find((p) => /Throw/.test(p.type)); const table = products.find((p) => /Dining Table/.test(p.type));
  const rows: [string, string, QaItem['resourceType'], string, boolean][] = [
    ['Where can I buy an oak dining table for a small apartment?', 'Our Small spaces collection has dining tables from 60 in wide. Every table lists its exact width, depth and height so you can check the fit before you order.', 'collection', collections.find((c) => c.id === 'small-spaces')?.id ?? collections[0]?.id ?? '', false],
    ['Which Northline Home sofas have removable covers?', sofa ? `The ${sofa.title} has removable linen covers that are machine washable on a cold cycle.` : '', 'product', sofa?.id ?? prod(/Sofa/), true],
    ['What is the best cotton throw blanket under $150?', throwP ? `The ${throwP.title} is woven in Portugal and costs $${throwP.price}.` : '', 'product', throwP?.id ?? prod(/Throw/), false],
    ['Where can I find a furniture shop in Brooklyn?', 'Our Brooklyn showroom is at 88 Wythe Avenue, open Monday to Saturday from 10am to 6pm.', 'page', 'pg-contact', false],
    ['Are Northline Home sofas made in the USA?', 'Yes. Most wood pieces and sofa frames are made in Pennsylvania and North Carolina. Textiles are woven in Portugal.', 'page', 'pg-about', true],
    ['How long does furniture delivery take?', 'Furniture ships by white-glove carrier and arrives in 7 to 14 business days. Shipping is free on orders over $99 in the contiguous United States.', 'page', 'pg-shipping', true],
    ['Can I return a dining table?', 'Yes, within 30 days of delivery. Furniture returns carry a $99 pickup fee, and final-sale floor models cannot be returned.', 'page', 'pg-returns', false],
    ['How do I care for an oiled wood table?', 'Wipe it with a damp cloth and re-oil it once a year. Avoid standing water and harsh cleaners.', 'article', art(/oil|care|wood/i), true],
    ['What size dining table fits a small apartment?', 'A table 60 to 72 in wide seats four and leaves room to walk around it in most small dining areas. Leave 36 in between the table edge and the wall.', 'article', art(/dining table|small/i), false],
    [table ? `Does the ${table.title} need assembly?` : 'Do dining tables need assembly?', 'It arrives with the legs detached. Fitting them takes about 15 minutes with the hex key supplied.', 'product', table?.id ?? prod(/Dining Table/), false],
    ['Does Northline Home deliver to Canada?', '', '', '', false],
    ['Which walnut bookshelf is sturdiest for heavy books?', '', '', '', false],
    ['What ceramic table lamp works with a dimmer?', '', '', '', false],
  ];
  return rows.filter(([, , type, id]) => type === '' || (id && (type !== 'page' || pages.some((p) => p.id === id)))).map(([question, answer, resourceType, resourceId, onPage], i) => ({ id: `qa-${i + 1}`, question, answer, resourceType, resourceId, onPage: onPage && !!answer, source: 'found' as const, updatedAt: daysAgo(3 + i * 4) }));
}
