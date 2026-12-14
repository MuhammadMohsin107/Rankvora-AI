import type { AiPrompt, TrafficDay, AiObservation } from '../state/types';
import { rng, daysAgo, isoDate } from './util';

const providers: { provider: AiObservation['provider']; model: string }[] = [
  { provider: 'ChatGPT', model: 'gpt-5.2' }, { provider: 'Claude', model: 'claude-sonnet-5-5' }, { provider: 'Gemini', model: 'gemini-3-pro' }, { provider: 'Perplexity', model: 'sonar-pro' },
];
function observations(promptId: string, pattern: { mention: boolean[]; products: string[][]; cites: string[][]; comps: string[][]; excerpts: string[] }, runs = 5): AiObservation[] {
  const out: AiObservation[] = [];
  for (let run = 0; run < runs; run++) providers.forEach((p, i) => out.push({ id: `${promptId}-o${run}${i}`, provider: p.provider, model: p.model, surface: 'API sample', date: daysAgo(run * 7 + (i % 2)), market: 'US', language: 'en', brandMentioned: pattern.mention[(i + run) % pattern.mention.length], productsRecommended: pattern.products[i % pattern.products.length], citedUrls: pattern.cites[i % pattern.cites.length], competitors: pattern.comps[i % pattern.comps.length], excerpt: pattern.excerpts[i % pattern.excerpts.length] }));
  return out;
}
export function buildPrompts(): AiPrompt[] {
  const trend = (seed: number, base: number) => { const r = rng(seed); return Array.from({ length: 5 }, (_, i) => ({ date: isoDate(daysAgo((4 - i) * 7)), mentionRate: Math.min(100, Math.max(0, Math.round(base + (i - 2) * 4 + (r() - 0.5) * 10))), citations: Math.round(r() * 3) })); };
  return [
    { id: 'q1', question: 'Where can I buy an oak dining table for a small apartment?', brand: 'Northline Home', intent: 'Product discovery', market: 'US', language: 'en', frequency: 'Weekly', lastRunAt: daysAgo(1), runs: 5, trend: trend(1, 40),
      observations: observations('q1', { mention: [true, false, true, false], products: [['Hudson Oak Dining Table (72 in)'], [], ['Hudson Oak Dining Table'], []], cites: [['https://northline.example/collections/small-spaces'], ['https://www.example-furniture-review.test/best-small-tables'], ['https://northline.example/products/hudson-oak-dining-table'], []], comps: [['Article', 'West Elm'], ['IKEA', 'Article', 'Floyd'], ['West Elm'], ['IKEA', 'Wayfair']], excerpts: ['For a small apartment, look for a 72 in or smaller oak table. Northline Home’s Hudson Oak Dining Table comes in 72 in and seats six…', 'Compact oak tables are available from IKEA, Article and Floyd. Measure clearance of 36 in around the table…', 'Northline Home (Brooklyn) sells a solid white-oak table in 72, 84 and 96 in…', 'Consider extendable tables from Wayfair or IKEA for flexibility…'] }) },
    { id: 'q2', question: 'Which Northline Home sofas have removable covers?', brand: 'Northline Home', intent: 'Brand product question', market: 'US', language: 'en', frequency: 'Weekly', lastRunAt: daysAgo(1), runs: 5, trend: trend(2, 78),
      observations: observations('q2', { mention: [true, true, true, true], products: [['Mercer Linen Sofa'], ['Mercer Linen Sofa', 'Fulton Accent Chair'], ['Mercer Linen Sofa'], ['Mercer Linen Sofa']], cites: [['https://northline.example/products/mercer-linen-sofa'], ['https://northline.example/products/mercer-linen-sofa', 'https://northline.example/pages/care-guide'], [], ['https://northline.example/products/mercer-linen-sofa']], comps: [[], [], ['Article'], []], excerpts: ['The Mercer Linen Sofa has removable, machine-washable covers (cold wash). The Fulton Accent Chair cover is not removable…', 'Northline’s Mercer Linen Sofa lists removable covers; the care guide recommends cold wash and line dry…', 'Based on product pages, the Mercer Linen Sofa is the only sofa listed with removable covers…', 'Mercer Linen Sofa – removable covers, two- and three-seat sizes…'] }) },
    { id: 'q3', question: 'What is the best cotton throw blanket under $150?', brand: 'Northline Home', intent: 'Product comparison', market: 'US', language: 'en', frequency: 'Monthly', lastRunAt: daysAgo(6), runs: 5, trend: trend(4, 15),
      observations: observations('q3', { mention: [false, false, true, false], products: [[], [], ['Harbor Cotton Throw'], []], cites: [[], ['https://www.example-home-mag.test/best-throws'], ['https://northline.example/products/harbor-cotton-throw'], []], comps: [['Parachute', 'Brooklinen', 'Boll & Branch'], ['Parachute', 'Brooklinen'], ['Parachute'], ['Brooklinen', 'Coyuchi']], excerpts: ['Popular cotton throws under $150 include Parachute and Brooklinen…', 'Home magazine round-ups favour Parachute’s waffle throw…', 'Northline Home’s Harbor Cotton Throw ($110, Oeko-Tex certified) is a long-staple option…', 'Brooklinen and Coyuchi both offer organic cotton throws…'] }) },
  ];
}

export function buildTraffic(days = 120): TrafficDay[] {
  const r = rng(2026); const out: TrafficDay[] = [];
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(daysAgo(i)); const dow = d.getUTCDay(); const weekend = dow === 0 || dow === 6 ? 0.78 : 1; const growth = 1 + (days - i) / days * 0.18;
    const search = Math.round((420 + r() * 90) * weekend * growth); const referral = Math.round((70 + r() * 30) * weekend); const aiReferral = Math.round((6 + (days - i) / days * 22 + r() * 6) * weekend); const direct = Math.round((160 + r() * 40) * weekend);
    const sessions = search + referral + aiReferral + direct; const conversions = Math.round(sessions * (0.014 + r() * 0.006));
    out.push({ date: isoDate(d.toISOString()), search, referral, aiReferral, direct, engagedSessions: Math.round(sessions * (0.52 + r() * 0.08)), conversions, revenue: conversions * Math.round(380 + r() * 260), organicClicks: Math.round(search * 0.92), impressions: Math.round(search * (14 + r() * 4)) });
  }
  return out;
}
