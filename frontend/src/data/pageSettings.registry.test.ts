import { describe, expect, it } from 'vitest';
import {
  getDefaultSubPillarSettings,
  getSubPillarSettingsDefinition,
  hasSubPillarSettings,
  subPillarSettingsRegistry,
} from './pageSettings.registry';
// The analysis's own reading of these panels. It imports nothing, so a test can load it here.
import { DEFAULT_CHECK_SETTINGS, parseCheckSettings } from '../../../backend/src/audit-engine/check-settings';

const fields = Object.entries(subPillarSettingsRegistry).flatMap(([slug, definition]) =>
  definition.sections.flatMap((section) => section.fields.map((field) => ({ slug, field }))));

const read = (slug: string, key: string, value: unknown) => parseCheckSettings({ [slug]: { [key]: value } });

describe('page settings and the analysis that reads them', () => {
  it('has controls to check', () => {
    expect(fields.length).toBeGreaterThan(0);
  });

  it.each(fields)('$slug $field.key changes what the analysis does', ({ slug, field }) => {
    const initial = getDefaultSubPillarSettings(slug)[field.key];
    // What the panel shows before anything is saved is what the analysis does then.
    expect(read(slug, field.key, initial)).toEqual(DEFAULT_CHECK_SETTINGS);

    const others = field.type === 'toggle' ? [true]
      : field.type === 'text' ? ['| Acme']
      : (field.options ?? []).filter((option) => option !== initial);
    expect(others.length).toBeGreaterThan(0);
    for (const value of others) {
      expect(read(slug, field.key, value), String(value)).not.toEqual(DEFAULT_CHECK_SETTINGS);
    }
  });

  it('offers no Settings button where there is nothing to set', () => {
    for (const slug of ['meta-descriptions', 'sitemap', 'internal-links', 'content/metafields', 'speed/cwv', 'cro/trust', 'ai-discovery/feed', 'toString']) {
      expect(hasSubPillarSettings(slug), slug).toBe(false);
      expect(getSubPillarSettingsDefinition(slug).sections).toEqual([]);
    }
    expect(hasSubPillarSettings('schema')).toBe(true);
    expect(hasSubPillarSettings('image-alt-text')).toBe(true);
  });
});
