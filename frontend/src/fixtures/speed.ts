import type { SpeedTemplate, SpeedTest } from '../state/types';
import { daysAgo } from './util';

export const speedTemplates: SpeedTemplate[] = [
  { id: 'tpl-home', name: 'Home', sampleUrl: '/', urlsRepresented: 1 },
  { id: 'tpl-product', name: 'Product', sampleUrl: '/products/hudson-oak-dining-table', urlsRepresented: 240 },
  { id: 'tpl-collection', name: 'Collection', sampleUrl: '/collections/living-room', urlsRepresented: 12 },
  { id: 'tpl-article', name: 'Article', sampleUrl: '/blogs/journal/oak-vs-walnut-which-wood-is-right-for-your-home', urlsRepresented: 24 },
  { id: 'tpl-page', name: 'Page', sampleUrl: '/pages/shipping', urlsRepresented: 8 },
];
const base: Record<string, { lcp: number; cls: number; tbt: number; fcp: number; si: number; ttfb: number; el: string }> = {
  'tpl-home': { lcp: 4.1, cls: 0.06, tbt: 380, fcp: 1.9, si: 4.4, ttfb: 0.42, el: 'img.hero__image (2400×1600 jpg, 1.4 MB)' },
  'tpl-product': { lcp: 4.6, cls: 0.09, tbt: 640, fcp: 2.1, si: 5.1, ttfb: 0.48, el: 'img.product__media (2400×2400 jpg, 1.9 MB)' },
  'tpl-collection': { lcp: 3.3, cls: 0.04, tbt: 410, fcp: 1.7, si: 3.9, ttfb: 0.44, el: 'img.card__image (first product tile)' },
  'tpl-article': { lcp: 2.4, cls: 0.02, tbt: 190, fcp: 1.4, si: 2.8, ttfb: 0.39, el: 'h1.article__title' },
  'tpl-page': { lcp: 2.1, cls: 0.01, tbt: 160, fcp: 1.3, si: 2.4, ttfb: 0.38, el: 'h1.page__title' },
};
export function buildSpeedTests(): SpeedTest[] {
  const tests: SpeedTest[] = [];
  speedTemplates.forEach((t) => { const b = base[t.id]; (['mobile', 'desktop'] as const).forEach((device) => { [0, 7, 14, 21].forEach((age, run) => { const f = device === 'desktop' ? 0.55 : 1; const drift = run * 0.08;
    tests.push({ id: `st-${t.id}-${device}-${run}`, templateId: t.id, url: t.sampleUrl, device, runAt: daysAgo(age + 1), lab: { lcp: +(b.lcp * f + drift).toFixed(1), cls: +(b.cls * (device === 'desktop' ? 0.6 : 1)).toFixed(2), tbt: Math.round(b.tbt * f + run * 20), fcp: +(b.fcp * f).toFixed(1), speedIndex: +(b.si * f + drift).toFixed(1), ttfb: Math.round(b.ttfb * 1000) },
      field: t.id === 'tpl-product' || t.id === 'tpl-home' ? { lcp: t.id === 'tpl-product' ? 3.4 : 2.9, cls: 0.07, inp: t.id === 'tpl-product' ? 210 : 165, sampleSize: t.id === 'tpl-product' ? 1240 : 890, period: 'Last 28 days' } : null,
      opportunities: [{ id: 'op1', title: 'Properly size the hero image', savingsMs: t.id === 'tpl-product' ? 1900 : 1100, detail: `${b.el} is served larger than its display size.`, resource: b.el.split(' ')[0] }, { id: 'op2', title: 'Remove unused JavaScript', savingsMs: 820, detail: 'currency-converter.js (180 KB, 0% used) and legacy-slider.js (104 KB, 0% used).', resource: 'currency-converter.js, legacy-slider.js' }, { id: 'op3', title: 'Eliminate render-blocking resources', savingsMs: 620, detail: 'reviews.css and converter-init.js block first paint.', resource: 'reviews.css, converter-init.js' }, { id: 'op4', title: 'Preload the LCP image', savingsMs: 400, detail: 'Add a preload hint with fetchpriority=high for the hero image.', resource: b.el.split(' ')[0] }],
      diagnostics: [{ label: 'Requests', value: t.id === 'tpl-product' ? '112' : '84' }, { label: 'Transfer size', value: t.id === 'tpl-product' ? '3.8 MB' : '2.6 MB' }, { label: 'DOM nodes', value: t.id === 'tpl-product' ? '1,940' : '1,120' }, { label: 'Third-party scripts', value: '7 (612 KB)' }, { label: 'Throttling', value: device === 'mobile' ? 'Simulated 4G, 4× CPU slowdown' : 'Cable, no CPU slowdown' }],
      elementLcp: b.el, longTasks: [{ source: 'reviews.js', ms: 310 }, { source: 'currency-converter.js', ms: 180 }, { source: 'theme.js', ms: 150 }] }); }); }); });
  return tests;
}
