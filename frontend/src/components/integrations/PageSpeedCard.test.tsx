/**
 * Measuring a product or collection page from the PageSpeed card. Only the network is stood in for.
 */

import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PageSpeedReport, PageSpeedStatus } from '../../data/pagespeed.repository';
import { ApiError, api } from '../../lib/api';
import PageSpeedCard from './PageSpeedCard';

vi.mock('../../lib/api', async (importActual) => ({
  ...(await importActual<typeof import('../../lib/api')>()),
  api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), delete: vi.fn(), download: vi.fn(), upload: vi.fn() },
}));

const ADDRESS = 'https://shop.example/products/mug';

const status: PageSpeedStatus = {
  keyed: true,
  storefrontUrl: 'https://shop.example',
  reports: [],
  pageReports: [],
  lastMeasuredAt: null,
  lastError: null,
};

const measured: PageSpeedReport = {
  strategy: 'mobile',
  page: 'product',
  requestedUrl: ADDRESS,
  finalUrl: ADDRESS,
  performanceScore: 71,
  lab: { lcpMs: 3100, cls: 0.02, tbtMs: 120, fcpMs: 1500, speedIndexMs: 3000, ttiMs: 4000, serverResponseMs: 200 },
  field: null,
  opportunities: [],
  lighthouseVersion: '12.0.0',
  analyzedAt: null,
  fetchedAt: '2026-06-01T10:00:00.000Z',
};

async function typeProductAddress(value: string) {
  render(<MemoryRouter><PageSpeedCard /></MemoryRouter>);
  await waitFor(() => expect(document.querySelector('s-text-field')).not.toBeNull());
  // The field attaches its `input` listener in an effect (components/polaris/fields.tsx), which under load
  // may not have run yet when the markup is already there. Flush it, so the typed address is heard.
  await act(async () => {});
  const field = document.querySelector('s-text-field') as HTMLElement & { value: string };
  field.value = value;
  fireEvent(field, new Event('input'));
  fireEvent.click(screen.getAllByText('Measure')[0]!);
  return field;
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(api.get).mockResolvedValue(status as never);
});

describe('PageSpeed card, one product page', () => {
  it('sends the chosen address and shows what came back', async () => {
    vi.mocked(api.post).mockResolvedValue({ ...status, pageReports: [measured] } as never);

    await typeProductAddress(`  ${ADDRESS}  `);

    await waitFor(() => expect(screen.getByText(/Mobile 71\/100/)).toBeInTheDocument());
    expect(api.post).toHaveBeenCalledWith('/pagespeed/run-page', { page: 'product', address: ADDRESS });
  });

  it('puts a refusal beside the field and shows no reading', async () => {
    vi.mocked(api.post).mockRejectedValue(new ApiError('That address is not on your store.', 422, 'PAGESPEED_PAGE_INVALID'));

    const field = await typeProductAddress('https://elsewhere.example/products/mug');

    await waitFor(() => expect(field.getAttribute('error') ?? (field as unknown as { error?: string }).error).toBe('That address is not on your store.'));
    expect(screen.queryByText(/\/100/)).not.toBeInTheDocument();
  });
});
