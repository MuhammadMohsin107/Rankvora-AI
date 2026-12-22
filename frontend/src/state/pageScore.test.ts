import { describe, expect, it } from 'vitest';
import { createEmptyLiveState } from './backendSync';
import { scorePage, savedDraft } from './seoScore';
import { fmtPrice } from '../lib/format';
import type { Product } from './types';

// The page score of a product on a connected store counts only what the server measured. A figure nobody measured
// is shown as "not measured" and left out of every score; it is never filled in.
const product = (over: Partial<Product> = {}): Product => ({
  id: '1', handle: 'blue-mug', title: 'Blue mug', type: 'Mugs', material: '', color: '', collectionIds: [], price: 615, variants: [], description: 'A mug.',
  seoTitle: '', seoDescription: '', imageAlt: '', imageCount: 1, status: 'active', locale: 'en', updatedAt: '', category: '', attributes: {}, inventory: 1, metafields: {}, ...over,
});

function score(p: Product, measured?: { inboundLinks: number | null; inboundIsLowerBound?: boolean }) {
  const state = createEmptyLiveState(null);
  state.products = [p];
  const draft = savedDraft(state, 'product', p.id)!;
  return scorePage(state, 'product', p.id, draft, measured);
}
const check = (s: ReturnType<typeof score>, id: string) => s.checks.find((c) => c.id === id)!;

describe('internal links to a product page', () => {
  it('is not measured when no link scan can say, and is left out of the SEO score', () => {
    const metaSet = { seoTitle: 'Blue stoneware mug | Cedar & Loom', seoDescription: 'x'.repeat(140), imageAlt: 'A blue stoneware mug' };
    const without = score(product(metaSet), { inboundLinks: null });
    expect(check(without, 'links').status).toBe('unknown');
    const withLinks = score(product(metaSet), { inboundLinks: 0 });
    expect(check(withLinks, 'links').status).toBe('bad');
    // One check fewer in the average, so the score rises; the unmeasured check does not count as a failure.
    expect(without.seo).toBeGreaterThan(withLinks.seo);
  });

  it('uses the measured count, whatever the price or collections are', () => {
    const a = score(product({ price: 1, collectionIds: [] }), { inboundLinks: 3 });
    const b = score(product({ price: 2, collectionIds: ['x', 'y', 'z'] }), { inboundLinks: 3 });
    expect(check(a, 'links')).toMatchObject({ status: 'good', detail: '3 other pages on your store link here.' });
    expect(check(b, 'links').status).toBe('good');
    expect(check(score(product(), { inboundLinks: 1 }), 'links').status).toBe('ok');
  });

  it('says "at least" when the scan stopped counting early, so a floor is not shown as the exact figure', () => {
    const floor = score(product(), { inboundLinks: 2000, inboundIsLowerBound: true });
    expect(check(floor, 'links')).toMatchObject({ status: 'good', detail: 'At least 2000 other pages on your store link here.' });
  });
});

describe('what is never guessed', () => {
  it('has no focus keyword unless the merchant chose one, and no invented link count', () => {
    const s = score(product({ material: 'Oak', type: 'Dining Table', price: 7 }));
    expect(check(s, 'kw').status).toBe('bad');
    expect(check(s, 'links').status).toBe('unknown');
    expect(check(s, 'schema').status).toBe('unknown');
    expect(check(s, 'crawl').status).toBe('unknown');
  });
});

describe('how recently a product was updated', () => {
  it('reads the date Shopify gave', () => {
    const recent = new Date(Date.now() - 10 * 86400000).toISOString();
    const old = new Date(Date.now() - 800 * 86400000).toISOString();
    expect(check(score(product({ updatedAt: recent }), { inboundLinks: null }), 'fresh').status).toBe('good');
    expect(check(score(product({ updatedAt: old }), { inboundLinks: null }), 'fresh').status).toBe('bad');
  });

  it('is not measured when Shopify gave no date, not a failure and not "just now"', () => {
    expect(check(score(product({ updatedAt: '' }), { inboundLinks: null }), 'fresh').status).toBe('unknown');
  });
});

describe('meta fields', () => {
  it('score what Shopify holds', () => {
    const empty = score(product(), { inboundLinks: null });
    expect(check(empty, 'desc-length').status).toBe('bad');
    const set = score(product({ seoTitle: 'Blue stoneware mug | Cedar & Loom', seoDescription: 'x'.repeat(140), imageAlt: 'A blue stoneware mug' }), { inboundLinks: null });
    expect(check(set, 'desc-length').status).toBe('good');
    expect(check(set, 'title-length').status).toBe('good');
    expect(check(set, 'alt').status).not.toBe('bad');
  });
});

describe('prices', () => {
  it('are written in the store currency, with cents only when there are some', () => {
    const plain = (text: string) => text.replace(/\s/g, ' ');
    expect(plain(fmtPrice(615, 'PKR'))).toBe('PKR 615');
    expect(plain(fmtPrice(12.5, 'PKR'))).toBe('PKR 12.50');
    expect(fmtPrice(615, 'USD')).toBe('$615');
    expect(plain(fmtPrice(9, 'NOT-A-CODE'))).toBe('NOT-A-CODE 9');
  });
});
