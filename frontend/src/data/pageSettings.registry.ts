export type PageSettingValue = string | boolean;

export interface PageSettingField {
  key: string;
  label: string;
  type: 'text' | 'select' | 'toggle';
  source: 'Merchant config';
  /** What changing it does to the next analysis, shown with the field. */
  help: string;
  placeholder?: string;
  options?: readonly string[];
  /** The option in force until the merchant picks one, when that is not the first in the list. */
  defaultValue?: string;
  maxLength?: number;
}

export interface PageSettingsSection {
  id: string;
  title: string;
  fields: PageSettingField[];
}

export interface PageSettingsDefinition {
  title: string;
  /** Empty for a panel that holds only its page's own builder, which loads and saves by itself. */
  sections: PageSettingsSection[];
}

const settings = (title: string, sectionTitle: string, fields: PageSettingField[]): PageSettingsDefinition => ({
  title,
  sections: [{ id: 'client-rules', title: sectionTitle, fields }],
});

const selectField = (key: string, label: string, options: string[], help: string, defaultValue?: string): PageSettingField => ({
  key,
  label,
  type: 'select',
  source: 'Merchant config',
  options,
  help,
  ...(defaultValue ? { defaultValue } : {}),
});

/**
 * The settings each page offers.
 *
 * EVERY CONTROL HERE CHANGES WHAT THE NEXT ANALYSIS DOES. The backend reads these keys and options in
 * audit-engine/check-settings.ts, and the two must be kept in step — an option it does not know is
 * treated as unset. A page whose analysis has nothing the merchant can set has no entry, and shows no
 * Settings button: a control that is saved and read by nothing tells a merchant something changed when
 * it did not.
 */
export const subPillarSettingsRegistry: Record<string, PageSettingsDefinition> = {
  // Business details, and the templates themselves, belong to the builders on these two panels.
  schema: { title: 'Schema / JSON-LD settings', sections: [] },
  'image-alt-text': { title: 'Image alt text settings', sections: [] },

  'title-tags': settings('Title tag settings', 'Theme title', [
    {
      key: 'titleBrand',
      label: 'Brand suffix',
      type: 'text',
      source: 'Merchant config',
      placeholder: '| Your store name',
      maxLength: 50,
      help: 'The text your theme adds after every page title, separator included. It is counted in title lengths only where Rankvora AI cannot measure it from your storefront.',
    },
  ]),
  'content/product-descriptions': settings('Product description settings', 'Content standard', [
    selectField('productDescriptionMinWords', 'Minimum word count', ['50 words', '80 words', '120 words'], 'Product descriptions shorter than this are reported as too short.'),
  ]),
  'content/collection-descriptions': settings('Collection description settings', 'Collection copy rules', [
    selectField('collectionDescriptionMinWords', 'Minimum word count', ['30 words', '50 words', '60 words', '100 words'], 'Collection descriptions shorter than this are reported as too short.', '50 words'),
  ]),
  'content/dup-templated': settings('Duplicate content settings', 'Similarity rules', [
    selectField('duplicateSimilarityThreshold', 'Duplicate threshold', ['60%', '70%', '80%', '90%'], 'Descriptions at least this similar are reported as potential duplicates. From 90% they are always reported as highly templated.'),
  ]),
  'content/blog-freshness': settings('Blog freshness settings', 'Freshness rules', [
    selectField('blogAgingMonths', 'Aging after', ['3 months', '6 months', '9 months', '12 months'], 'Articles not updated for longer than this are reported as aging. More than a year is always stale.'),
  ]),
  'content/media-richness': settings('Media richness settings', 'Media standard', [
    selectField('mediaMinimumImages', 'Minimum image count', ['3 images', '4 images', '6 images'], 'Products with fewer images than this are reported as having a thin gallery.'),
    {
      key: 'mediaVideoRecommended',
      label: 'Recommend product video',
      type: 'toggle',
      source: 'Merchant config',
      help: 'Products with enough images but no video are reported too.',
    },
  ]),
  'speed/theme-weight': settings('Theme weight settings', 'Theme budgets', [
    selectField('themeBudgetMb', 'Theme code and font budget', ['No budget', '2 MB', '3 MB', '4 MB'], 'The theme is reported when its JavaScript, CSS and font files together are larger than this.'),
  ]),
};

/** Whether this page has anything to configure — the Settings button is shown only where it has. */
export function hasSubPillarSettings(slug: string): boolean {
  return Object.prototype.hasOwnProperty.call(subPillarSettingsRegistry, slug);
}

export function getSubPillarSettingsDefinition(slug: string): PageSettingsDefinition {
  return hasSubPillarSettings(slug) ? subPillarSettingsRegistry[slug]! : { title: 'Settings', sections: [] };
}

export function getDefaultSubPillarSettings(slug: string): Record<string, PageSettingValue> {
  return getSubPillarSettingsDefinition(slug).sections.reduce<Record<string, PageSettingValue>>((acc, section) => {
    for (const field of section.fields) {
      if (field.type === 'toggle') acc[field.key] = false;
      else if (field.type === 'select') acc[field.key] = field.defaultValue ?? field.options?.[0] ?? '';
      else acc[field.key] = '';
    }
    return acc;
  }, {});
}

// Persistence lives in data/pageSettings.repository.ts (GET/PUT
// /api/page-settings/:slug) — the earlier localStorage readers were
// removed when client settings moved to the database.
