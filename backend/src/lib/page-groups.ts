/**
 * ─── What kind of page an assistant read ─────────────────────────────
 * Sorts a cited page's domain into a few groups a merchant can act on differently: their own store, a
 * named competitor, a marketplace, editorial and reviews, community, video, reference.
 *
 * The lists are of well-known sites only. A site that is on none of them is "other" — a group is never
 * guessed from what a page might contain.
 */

export const PAGE_GROUPS = ['store', 'competitor', 'marketplace', 'editorial', 'community', 'video', 'reference', 'other'] as const;
export type PageGroup = (typeof PAGE_GROUPS)[number];

const MARKETPLACES = [
  'etsy.com', 'walmart.com', 'aliexpress.com', 'alibaba.com', 'target.com', 'bestbuy.com', 'temu.com', 'flipkart.com',
  'daraz.pk', 'noon.com', 'rakuten.com', 'shop.app', 'faire.com', 'wayfair.com', 'zalando.com', 'allegro.pl',
];
/** Marketplaces that trade under many country endings. */
const MARKETPLACE_FAMILIES = /(^|\.)(amazon|ebay|mercadolibre|mercadolivre)\.[a-z]{2,3}(\.[a-z]{2})?$/;

const EDITORIAL = [
  'nytimes.com', 'cnet.com', 'techradar.com', 'tomsguide.com', 'forbes.com', 'businessinsider.com', 'theguardian.com',
  'bbc.com', 'bbc.co.uk', 'consumerreports.org', 'trustpilot.com', 'sitejabber.com', 'yelp.com', 'goodhousekeeping.com',
  'thespruce.com', 'byrdie.com', 'allure.com', 'verywellhealth.com', 'verywellfit.com', 'healthline.com',
  'medicalnewstoday.com', 'gq.com', 'vogue.com', 'menshealth.com', 'womenshealthmag.com', 'rtings.com', 'theverge.com',
  'wired.com', 'engadget.com', 'which.co.uk', 'independent.co.uk', 'nymag.com', 'usatoday.com', 'cnn.com',
  'seriouseats.com', 'outdoorgearlab.com', 'dermstore.com',
];
const COMMUNITY = [
  'reddit.com', 'quora.com', 'facebook.com', 'instagram.com', 'x.com', 'twitter.com', 'pinterest.com', 'linkedin.com',
  'tiktok.com', 'threads.net', 'stackexchange.com', 'stackoverflow.com', 'discord.com', 'medium.com', 'substack.com',
];
const VIDEO = ['youtube.com', 'youtu.be', 'vimeo.com', 'twitch.tv'];
const REFERENCE = ['wikipedia.org', 'britannica.com', 'wikihow.com', 'who.int'];

/** True for the domain itself and for anything under it. */
export function isUnder(domain: string, parent: string): boolean {
  return domain === parent || domain.endsWith(`.${parent}`);
}

const listed = (domain: string, list: readonly string[]) => list.some((parent) => isUnder(domain, parent));

export function pageGroup(domain: string, own: readonly string[], competitors: readonly string[]): PageGroup {
  const name = domain.toLowerCase().replace(/^www\./, '');
  if (listed(name, own)) return 'store';
  if (listed(name, competitors)) return 'competitor';
  if (listed(name, MARKETPLACES) || MARKETPLACE_FAMILIES.test(name)) return 'marketplace';
  if (listed(name, VIDEO)) return 'video';
  if (listed(name, COMMUNITY) || /^(forum|forums|community)\./.test(name)) return 'community';
  if (listed(name, REFERENCE) || /\.(gov|edu)(\.[a-z]{2})?$/.test(name)) return 'reference';
  if (listed(name, EDITORIAL)) return 'editorial';
  return 'other';
}
