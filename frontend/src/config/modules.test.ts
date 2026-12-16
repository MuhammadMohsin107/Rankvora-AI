import { describe, expect, it } from 'vitest';
import { isAreaVisible, MODULE_VISIBILITY } from './modules';
import { issueTypesFixture, subAreasFixture } from '../fixtures/pillars';
import { SECTION_TABS } from '../routes';
import { buildBaseState } from '../state/initial';

// The CRO module is switched off in modules.ts. The pages built for it live under Content and Speed,
// so they must disappear with it: the area, its tab, and every finding filed under it.
const CRO_AREAS = ['reviews-trust', 'availability', 'mobile-usability'];

describe('CRO module is hidden', () => {
  it('is switched off', () => {
    expect(MODULE_VISIBILITY.cro).toBe(false);
  });

  it('hides the CRO areas but no others', () => {
    for (const id of CRO_AREAS) expect(isAreaVisible(id)).toBe(false);
    for (const id of ['title-tags', 'core-web-vitals', 'product-descriptions', 'catalog-feed']) expect(isAreaVisible(id)).toBe(true);
  });

  it('leaves them out of the areas, findings and Speed tabs', () => {
    expect(subAreasFixture.some((a) => CRO_AREAS.includes(a.id))).toBe(false);
    expect(issueTypesFixture.some((i) => CRO_AREAS.includes(i.subArea))).toBe(false);
    expect(SECTION_TABS.speed.some((t) => CRO_AREAS.includes(t.id))).toBe(false);
    expect(SECTION_TABS.speed.length).toBeGreaterThan(0);
  });

  it('keeps the other areas on the demo state', () => {
    const state = buildBaseState();
    expect(state.subAreas.some((a) => CRO_AREAS.includes(a.id))).toBe(false);
    expect(state.subAreas.some((a) => a.id === 'title-tags')).toBe(true);
    expect(state.issueTypes.some((i) => CRO_AREAS.includes(i.subArea))).toBe(false);
  });
});
