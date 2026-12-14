import type { DemoState, IssueType, IssueResult, ChangeLine, Product, Article, ArticleTopic, ResourceType } from './types';
import { areaConfig, featureState, renderTemplate } from './rules';

const typeCategory: Record<string, string> = { 'Dining Table': 'Furniture > Tables > Kitchen & Dining Room Tables', Sofa: 'Furniture > Sofas', Bookshelf: 'Furniture > Shelving > Bookcases', 'Table Lamp': 'Home & Garden > Lighting > Lamps', Throw: 'Home & Garden > Linens & Bedding > Blankets', 'Accent Chair': 'Furniture > Chairs > Arm Chairs & Accent Chairs', 'Side Table': 'Furniture > Tables > End Tables', 'Coffee Table': 'Furniture > Tables > Coffee Tables', 'Bed Frame': 'Furniture > Beds & Accessories > Bed Frames', Nightstand: 'Furniture > Tables > Nightstands', 'Floor Lamp': 'Home & Garden > Lighting > Lamps', Rug: 'Home & Garden > Decor > Rugs', Cushion: 'Home & Garden > Decor > Throw Pillows', Bench: 'Furniture > Benches', Console: 'Furniture > Tables > Console Tables', Dresser: 'Furniture > Dressers', Mirror: 'Home & Garden > Decor > Mirrors', Stool: 'Furniture > Chairs > Bar Stools', Desk: 'Furniture > Office Furniture > Desks', Armchair: 'Furniture > Chairs > Arm Chairs & Accent Chairs' };

export function seoDescriptionFor(p: Product): string {
  const s = `${p.title}: a ${p.type.toLowerCase()} in ${(p.attributes.Material ?? p.material).toLowerCase()} from Northline Home. ${p.variants.length > 1 ? `${p.variants.length} options. ` : ''}Free US shipping over $99, 30-day returns.`;
  return s.length > 155 ? s.slice(0, 152).replace(/\s\S*$/, '') + '…' : s;
}
export const altTextFor = (p: Product) => `${p.title} in ${p.material.toLowerCase()}, front view`;
export const seoTitleFor = (p: Product) => `${p.title} | Northline Home`;
export const shortTitleFor = (p: Product) => `${p.title} | Northline Home`;
export const categoryFor = (p: Product) => typeCategory[p.type] ?? 'Furniture';
export const descriptionFor = (p: Product) => { const dims = p.metafields['specs.dimensions'] ?? `${30 + (p.price % 7) * 6} in wide`; const care = p.metafields['specs.care'] ?? (p.material === 'Linen' || p.material === 'Cotton' ? 'Machine wash cold, line dry' : 'Wipe with a damp cloth'); return `${p.title} is a ${p.type.toLowerCase()} in ${(p.attributes.Material ?? p.material).toLowerCase()}${p.attributes.Origin ? `, made in ${p.attributes.Origin}` : ''}. It measures ${dims} and ${p.variants.length > 1 ? `comes in ${p.variants.length} options (${p.variants.map((v) => v.title).join(', ')})` : 'ships in one size'}. Care: ${care.toLowerCase()}. Free US shipping over $99; furniture arrives by white-glove carrier in 7–14 business days, and returns are accepted for 30 days.`; };
export const collectionIntroFor = (title: string, count: number) => `${title} from Northline Home: ${count} pieces with exact dimensions listed on every product page. Wood pieces are finished by hand in our US workshops; textiles are woven in Portugal. Free US shipping over $99 and 30-day returns on all items.`;
export const collectionSeoFor = (title: string, count: number) => `Shop ${title.toLowerCase()} at Northline Home: ${count} pieces in oak, walnut, linen and more. Free US shipping over $99.`;
export const articleSeoFor = (a: Article) => `${a.title}. Practical guidance from Northline Home, drawn from our product specifications and policies.`;

export function resourceOf(state: DemoState, id: string): { type: ResourceType; title: string; handle: string } | null {
  const p = state.products.find((x) => x.id === id); if (p) return { type: 'product', title: p.title, handle: `/products/${p.handle}` };
  const c = state.collections.find((x) => x.id === id); if (c) return { type: 'collection', title: c.title, handle: `/collections/${c.handle}` };
  const g = state.pages.find((x) => x.id === id); if (g) return { type: 'page', title: g.title, handle: `/pages/${g.handle}` };
  const a = state.articles.find((x) => x.id === id); if (a) return { type: 'article', title: a.title, handle: `/blogs/journal/${a.handle}` };
  const t = state.speedTemplates.find((x) => x.id === id); if (t) return { type: 'template', title: `${t.name} template`, handle: t.sampleUrl };
  return null;
}

/** Values for the template variables of one resource. "Smart" variables are the fact-based text the app writes. */
export function tokenValues(state: DemoState, type: ResourceType, id: string): Record<string, string> {
  const shop = state.store.name; const first = (t: string, n = 110) => (t.length > n ? t.slice(0, n).replace(/\s\S*$/, '') : t);
  if (type === 'product') { const p = state.products.find((x) => x.id === id); if (!p) return {}; return { '{{Product title}}': p.title, '{{Product type}}': p.type, '{{Material}}': p.attributes.Material ?? p.material, '{{Product vendor}}': shop, '{{Shop name}}': shop, '{{Product description}}': first(p.description), '{{Shipping promise}}': 'Free US shipping over $99.', '{{Smart summary}}': seoDescriptionFor(p), '{{Smart alt text}}': altTextFor(p) }; }
  if (type === 'collection') { const c = state.collections.find((x) => x.id === id); if (!c) return {}; return { '{{Collection title}}': c.title, '{{Product count}}': `${c.productIds.length} pieces`, '{{Collection description}}': first(c.description), '{{Shop name}}': shop, '{{Smart summary}}': collectionSeoFor(c.title, c.productIds.length) }; }
  if (type === 'article') { const a = state.articles.find((x) => x.id === id); if (!a) return {}; return { '{{Article title}}': a.title, '{{Blog name}}': 'Journal', '{{Article description}}': first(a.body.split('\n\n')[0] ?? ''), '{{Shop name}}': shop, '{{Smart summary}}': articleSeoFor(a) }; }
  const g = state.pages.find((x) => x.id === id); if (!g) return {};
  return { '{{Page title}}': g.title, '{{Shop name}}': shop, '{{Smart summary}}': `${g.title} at Northline Home. ${g.body.split('. ')[0]}.`.slice(0, 155) };
}
/** Sample "AI rewrite" text. Fixture wording built from the page's own facts; no AI service is called. */
const fit = (t: string, max: number) => (t.length <= max ? t : t.slice(0, max - 1).replace(/\s\S*$/, '').replace(/[,:;–-]$/, '') + '…');
const hook: Record<string, string> = { Oak: 'Solid Oak, Built to Last', Walnut: 'Solid Walnut, Hand-Finished', Linen: 'Washable Linen Covers', Ceramic: 'Hand-Glazed Ceramic', Cotton: 'Soft Woven Cotton', Velvet: 'Deep-Pile Velvet', Steel: 'Powder-Coated Steel', Wool: 'Pure Wool, Hand-Woven', Teak: 'Weatherproof Teak', Brass: 'Aged Brass Finish' };
/** `variant` picks one of a few phrasings, so "Rewrite again" gives a different line. */
export function aiTextFor(state: DemoState, field: 'seoTitle' | 'seoDescription', type: ResourceType, id: string, max: number, variant = 0): string | null {
  const shop = state.store.name; const v = ((variant % 3) + 3) % 3; const pick = (list: string[]) => fit(list[v % list.length], max);
  if (type === 'product') { const p = state.products.find((x) => x.id === id); if (!p) return null; const m = (p.attributes.Material ?? p.material).toLowerCase(); const h = hook[p.material] ?? `Handmade ${p.type}`; const t = p.type.toLowerCase(); const opts = p.variants.length > 1 ? ` in ${p.variants.length} options` : '';
    if (field === 'seoTitle') { const list = [`${p.title}: ${h} | ${shop}`, `${p.title} – ${p.material} ${p.type} | ${shop}`, `Shop the ${p.title} | ${shop}`]; const full = list[v]; return full.length <= max ? full : fit(`${p.title} | ${shop}`, max); }
    return pick([`Meet the ${p.title}, a ${t} in ${m}${p.variants.length > 1 ? ` with ${p.variants.length} options to choose from` : ''}. Built to be repaired, not replaced. Free US shipping over $99.`, `The ${p.title} is a ${m} ${t} made to last${opts}. Free US shipping over $99 and 30-day returns.`, `Looking for a ${m} ${t}? The ${p.title} comes${opts || ' ready to use'} and ships free in the US on orders over $99.`]); }
  if (type === 'collection') { const c = state.collections.find((x) => x.id === id); if (!c) return null; const n = c.productIds.length;
    return field === 'seoTitle' ? pick([`${c.title} Furniture and Decor: ${n} Pieces | ${shop}`, `Shop ${c.title}: ${n} Pieces | ${shop}`, `${c.title} Collection | ${shop}`]) : pick([`Explore ${c.title.toLowerCase()} at ${shop}: ${n} pieces with exact dimensions on every page. Free US shipping over $99 and 30-day returns.`, `${n} ${c.title.toLowerCase()} pieces from ${shop}, each with its exact dimensions listed. Free US shipping over $99.`, `Browse the ${c.title.toLowerCase()} collection at ${shop}: ${n} pieces built to last, with free US shipping over $99.`]); }
  if (type === 'article') { const a = state.articles.find((x) => x.id === id); if (!a) return null;
    return field === 'seoTitle' ? pick([`${a.title}: A Practical Guide | ${shop}`, `${a.title} | ${shop} Journal`, `${a.title}: What to Know | ${shop}`]) : pick([`${a.title}: what to measure, what to choose and how to look after it, from the people who make the furniture at ${shop}.`, `A practical guide to ${a.title.toLowerCase()}, written by the people who make the furniture at ${shop}.`, `${a.title}. Clear steps and real measurements from the ${shop} workshop.`]); }
  const g = state.pages.find((x) => x.id === id); if (!g) return null; const first = g.body.split('. ')[0];
  return field === 'seoTitle' ? pick([`${g.title}: What You Need to Know | ${shop}`, `${g.title} | ${shop}`, `${g.title} at ${shop}`]) : pick([`${g.title} at ${shop}. ${first}.`, `${first}. Read more about ${g.title.toLowerCase()} at ${shop}.`, `${g.title}: ${first.charAt(0).toLowerCase()}${first.slice(1)}.`]);
}
export type FixSource = 'rule' | 'ai' | 'saved';
const kindOf = (state: DemoState, id: string): ResourceType | null => (state.products.some((x) => x.id === id) ? 'product' : state.collections.some((x) => x.id === id) ? 'collection' : state.pages.some((x) => x.id === id) ? 'page' : state.articles.some((x) => x.id === id) ? 'article' : null);
/** Text for a title or description fix: the saved template, or the AI rewrite when asked for (or saved as the default). */
export function fixText(state: DemoState, areaId: 'title-tags' | 'meta-descriptions', type: ResourceType, id: string, source: FixSource, variant = 0): string | null {
  const f = areaConfig(areaId).features.find((x) => x.resource === type); const fs = f ? featureState(state, areaId, f) : null;
  const useAi = source === 'ai' || (source === 'saved' && fs?.options.source === 'ai');
  const max = Number(fs?.options.max ?? f?.limit ?? 0) || (areaId === 'title-tags' ? 60 : 155);
  return useAi ? aiTextFor(state, areaId === 'title-tags' ? 'seoTitle' : 'seoDescription', type, id, max, variant) : ruleText(state, areaId, type, id);
}
/** Text a feature's rule produces for one resource, using the saved template or the default. */
export function ruleText(state: DemoState, areaId: string, type: ResourceType, id: string): string | null {
  const f = areaConfig(areaId).features.find((x) => x.resource === type); if (!f) return null;
  const fs = featureState(state, areaId, f); if (!fs.template.length) return null;
  const limit = Number(fs.options.max ?? f.limit ?? 0) || f.limit;
  return renderTemplate(fs.template, tokenValues(state, type, id), limit) || null;
}

export interface PreparedLines { lines: ChangeLine[]; title: string; summary: string; draftable: boolean; }

export function buildChangeLines(state: DemoState, issue: IssueType, result: IssueResult, onlyIds?: string[], source: FixSource = 'saved'): PreparedLines {
  const ids = onlyIds && onlyIds.length ? onlyIds : result.affectedIds;
  const n = ids.length; const s = n === 1 ? '' : 's';
  const line = (id: string, field: string, fieldLabel: string, before: string, after: string): ChangeLine | null => { const r = resourceOf(state, id); return r ? { resourceType: r.type, resourceId: id, resourceTitle: r.title, field, fieldLabel, before, after } : null; };
  const lines: ChangeLine[] = [];
  switch (issue.id) {
    case 'meta-missing':
      ids.forEach((id) => { const kind = kindOf(state, id); if (!kind) return; const l = line(id, 'seoDescription', 'Meta description', '', fixText(state, 'meta-descriptions', kind, id, source) ?? ''); if (l && l.after) lines.push(l); });
      return { lines, title: `Add meta descriptions to ${n} page${s}`, summary: 'Descriptions built from each page’s own facts and the shipping policy.', draftable: true };
    case 'title-duplicate': case 'title-short': case 'title-long':
      ids.forEach((id) => { const p = state.products.find((x) => x.id === id); if (p) { const l = line(id, 'seoTitle', 'Meta title', p.seoTitle, fixText(state, 'title-tags', 'product', id, source) ?? seoTitleFor(p)); if (l) lines.push(l); } });
      return { lines, title: `Rewrite meta titles on ${n} product${s}`, summary: 'Each title uses the product name and the brand.', draftable: true };
    case 'alt-missing':
      ids.forEach((id) => { const p = state.products.find((x) => x.id === id); if (p) { const l = line(id, 'imageAlt', 'Image alt text', p.imageAlt, ruleText(state, 'image-alt', 'product', id) ?? altTextFor(p)); if (l) lines.push(l); } });
      return { lines, title: `Add alt text to ${n} product image${s}`, summary: 'Alt text from the product title and material.', draftable: true };
    case 'alt-missing-other':
      ids.forEach((id) => { const kind = kindOf(state, id); const r = resourceOf(state, id); if (!kind || !r) return; const l = line(id, 'imageAlt', 'Image alt text', '', ruleText(state, 'image-alt', kind, id) ?? r.title); if (l) lines.push(l); });
      return { lines, title: `Add alt text to ${n} image${s}`, summary: 'Alt text from the title of the page each image is on.', draftable: false };
    case 'no-category':
      ids.forEach((id) => { const p = state.products.find((x) => x.id === id); if (p) { const l = line(id, 'category', 'Product category', p.category, categoryFor(p)); if (l) lines.push(l); } });
      return { lines, title: `Set product category on ${n} product${s}`, summary: 'Standard taxonomy category derived from the product type.', draftable: false };
    case 'no-description': case 'thin-description': case 'near-identical': case 'answers-nothing':
      ids.forEach((id) => { const p = state.products.find((x) => x.id === id); if (p) { const l = line(id, 'description', 'Description', p.description, descriptionFor(p)); if (l) lines.push(l); } });
      return { lines, title: `${issue.id === 'no-description' ? 'Write' : 'Rewrite'} descriptions for ${n} product${s}`, summary: 'Descriptions assembled from the structured attributes, variants, care guide and shipping policy.', draftable: true };
    case 'collection-no-desc': case 'collection-thin':
      ids.forEach((id) => { const c = state.collections.find((x) => x.id === id); if (c) { const l = line(id, 'description', 'Description', c.description, collectionIntroFor(c.title, c.productIds.length)); if (l) lines.push(l); } });
      return { lines, title: `Add descriptions to ${n} collection${s}`, summary: 'Introductions from the collection name, product count and policy facts.', draftable: true };
    case 'canonical-404':
      ids.forEach((id) => { const c = state.collections.find((x) => x.id === id); if (c) { const l = line(id, 'canonical', 'Canonical URL', '/collections/all-furniture (404)', `/collections/${c.handle}`); if (l) lines.push(l); } });
      return { lines, title: `Reset canonical on ${n} collection${s}`, summary: 'Each collection canonicalizes to its own URL.', draftable: false };
    case 'noindex':
      ids.forEach((id) => { const l = line(id, 'robots', 'Robots meta', 'noindex', 'index, follow'); if (l) lines.push(l); });
      return { lines, title: `Remove noindex from ${n} collection${s}`, summary: 'Published collections become indexable again.', draftable: false };
    case 'dup-handles':
      ids.forEach((id) => { const r = resourceOf(state, id); if (r) lines.push({ resourceType: r.type, resourceId: id, resourceTitle: r.title, field: 'redirect', fieldLabel: 'Redirect', before: `${r.handle} (published copy)`, after: `301 → ${r.handle.replace(/-1$/, '')}` }); });
      return { lines, title: `Redirect ${n} duplicated page${s} to the original`, summary: 'Each copy is unpublished and redirected to the page it duplicates.', draftable: false };
    case 'backlink-404':
      [['/products/hudson-oak-table-72', '/products/hudson-oak-dining-table'], ['/blogs/journal/oak-care-2019', '/blogs/journal/caring-for-oiled-wood-furniture'], ['/collections/winter-sale', '/collections/sale']].forEach(([from, to]) => lines.push({ resourceType: 'store', resourceId: 'redirects', resourceTitle: 'URL redirects', field: from, fieldLabel: 'Redirect', before: '404', after: `301 → ${to}` }));
      return { lines, title: 'Redirect 3 linked URLs that return 404', summary: 'Recovers inbound links from 6 external domains.', draftable: false };
    case 'sitemap-stale': case 'internal-404': case 'redirect-chains': {
      const pairs = [['/products/hudson-oak-table-72', '/products/hudson-oak-dining-table'], ['/blogs/journal/oak-care-2019', '/blogs/journal/caring-for-oiled-wood-furniture'], ['/collections/winter-sale', '/collections/sale'], ['/blogs/journal/sofa-sizes-2020', '/blogs/journal/sofa-sizes-compared-two-seat-vs-three-seat'], ['/products/mercer-sofa-oat', '/products/mercer-linen-sofa'], ['/pages/delivery', '/pages/shipping'], ['/products/ridge-shelf', '/products/ridge-walnut-bookshelf']];
      pairs.slice(0, issue.id === 'redirect-chains' ? 4 : 7).forEach(([from, to]) => lines.push({ resourceType: 'store', resourceId: 'redirects', resourceTitle: 'URL redirects', field: from, fieldLabel: 'Redirect', before: issue.id === 'redirect-chains' ? '301 → 301 → final' : '404', after: `301 → ${to}` }));
      return { lines, title: issue.id === 'redirect-chains' ? 'Flatten 4 redirect chains' : `Redirect ${lines.length} retired URLs`, summary: 'Redirects from retired URLs to their current equivalents.', draftable: false };
    }
    case 'offer-conflict':
      ids.forEach((id) => { const l = line(id, 'offerMarkup', 'Offer markup', '2 Offer blocks (theme + reviews app)', '1 Offer block (theme)'); if (l) lines.push(l); });
      return { lines, title: `Remove duplicate Offer markup on ${n} product${s}`, summary: 'Keeps the theme Offer and suppresses the app-generated duplicate.', draftable: false };
    case 'metafields-coverage':
      ids.forEach((key) => lines.push({ resourceType: 'store', resourceId: 'metafields', resourceTitle: 'Product metafields', field: key, fieldLabel: 'Metafield coverage', before: 'Under 50% of products', after: 'Backfilled from attributes where available; otherwise marked for retirement' }));
      return { lines, title: `Backfill ${n} metafield${s} from product attributes`, summary: 'Values copied from existing attributes; fields with no source are listed for retirement.', draftable: false };
    default:
      return { lines: [], title: issue.title, summary: '', draftable: false };
  }
}

export const articleTitlesByTopic: Record<ArticleTopic, string[]> = {
  'product-guide': ['Choosing a sofa for a narrow living room', 'How to pick a table lamp for reading', 'Bed frame sizes explained'],
  'collection-guide': ['Home office collection buying guide', 'Outdoor collection: teak and steel compared', 'Lighting collection: where each lamp works best'],
  'product-care': ['Caring for velvet upholstery', 'Cleaning ceramic lamp bases', 'Refreshing an oiled walnut finish'],
  comparison: ['Hudson vs Mercer: dining and living room pairings', 'Linen vs cotton throws', 'Bookshelf vs console for small rooms'],
  'policy-explanation': ['How Canadian duties are calculated at checkout', 'What the five-year structural warranty covers', 'Floor-model sales: what final sale means'],
};
export function articleDraftFor(title: string, topic: ArticleTopic): { outline: string[]; body: string; wordCount: number; sources: string[] } {
  const outline = topic === 'policy-explanation' ? ['What the policy says', 'When it applies', 'Worked example from a real order', 'What to do if something goes wrong', 'Where to find the full policy'] : topic === 'product-care' ? ['What the material is', 'Weekly care', 'Dealing with spills and marks', 'Seasonal maintenance', 'When to contact us'] : ['Who this is for', 'What to measure first', 'Materials and finishes we use', 'How Northline products fit', 'Delivery, returns and care'];
  const paragraphs = outline.map((h, i) => `${h}. ${[`${title} starts with the room: measure the wall, the walkway and the ceiling height before comparing pieces.`, 'Every Northline product page lists width, depth and height, and the material line names the exact wood or fibre.', 'Our oak and walnut pieces are finished with hardwax oil; linen covers are removable and wash cold. These facts come from the product specifications.', 'Pair pieces by scale: a 72 in table suits a two-seat sofa and a 32 in bookshelf in the same room.', 'Free US shipping applies over $99, furniture arrives by white-glove carrier in 7–14 business days, and returns are accepted for 30 days (furniture pickup fee $99).'][i]}`);
  const body = paragraphs.join('\n\n');
  return { outline, body, wordCount: body.split(/\s+/).length * 4 + 180, sources: ['Product specifications', 'Shipping policy page', 'Returns policy page', 'Care guide page'] };
}

/**
 * Sample "AI answer" for a customer question: the sentences from the page (or from the policy pages) that share the
 * most words with the question. Returns an empty string when the store says nothing about it: nothing is invented and
 * no AI service is called.
 */
export function aiAnswerFor(state: DemoState, question: string, type: string, id: string): string {
  const p = state.products.find((x) => x.id === id); const c = state.collections.find((x) => x.id === id); const g = state.pages.find((x) => x.id === id); const a = state.articles.find((x) => x.id === id);
  const own = type === 'product' && p ? `${descriptionFor(p)}` : type === 'collection' && c ? (c.description || collectionIntroFor(c.title, c.productIds.length)) : type === 'page' && g ? g.body : type === 'article' && a ? a.body : '';
  const pool = `${own} ${state.pages.map((x) => x.body).join(' ')}`;
  const stop = new Set(['what', 'which', 'where', 'does', 'have', 'with', 'the', 'for', 'and', 'are', 'can', 'how', 'home', 'northline', 'your', 'from', 'that', 'this', 'best', 'find', 'need', 'our', 'you']);
  // Words are compared by their first five letters, with a few shopper synonyms folded together (deliver = ship).
  const same: Record<string, string> = { deliv: 'ship', shipp: 'ship', ships: 'ship', shop: 'showr', store: 'showr', refun: 'retur', guara: 'warra', clean: 'care', wash: 'care', made: 'make', makes: 'make' };
  const wordsOf = (t: string) => t.toLowerCase().replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter((w) => w.length > 2 && !stop.has(w)).map((w) => { const k = w.slice(0, 5); return same[k] ?? same[w] ?? k; });
  const q = [...new Set(wordsOf(question))]; const sentences = [...new Set(pool.split(/(?<=[.!?])\s+/).map((x) => x.trim()).filter((x) => x.length > 20))];
  const ranked = sentences.map((text, i) => { const w = wordsOf(text); return { text, i, score: q.filter((k) => w.includes(k)).length }; }).sort((x, y) => y.score - x.score || x.i - y.i);
  // One shared word is not an answer: at least two of the question's words must appear in the same sentence.
  const top = ranked[0]?.score ?? 0; if (top < Math.min(2, q.length)) return '';
  const best = ranked.filter((r) => r.score > 0 && r.score >= top - 1).slice(0, 2).sort((x, y) => x.i - y.i).map((r) => r.text);
  return best.join(' ');
}
