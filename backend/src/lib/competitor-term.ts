/**
 * The name a competitor is looked for by in an assistant's answer, derived from the domain the
 * merchant entered: `aurora-coffee.co.uk` is looked for as "aurora coffee".
 *
 * It is a derivation, and the narrowest one available. Where a company trades under a name unlike its
 * domain this under-reports, which is the safe direction. Null when the name is too short to identify a
 * company: two characters would match inside ordinary words.
 */

/** Labels in front of a company's name that name a section of its site, not the company. */
const SECTION_LABELS = new Set(['www', 'shop', 'store', 'uk', 'us', 'eu', 'en', 'au', 'ca', 'de', 'fr']);

export function competitorTerm(domain: string): string | null {
  const host = domain.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').split('/')[0] ?? '';
  const labels = host.split('.');
  const label = labels.length > 2 && SECTION_LABELS.has(labels[0]!) ? labels[1] : labels[0];
  const term = (label ?? '').replace(/[-_]+/g, ' ').trim();
  return term.length >= 3 ? term : null;
}
