import type { AuditCheck, SubPillarEvidenceRow, SubPillarFindingResult, SubPillarResult } from '../../types.js';
import { unavailableResult } from '../../types.js';
import { scoreSubPillar } from '../../scoring.js';
import type { StoreSnapshot } from '../../store-data/types.js';
import type { CrawledPage, CrawlImage } from '../../storefront/types.js';
import { crawlUnavailableSentence, pageLabel } from '../shared/crawl.js';
import { formatCount, takeEvidenceSample } from '../seo/page-inventory.js';

/**
 * ─── Speed · Theme weight / fonts / lazy-load ────────────────────────
 * Scores the MAIN theme's shippable payload from real Admin API data: every file under
 * `assets/` with its byte size (read via the already-granted `read_themes` scope).
 *
 * WHAT IS MEASURED: the theme's own JS, CSS and font assets — the code the theme can serve to
 * every visitor. Individual heavy files are the unit: one 300KB script is one problem with one
 * owner, which is more actionable than a single opaque total.
 *
 * LAZY LOADING is read from the storefront pages the crawl loaded, when it ran: images far enough
 * down a page that a shopper has not seen them yet should carry loading="lazy" (or be loaded by a
 * script, `data-src`). Each page with images to defer is one more unit beside the files.
 *
 * HONEST LIMITS, disclosed in the summary:
 *   · Which assets a given page actually loads is a rendered-page question. This check scores
 *     what EXISTS in the theme.
 *   · Where the first screen ends cannot be known from HTML. The first images in the page are
 *     taken to be on it, generously, and a page is reported only for several eager ones below.
 *   · Sizes are pre-compression bytes as stored; CDN gzip/brotli will deliver less. Thresholds
 *     are set with that in mind.
 *
 * THRESHOLDS (heuristics, documented, not ranking rules):
 *   JS  file  > 100 KB   Heavy Script
 *   CSS file  > 120 KB   Heavy Stylesheet
 *   font file > 150 KB   Heavy Font (usually an unsubset family)
 *   page      3 or more images below the first 5 loading at once   Eager Images
 * The merchant may also set a budget for all three kinds of file together on the page's settings.
 */

export const JS_HEAVY_BYTES = 100 * 1024;
export const CSS_HEAVY_BYTES = 120 * 1024;
export const FONT_HEAVY_BYTES = 150 * 1024;

/** Images at the top of a page's HTML that are taken to be on screen when it opens. */
const ABOVE_FOLD_IMAGES = 5;
/** A page is reported from this many images below those loading at once. */
const EAGER_IMAGES_MIN = 3;
/** Declared this small in both directions, an image is an icon: nothing is gained by deferring it. */
const ICON_MAX_PX = 64;

const LEAN = 'Lean';
const EAGER_IMAGES = 'Eager Images';
const OVER_BUDGET = 'Over Budget';
const HEAVY_SCRIPT = 'Heavy Script';
const HEAVY_CSS = 'Heavy Stylesheet';
const HEAVY_FONT = 'Heavy Font';

type Kind = 'js' | 'css' | 'font' | 'other';

export function kindOf(filename: string, contentType: string | null): Kind {
  if (/\.(js|mjs)(\.liquid)?$/i.test(filename) || /javascript/i.test(contentType ?? '')) return 'js';
  if (/\.css(\.liquid)?$/i.test(filename) || /text\/css/i.test(contentType ?? '')) return 'css';
  if (/\.(woff2?|ttf|otf|eot)$/i.test(filename) || /font/i.test(contentType ?? '')) return 'font';
  return 'other';
}

const kb = (bytes: number) => `${(bytes / 1024).toFixed(1)} KB`;
const mb = (bytes: number) => `${(bytes / (1024 * 1024)).toFixed(2)} MB`;

/** Whether a browser opening the page fetches this image as a picture worth deferring. */
function isContentImage(image: CrawlImage): boolean {
  if (image.inert || !image.src) return false;
  // An inline `data:` image costs no request. A script-loaded one wears it as a placeholder.
  if (image.src.startsWith('data:') && !image.scriptLazy) return false;
  const width = Number(image.width);
  const height = Number(image.height);
  return !(width > 0 && width <= ICON_MAX_PX && height > 0 && height <= ICON_MAX_PX);
}

interface LazyPage {
  page: CrawledPage;
  below: number;
  eager: number;
}

/** The loaded pages that have images below the first screen, and how many of those load at once. */
function lazyLoadingByPage(pages: CrawledPage[]): LazyPage[] {
  const seen = new Set<string>();
  const result: LazyPage[] = [];
  for (const page of pages) {
    if (seen.has(page.finalUrl)) continue;
    seen.add(page.finalUrl);
    const below = page.images.filter(isContentImage).slice(ABOVE_FOLD_IMAGES);
    if (below.length === 0) continue;
    const eager = below.filter((image) => image.loading?.trim().toLowerCase() !== 'lazy' && !image.scriptLazy).length;
    result.push({ page, below: below.length, eager });
  }
  return result;
}

export const themeWeightCheck: AuditCheck = {
  id: 'speed.theme-weight',
  pillar: 'speed',
  subPillar: 'theme-weight',

  execute(snapshot: StoreSnapshot): SubPillarResult {
    if (!snapshot.coverage.theme || !snapshot.theme) {
      return unavailableResult('theme-weight', 'Rankvora AI could not read the store’s theme, so theme weight could not be measured.');
    }

    // Only code/font payload is scored; theme images are merchandising content with their own
    // sub-pillar, and scoring them here would double-count.
    const assets = snapshot.theme.assets
      .map((asset) => ({ ...asset, kind: kindOf(asset.filename, asset.contentType) }))
      .filter((asset) => asset.kind !== 'other');

    if (assets.length === 0) {
      return unavailableResult('theme-weight', 'The theme exposes no JS, CSS or font assets to measure.');
    }

    const counts: Record<string, number> = { [LEAN]: 0, [HEAVY_SCRIPT]: 0, [HEAVY_CSS]: 0, [HEAVY_FONT]: 0 };
    const rows: SubPillarEvidenceRow[] = [];
    const totals = { js: 0, css: 0, font: 0 };

    for (const asset of assets) {
      totals[asset.kind as 'js' | 'css' | 'font'] += asset.size;
      const status =
        asset.kind === 'js' && asset.size > JS_HEAVY_BYTES ? HEAVY_SCRIPT
        : asset.kind === 'css' && asset.size > CSS_HEAVY_BYTES ? HEAVY_CSS
        : asset.kind === 'font' && asset.size > FONT_HEAVY_BYTES ? HEAVY_FONT
        : LEAN;
      counts[status] += 1;

      rows.push({
        id: `asset:${asset.filename}`,
        status,
        facet: asset.kind.toUpperCase(),
        cells: {
          url: asset.filename,
          pageType: asset.kind.toUpperCase(),
          title: asset.filename.replace(/^assets\//, ''),
          length: Math.round(asset.size / 1024),
        },
        current: { label: 'Asset size', value: kb(asset.size), meta: asset.filename },
      });
    }

    const analyzed = assets.length;
    const healthy = counts[LEAN];
    const findings: SubPillarFindingResult[] = [];
    const lift = (n: number) => Math.round((n / analyzed) * 100);

    const heavyEntries: Array<[string, string, number, string]> = [
      [HEAVY_SCRIPT, 'scripts', JS_HEAVY_BYTES, 'Large scripts block the main thread while they parse and execute; splitting or deferring them is usually the single biggest theme-side win.'],
      [HEAVY_CSS, 'stylesheets', CSS_HEAVY_BYTES, 'Oversized stylesheets delay first render on every page, since CSS blocks paint until it is downloaded and parsed.'],
      [HEAVY_FONT, 'font files', FONT_HEAVY_BYTES, 'Fonts this large are usually unsubset full families; the browser stalls text rendering while they download.'],
    ];
    for (const [status, noun, threshold, why] of heavyEntries) {
      if (counts[status] === 0) continue;
      findings.push({
        title: `Theme ${noun} over ${Math.round(threshold / 1024)} KB`,
        severity: 'medium',
        affectedCount: counts[status],
        affectedLabel: noun,
        scoreLift: lift(counts[status]),
        resolutionType: 'theme',
        problem: `${formatCount(counts[status])} theme ${noun} exceed ${Math.round(threshold / 1024)} KB each.`,
        why,
        recommendation: `Minify, split, subset or lazy-load the flagged ${noun}; remove any that no template still uses.`,
        evidence: [`${formatCount(counts[status])} of ${formatCount(analyzed)} theme assets are over the ${noun} threshold.`],
        details: { issueType: status, population: analyzed },
      });
    }

    const totalBytes = totals.js + totals.css + totals.font;
    const budget = snapshot.settings?.themeBudgetBytes ?? null;
    const overBudget = budget !== null && totalBytes > budget;
    if (overBudget) {
      const row: SubPillarEvidenceRow = {
        id: 'budget:theme',
        status: OVER_BUDGET,
        facet: 'Total',
        cells: { url: null, pageType: 'All files', title: 'JavaScript, CSS and fonts together', length: Math.round(totalBytes / 1024) },
        current: { label: 'Theme code and fonts', value: mb(totalBytes), meta: `budget ${mb(budget)}` },
      };
      rows.push(row);
      findings.push({
        title: 'Theme code and fonts over your budget',
        severity: 'medium',
        affectedCount: 1,
        affectedLabel: 'theme',
        scoreLift: 0,
        resolutionType: 'theme',
        problem: `The theme’s JavaScript, CSS and font files come to ${mb(totalBytes)}, over the ${mb(budget)} budget set on this page.`,
        why: 'The more code and fonts a theme carries, the more there is to download, parse and keep up to date, whether or not a given page needs it.',
        recommendation: 'Remove files no template uses, then minify and subset what stays.',
        evidence: [`JS ${kb(totals.js)}, CSS ${kb(totals.css)}, fonts ${kb(totals.font)}.`],
        details: { issueType: OVER_BUDGET },
        evidenceRows: [row],
      });
    }

    // Lazy loading, from the storefront pages the crawl loaded.
    const notCrawled = crawlUnavailableSentence(snapshot, 'lazy loading');
    const lazyPages = notCrawled === null ? lazyLoadingByPage(snapshot.crawl!.pages) : [];
    const lazyRows: SubPillarEvidenceRow[] = lazyPages.map(({ page, below, eager }) => ({
      id: `lazy:${page.finalUrl}`,
      status: eager >= EAGER_IMAGES_MIN ? EAGER_IMAGES : LEAN,
      facet: 'Page images',
      cells: { url: page.finalUrl, pageType: 'Page images', title: pageLabel(page), length: null },
      current: { label: 'Images below the first screen', value: `${eager} of ${below} load at once`, meta: pageLabel(page) },
    }));
    rows.push(...lazyRows);
    const flagged = lazyRows.filter((row) => row.status === EAGER_IMAGES);
    if (flagged.length > 0) {
      findings.push({
        title: 'Images loaded before a shopper reaches them',
        severity: 'low',
        affectedCount: flagged.length,
        affectedLabel: 'pages',
        scoreLift: Math.round((flagged.length / (analyzed + lazyPages.length)) * 100),
        resolutionType: 'theme',
        problem: `${formatCount(flagged.length)} of the storefront pages Rankvora AI loaded have ${EAGER_IMAGES_MIN} or more images below the first screen without loading="lazy".`,
        why: 'Images nobody has scrolled to yet compete with the ones on screen for bandwidth, which delays what the shopper came to see.',
        recommendation: 'Add loading="lazy" to the images further down in the theme’s templates (Liquid: image_tag with loading: \'lazy\'), and leave the first ones as they are.',
        evidence: lazyPages
          .filter((entry) => entry.eager >= EAGER_IMAGES_MIN)
          .slice(0, 5)
          .map((entry) => `${pageLabel(entry.page)}: ${entry.eager} of ${entry.below} images below the first ${ABOVE_FOLD_IMAGES} load at once.`),
        details: { issueType: EAGER_IMAGES, population: lazyPages.length },
        evidenceRows: flagged,
      });
    }

    const lazySentence = notCrawled
      ?? (lazyPages.length === 0
        ? `No loaded page had more than ${ABOVE_FOLD_IMAGES} images, so there was no lazy loading to check.`
        : `${formatCount(lazyPages.length - flagged.length)} of ${formatCount(lazyPages.length)} loaded pages defer the images below the first screen (taken to be the first ${ABOVE_FOLD_IMAGES} images in the page).`);
    const heavyFiles = analyzed - healthy;

    return {
      subPillar: 'theme-weight',
      status: 'ok',
      score: scoreSubPillar(analyzed + lazyPages.length, healthy + lazyPages.length - flagged.length, findings),
      analyzedCount: analyzed,
      healthyCount: healthy,
      details: {
        status: 'ok',
        summary: `${formatCount(healthy)} of ${formatCount(analyzed)} theme assets are lean (${snapshot.theme.name ? `theme “${snapshot.theme.name}”: ` : ''}JS ${kb(totals.js)}, CSS ${kb(totals.css)}, fonts ${kb(totals.font)}). Sizes are stored bytes from the Admin API; which files each page loads is not measured. ${lazySentence}${snapshot.theme.assetsTruncated ? ' Asset listing was truncated.' : ''}`,
        healthChip: `${((healthy / analyzed) * 100).toFixed(1)}% healthy`,
        contextLabel: 'Total JS + CSS',
        contextValue: kb(totals.js + totals.css),
        // Files and pages are counted apart, so "Issues" never reads as that many files.
        ...(lazyPages.length > 0
          ? {
              issueCount: heavyFiles + flagged.length + (overBudget ? 1 : 0),
              issueUnits: [
                { unit: 'asset', flagged: heavyFiles, of: analyzed },
                { unit: 'page', flagged: flagged.length, of: lazyPages.length },
              ],
            }
          : {}),
        healthyStatus: LEAN,
        evidenceRows: takeEvidenceSample(rows, LEAN),
      },
      findings,
    };
  },
};
