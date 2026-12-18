// Page score in the style of an on-page SEO plugin: a list of plain checks, each good / ok / bad, grouped into
// Content, SEO and AI search. Pure functions over the demo state, so the score updates while the merchant types.
import type { DemoState, ResourceType } from './types';
import { subjectsCovered, words } from '../fixtures/results';
import { areaConfig, featureState } from './rules';

/** `unknown`: the figure could not be measured, so the check is shown as such and left out of every score. */
export type CheckStatus = 'good' | 'ok' | 'bad' | 'unknown';
export type ScoreTab = 'content' | 'seo' | 'ai';
export interface ScoreCheck { id: string; tab: ScoreTab; label: string; status: CheckStatus; detail: string }
export interface PageDraft { title: string; text: string; headings: number; seoTitle: string; seoDescription: string; imageAlt: string; keyword: string }
export interface PageScore { checks: ScoreCheck[]; content: number; seo: number; ai: number; overall: number }
export const scoreTone = (n: number) => (n >= 80 ? 'success' : n >= 50 ? 'warning' : 'critical') as 'success' | 'warning' | 'critical';
export const scoreLabel = (n: number) => (n >= 80 ? 'Good' : n >= 50 ? 'Needs work' : 'Poor');

const lc = (s: string) => s.toLowerCase();
const has = (text: string, kw: string) => !!kw && lc(text).includes(lc(kw));
const TARGET: Record<string, number> = { product: 120, collection: 60, article: 600, page: 150 };
const typeWord: Record<string, string> = { product: 'product', collection: 'collection', article: 'post', page: 'page' };

/** The keyword a page is scored against when the merchant has not chosen one. */
export function defaultKeyword(state: DemoState, type: ResourceType, id: string): string {
  if (type === 'product') { const p = state.products.find((x) => x.id === id); return p ? lc(`${p.material} ${p.type}`) : ''; }
  if (type === 'collection') { const c = state.collections.find((x) => x.id === id); return c ? lc(`${c.title} furniture`) : ''; }
  if (type === 'article') { const a = state.articles.find((x) => x.id === id); return a ? (a.keyword ?? lc(a.title.replace(/[:?,.]/g, '').split(' ').slice(0, 4).join(' '))) : ''; }
  const g = state.pages.find((x) => x.id === id); return g ? lc(g.title) : '';
}
/** The saved values of a page, in the shape the score reads. */
export function savedDraft(state: DemoState, type: ResourceType, id: string): PageDraft | null {
  const keyword = state.focusKeywords[id] ?? defaultKeyword(state, type, id);
  if (type === 'product') { const p = state.products.find((x) => x.id === id); return p ? { title: p.title, text: p.description, headings: 0, seoTitle: p.seoTitle, seoDescription: p.seoDescription, imageAlt: p.imageAlt, keyword } : null; }
  if (type === 'collection') { const c = state.collections.find((x) => x.id === id); return c ? { title: c.title, text: c.description, headings: 0, seoTitle: c.seoTitle, seoDescription: c.seoDescription, imageAlt: c.imageAlt ?? '', keyword } : null; }
  if (type === 'article') { const a = state.articles.find((x) => x.id === id); return a ? { title: a.title, text: a.body, headings: a.outline.length, seoTitle: a.seoTitle, seoDescription: a.seoDescription, imageAlt: a.imageAlt ?? '', keyword } : null; }
  const g = state.pages.find((x) => x.id === id); return g ? { title: g.title, text: g.body, headings: (state.html[id]?.match(/<h[23]/g) ?? []).length, seoTitle: g.seoTitle, seoDescription: g.seoDescription, imageAlt: g.imageAlt ?? '', keyword } : null;
}

/**
 * What the server measured about a page, passed in so the score never makes it up. `inboundLinks` is how many other pages link
 * here, null when no link scan could say. Left out (the demo), the demo's own figure is used.
 */
export interface PageMeasures {
  inboundLinks: number | null;
  /** True when counting stopped early, so `inboundLinks` is "at least this many" and not the exact figure. */
  inboundIsLowerBound?: boolean;
}

export function scorePage(state: DemoState, type: ResourceType, id: string, d: PageDraft, measured?: PageMeasures): PageScore {
  const kw = d.keyword.trim(); const checks: ScoreCheck[] = [];
  const add = (tab: ScoreTab, cid: string, label: string, status: CheckStatus, detail: string) => checks.push({ id: cid, tab, label, status, detail });
  const p = type === 'product' ? state.products.find((x) => x.id === id) : undefined; const a = type === 'article' ? state.articles.find((x) => x.id === id) : undefined;
  const handle = p?.handle ?? a?.handle ?? state.collections.find((x) => x.id === id)?.handle ?? state.pages.find((x) => x.id === id)?.handle ?? '';
  const n = words(d.text); const what = typeWord[type] ?? 'page';

  // SEO
  if (!kw) add('seo', 'kw', 'Focus keyword', 'bad', 'Set a focus keyword so the other checks have something to measure.');
  else add('seo', 'kw-title', 'Focus keyword in the meta title', has(d.seoTitle, kw) ? (lc(d.seoTitle).indexOf(lc(kw)) < 25 ? 'good' : 'ok') : 'bad', has(d.seoTitle, kw) ? (lc(d.seoTitle).indexOf(lc(kw)) < 25 ? 'The keyword is near the start of the title.' : 'The keyword is in the title. Move it closer to the start.') : `“${kw}” is not in the meta title.`);
  const tl = d.seoTitle.length; add('seo', 'title-length', 'Meta title length', tl >= 30 && tl <= 60 ? 'good' : tl === 0 || tl > 70 ? 'bad' : 'ok', tl === 0 ? 'No meta title is set, so Shopify uses the product title.' : `${tl} characters. Aim for 30 to 60 so Google shows it in full.`);
  const dl = d.seoDescription.length; add('seo', 'desc-length', 'Meta description length', dl >= 120 && dl <= 160 ? 'good' : dl === 0 || dl > 175 ? 'bad' : 'ok', dl === 0 ? 'There is no meta description. Google will pick its own text.' : `${dl} characters. Aim for 120 to 160.`);
  if (kw) add('seo', 'kw-desc', 'Focus keyword in the meta description', has(d.seoDescription, kw) ? 'good' : dl ? 'ok' : 'bad', has(d.seoDescription, kw) ? 'Google shows the keyword in bold when it matches the search.' : `“${kw}” is not in the meta description.`);
  if (kw) { const parts = lc(kw).split(/\s+/); const hit = parts.filter((w) => handle.includes(w)).length; add('seo', 'kw-url', 'Focus keyword in the URL', hit === parts.length ? 'good' : hit ? 'ok' : 'bad', hit === parts.length ? `/${handle} contains the keyword.` : `/${handle} contains ${hit} of ${parts.length} keyword words. Change a live URL only with a redirect.`); }
  const hasImage = p ? p.imageCount > 0 : type === 'page' ? state.pages.find((x) => x.id === id)?.imageAlt !== undefined : true;
  add('seo', 'alt', 'Image alt text', !hasImage ? 'ok' : !d.imageAlt ? 'bad' : kw && has(d.imageAlt, kw.split(' ').slice(-1)[0]) ? 'good' : 'ok', !hasImage ? `This ${what} has no image.` : !d.imageAlt ? 'The main image has no alt text.' : 'The main image has alt text.');
  const links = measured ? measured.inboundLinks : p ? p.collectionIds.length + (p.price % 3) : (id.length * 7) % 4;
  if (links === null) add('seo', 'links', 'Internal links to this page', 'unknown', 'Not counted yet. Run a link scan under SEO › Internal links to count the pages that link here.');
  else add('seo', 'links', 'Internal links to this page', links >= 2 ? 'good' : links === 1 ? 'ok' : 'bad', `${measured?.inboundIsLowerBound ? 'At least ' : ''}${links} other page${links === 1 ? '' : 's'} on your store link here.`);
  const schemaId = type === 'product' ? 'product' : type === 'collection' ? 'collection' : type === 'article' ? 'article' : id === 'pg-faq' ? 'faq' : 'breadcrumb';
  const sf = areaConfig('schema').features.find((f) => f.id === schemaId); const schemaOn = sf ? featureState(state, 'schema', sf).on : false;
  add('seo', 'schema', 'Structured data', schemaOn ? 'good' : type === 'product' ? 'ok' : 'bad', schemaOn ? `Rankvora adds ${sf?.title} schema to this ${what}.` : type === 'product' ? 'Only your theme’s Product markup is present. Switch on Product schema in SEO › Schema.' : `No ${sf?.title ?? ''} schema. Switch it on in SEO › Schema.`);

  // Content
  const target = TARGET[type] ?? 150; add('content', 'length', 'Text length', n >= target ? 'good' : n >= target / 2 ? 'ok' : 'bad', `${n} words. Aim for at least ${target} on a ${what}.`);
  if (kw) add('content', 'kw-intro', 'Focus keyword in the first paragraph', has(d.text.slice(0, 220), kw) ? 'good' : has(d.text, kw) ? 'ok' : 'bad', has(d.text.slice(0, 220), kw) ? 'The opening names what the page is about.' : has(d.text, kw) ? 'The keyword appears later. Mention it in the first two sentences.' : `“${kw}” does not appear in the text.`);
  if (kw && n) { const count = lc(d.text).split(lc(kw)).length - 1; const density = (count * kw.split(/\s+/).length / n) * 100; add('content', 'density', 'Keyword use', density > 3 ? 'bad' : density >= 0.5 ? 'good' : count ? 'ok' : 'bad', count ? `Used ${count} time${count === 1 ? '' : 's'} (${density.toFixed(1)}% of the text).${density > 3 ? ' That reads as stuffing; use it less.' : ''}` : 'The keyword is not used in the text.'); }
  if (type === 'article' || type === 'page') add('content', 'headings', 'Subheadings', d.headings >= 2 ? 'good' : d.headings === 1 ? 'ok' : n < 150 ? 'ok' : 'bad', `${d.headings} subheading${d.headings === 1 ? '' : 's'}. Break long text into sections readers can scan.`);
  const sentences = d.text.split(/[.!?]+\s/).filter((x) => x.trim()); const avg = sentences.length ? n / sentences.length : 0;
  add('content', 'sentences', 'Sentence length', !n ? 'bad' : avg <= 20 ? 'good' : avg <= 26 ? 'ok' : 'bad', n ? `${avg.toFixed(0)} words per sentence on average. Under 20 is easy to read.` : 'There is no text yet.');
  const long = d.text.split(/\n\n+/).filter((x) => words(x) > 150).length; add('content', 'paragraphs', 'Paragraph length', !n ? 'bad' : long ? 'ok' : 'good', long ? `${long} paragraph${long === 1 ? ' is' : 's are'} longer than 150 words.` : 'No paragraph is too long.');
  const dup = state.results.find((r) => r.issueId === 'near-identical')?.affectedIds.includes(id); if (type === 'product') add('content', 'unique', 'Unique text', dup ? 'bad' : n ? 'good' : 'bad', dup ? 'This description is nearly the same as another product’s.' : n ? 'No other product shares this text.' : 'There is no description.');

  // AI search (AEO and GEO)
  const first = sentences[0] ?? ''; add('ai', 'answer-first', 'Opens with a direct answer', first && words(first) <= 30 && /\b(is|are|comes|measures|ships)\b/i.test(first) ? 'good' : first ? 'ok' : 'bad', first ? 'Assistants quote the first sentence. It should say plainly what this is.' : 'There is no text for an assistant to quote.');
  const covered = subjectsCovered(d.text); add('ai', 'questions', 'Answers what shoppers ask', covered >= 4 ? 'good' : covered >= 2 ? 'ok' : 'bad', `Covers ${covered} of 6 common questions: size, care, shipping, returns or warranty, where it is made, who it suits.`);
  const numbers = (d.text.match(/\d+/g) ?? []).length; add('ai', 'facts', 'Specific facts', numbers >= 3 ? 'good' : numbers ? 'ok' : 'bad', `${numbers} figure${numbers === 1 ? '' : 's'} in the text (sizes, prices, times). Assistants prefer pages that state facts they can repeat.`);
  if (p) add('ai', 'identifiers', 'Product identifiers', p.gtin && p.category ? 'good' : p.gtin || p.category ? 'ok' : 'bad', `${p.gtin ? 'GTIN set' : 'No GTIN'}, ${p.category ? 'category set' : 'no product category'}. Shopping agents match products by these.`);
  else add('ai', 'brand', 'Names your brand', has(d.text, state.store.name) ? 'good' : 'ok', has(d.text, state.store.name) ? 'The text names the store, so a quote stays attributed to you.' : `The text never says “${state.store.name}”.`);
  const faq = areaConfig('schema').features.find((f) => f.id === 'faq'); const faqOn = faq ? featureState(state, 'schema', faq).on : false; add('ai', 'faq', 'Question and answer markup', faqOn ? 'good' : /\?/.test(d.text) ? 'ok' : 'bad', faqOn ? 'FAQ schema is on, so questions on the page are marked up.' : 'FAQ schema is off. Switch it on in SEO › Schema.');
  const updated = p?.updatedAt ?? a?.updatedAt ?? state.collections.find((x) => x.id === id)?.updatedAt ?? state.pages.find((x) => x.id === id)?.updatedAt; const age = updated ? (Date.now() - new Date(updated).getTime()) / 86400000 : null;
  if (age === null || Number.isNaN(age)) add('ai', 'fresh', 'Recently updated', 'unknown', 'Shopify did not say when this was last changed.');
  else add('ai', 'fresh', 'Recently updated', age <= 180 ? 'good' : age <= 365 ? 'ok' : 'bad', `Last updated ${Math.round(age)} days ago. Assistants favour pages that look current.`);
  const policy = state.onboarding.setup.crawlerPolicy; add('ai', 'crawl', 'AI crawlers can read this page', policy === 'block-all' ? 'bad' : 'good', policy === 'block-all' ? 'AI crawlers are blocked in onboarding, so assistants cannot read your store.' : 'AI crawlers are allowed.');

  const rate = (tab: ScoreTab) => { const list = checks.filter((c) => c.tab === tab && c.status !== 'unknown'); return list.length ? Math.round((list.reduce((s, c) => s + (c.status === 'good' ? 1 : c.status === 'ok' ? 0.5 : 0), 0) / list.length) * 100) : 0; };
  const content = rate('content'); const seo = rate('seo'); const ai = rate('ai');
  return { checks, content, seo, ai, overall: Math.round(seo * 0.4 + content * 0.35 + ai * 0.25) };
}
/** Score of a page as it is saved. */
export function savedScore(state: DemoState, type: ResourceType, id: string): PageScore | null { const d = savedDraft(state, type, id); return d ? scorePage(state, type, id, d) : null; }
