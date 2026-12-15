import { beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '../lib/api';
import { saveSubPillarSettings } from './pageSettings.repository';

describe('saveSubPillarSettings', () => {
  beforeEach(() => { vi.restoreAllMocks(); });

  it('keeps the settings that were already stored when only some are changed', async () => {
    vi.spyOn(api, 'get').mockResolvedValue({ slug: 'title-tags', values: { titleBrand: 'Acme', separator: '|' } });
    const put = vi.spyOn(api, 'put').mockResolvedValue(undefined);
    await saveSubPillarSettings('title-tags', { separator: '-' });
    expect(put).toHaveBeenCalledWith('/page-settings/title-tags', { values: { titleBrand: 'Acme', separator: '-' } });
  });

  it('works when nothing was stored yet', async () => {
    vi.spyOn(api, 'get').mockResolvedValue({ slug: 'canonicals', values: null });
    const put = vi.spyOn(api, 'put').mockResolvedValue(undefined);
    await saveSubPillarSettings('canonicals', { a: true });
    expect(put).toHaveBeenCalledWith('/page-settings/canonicals', { values: { a: true } });
  });
});
