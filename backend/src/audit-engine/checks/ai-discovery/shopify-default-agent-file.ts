/**
 * ─── Is this Shopify's own agent file? ───────────────────────────────
 * Since May 2026 Shopify serves /agents.md, /llms.txt and /llms-full.txt on every storefront. A
 * file answering at those addresses therefore no longer means the merchant published anything.
 * This tells the file Shopify writes apart from one that replaced it.
 *
 * Recognised by the wording of Shopify's default (its section headings and its "Platform" line), as
 * served by live stores. Shopify can reword that file; if it changes enough, a default file reads
 * as customised here until these markers are updated.
 */

const PLATFORM_SENTENCE = /the commerce platform powering millions of stores worldwide/i;

const SECTION_MARKERS = [
  /^#\s*Agent Instructions\s*[—–-]/im,
  /^##\s*Shop skill/im,
  /^##\s*UCP integration/im,
  /^##\s*Interaction guidelines/im,
  /^##\s*Read-only browsing/im,
  /^##\s*Platform\s*$/im,
];

export function isShopifyDefaultAgentFile(body: string): boolean {
  const sections = SECTION_MARKERS.filter((marker) => marker.test(body)).length;
  if (PLATFORM_SENTENCE.test(body)) return sections >= 2;
  return sections >= 5;
}
