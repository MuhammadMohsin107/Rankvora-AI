import { act, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { seoAnalyses } from '../../data/seo/analyses';
import type { SubPillarAnalysis } from '../../data/seo/subpillar.model';

// "Generate fixes" is offered only where a fix can be saved to Shopify.
vi.mock('../../data/seo/subpillar.repository', () => ({ fetchSubPillarAnalysis: vi.fn(), isNotAuditedYet: () => false }));
vi.mock('../../data/audits.capabilities', () => ({ isSubPillarImplemented: vi.fn(async () => true), isSubPillarFixable: vi.fn() }));
vi.mock('../../data/pageSettings.repository', () => ({ fetchSubPillarSettings: vi.fn(async () => ({})), saveSubPillarSettings: vi.fn() }));
vi.mock('../../components/audit/RunAuditButton', () => ({ default: () => null }));

import { isSubPillarFixable } from '../../data/audits.capabilities';
import { fetchSubPillarAnalysis } from '../../data/seo/subpillar.repository';
import SeoSubPillarPage from './SeoSubPillarPage';

/** The fields Rankvora AI writes (FIELD_RULES in the backend's fix-policy.ts). */
const WRITABLE = ['title-tags', 'meta-descriptions', 'image-alt-text'];

async function open(analysis: SubPillarAnalysis) {
  vi.mocked(fetchSubPillarAnalysis).mockResolvedValue({
    ...analysis,
    lastAnalyzed: 'today',
    evidence: { ...analysis.evidence, rows: [{ id: 'product:1', status: 'Missing', cells: { name: 'Mug', url: '/products/mug' } }] },
  });
  render(<MemoryRouter><SeoSubPillarPage analysis={analysis} /></MemoryRouter>);
  await act(async () => {});
}

const selection = () => screen.queryByRole('checkbox', { name: 'Select visible rows' });

beforeEach(() => {
  vi.mocked(isSubPillarFixable).mockImplementation(async (slug) => WRITABLE.includes(slug));
});

describe('offering a bulk fix', () => {
  it('is switched on by exactly the pages whose field can be written', () => {
    for (const analysis of Object.values(seoAnalyses)) {
      expect([analysis.slug, analysis.supportsBulkFix]).toEqual([analysis.slug, WRITABLE.includes(analysis.slug)]);
    }
  });

  it.each(['schema', 'sitemap', 'internal-links'])('does not let rows be selected for fixing on %s', async (slug) => {
    await open(seoAnalyses[slug]!);
    expect(screen.getByRole('heading', { name: seoAnalyses[slug]!.evidence.title })).toBeInTheDocument();
    expect(selection()).not.toBeInTheDocument();
  });

  it('offers it where the field is writable and the server agrees', async () => {
    await open(seoAnalyses['title-tags']!);
    expect(selection()).toBeInTheDocument();
  });

  it('offers nothing when the server does not say the field can be written', async () => {
    vi.mocked(isSubPillarFixable).mockResolvedValue(false);
    await open(seoAnalyses['title-tags']!);
    expect(selection()).not.toBeInTheDocument();
  });
});
