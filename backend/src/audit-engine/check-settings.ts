/**
 * ─── Merchant settings the analysis reads ────────────────────────────
 * The Settings panel on a page saves its values under (store, page slug) in `page_settings`. The
 * controls are declared in frontend/src/data/pageSettings.registry.ts, and each one is turned into
 * the number a check uses here — the two files must be kept in step.
 *
 * Only an option the panel offers is honoured. Anything else — nothing saved, or a leftover of a
 * control that has since been removed — gives the default, so a store that never saved a setting is
 * analysed exactly as it was before these were read.
 */

export interface CheckSettings {
  /** The merchant's statement of the text their theme adds after every title. Used only where that
   * cannot be measured from the storefront. null when none was entered. */
  titleBrand: string | null;
  productDescriptionMinWords: number;
  collectionDescriptionMinWords: number;
  /** Similarity, 0-1, from which two product descriptions are reported as potential duplicates. */
  duplicateThreshold: number;
  /** An article last updated longer ago than this is no longer fresh. */
  blogAgingAfterDays: number;
  /** Fewer images than this is a thin gallery. */
  mediaMinimumImages: number;
  /** Whether a product with enough images but no video is reported too. */
  mediaVideoRequired: boolean;
  /** Ceiling on the theme's JavaScript, CSS and font files together. null when no budget is set. */
  themeBudgetBytes: number | null;
}

export const DEFAULT_CHECK_SETTINGS: Readonly<CheckSettings> = {
  titleBrand: null,
  productDescriptionMinWords: 50,
  collectionDescriptionMinWords: 50,
  duplicateThreshold: 0.6,
  blogAgingAfterDays: 90,
  mediaMinimumImages: 3,
  mediaVideoRequired: false,
  themeBudgetBytes: null,
};

/** The longest brand suffix honoured; the panel's field stops at the same length. */
export const MAX_TITLE_BRAND_LENGTH = 50;

/** The page slugs whose saved settings are read. */
export const CHECK_SETTING_SLUGS = [
  'title-tags',
  'content/product-descriptions',
  'content/collection-descriptions',
  'content/dup-templated',
  'content/blog-freshness',
  'content/media-richness',
  'speed/theme-weight',
] as const;

type CheckSettingSlug = (typeof CHECK_SETTING_SLUGS)[number];

const MB = 1024 * 1024;

/** What a stored option means, or the fallback when it is not one the panel offers. */
function choice<T>(value: unknown, options: Record<string, T>, fallback: T): T {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(options, value) ? options[value]! : fallback;
}

function brandSuffix(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const text = value.replace(/\s+/g, ' ').trim();
  return text && text.length <= MAX_TITLE_BRAND_LENGTH ? text : null;
}

/** The saved values of each page, as the settings the checks use. */
export function parseCheckSettings(pages: Partial<Record<CheckSettingSlug, unknown>>): CheckSettings {
  const read = (slug: CheckSettingSlug, key: string): unknown => {
    const values = pages[slug];
    return values && typeof values === 'object' ? (values as Record<string, unknown>)[key] : undefined;
  };
  const defaults = DEFAULT_CHECK_SETTINGS;

  return {
    titleBrand: brandSuffix(read('title-tags', 'titleBrand')),
    productDescriptionMinWords: choice(
      read('content/product-descriptions', 'productDescriptionMinWords'),
      { '50 words': 50, '80 words': 80, '120 words': 120 },
      defaults.productDescriptionMinWords,
    ),
    collectionDescriptionMinWords: choice(
      read('content/collection-descriptions', 'collectionDescriptionMinWords'),
      { '30 words': 30, '50 words': 50, '60 words': 60, '100 words': 100 },
      defaults.collectionDescriptionMinWords,
    ),
    duplicateThreshold: choice(
      read('content/dup-templated', 'duplicateSimilarityThreshold'),
      { '60%': 0.6, '70%': 0.7, '80%': 0.8, '90%': 0.9 },
      defaults.duplicateThreshold,
    ),
    blogAgingAfterDays: choice(
      read('content/blog-freshness', 'blogAgingMonths'),
      { '3 months': 90, '6 months': 180, '9 months': 270, '12 months': 365 },
      defaults.blogAgingAfterDays,
    ),
    mediaMinimumImages: choice(
      read('content/media-richness', 'mediaMinimumImages'),
      { '3 images': 3, '4 images': 4, '6 images': 6 },
      defaults.mediaMinimumImages,
    ),
    mediaVideoRequired: read('content/media-richness', 'mediaVideoRecommended') === true,
    themeBudgetBytes: choice(
      read('speed/theme-weight', 'themeBudgetMb'),
      { '2 MB': 2 * MB, '3 MB': 3 * MB, '4 MB': 4 * MB },
      defaults.themeBudgetBytes,
    ),
  };
}
