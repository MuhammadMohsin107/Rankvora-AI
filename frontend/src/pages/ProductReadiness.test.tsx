import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { missingFieldsFile, productDataFile } from '../components/ai-discovery/productFiles';
import { ToastProvider } from '../components/Toast';
import type { ProductRecord } from '../data/productFields.repository';
import { api, ApiError } from '../lib/api';
import ProductReadiness from './ProductReadiness';

vi.mock('../lib/api', async (importActual) => ({
  ...(await importActual<typeof import('../lib/api')>()),
  api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), delete: vi.fn(), download: vi.fn(), upload: vi.fn() },
}));

const product = (id: string, changes: Partial<ProductRecord> = {}): ProductRecord => ({
  id, title: `Mug ${id}`, url: `https://shop.example/products/mug-${id}`, adminUrl: `https://s.myshopify.com/admin/products/${id}`,
  vendor: 'Clay Co', productType: 'Mugs', category: 'Mugs', description: 'A mug, "glazed".', images: ['https://cdn/a.jpg', 'https://cdn/b.jpg'],
  variants: [{ id: `${id}0`, title: 'Red', sku: 'S1', barcode: '123', gtin: '', price: '12.5', available: false, options: 'Color: Red' }],
  variantsCut: false, missing: [], ...changes,
});

const gaps = product('2', {
  missing: [
    { field: 'image', level: 'required', note: 'No image' },
    { field: 'description', level: 'recommended', note: 'Description is only 2 words' },
  ],
});

beforeEach(() => { vi.mocked(api.get).mockReset(); });

const open = () => render(<ToastProvider><MemoryRouter><ProductReadiness /></MemoryRouter></ToastProvider>);
const button = (container: HTMLElement, label: string) => [...container.querySelectorAll('s-button')].find((element) => element.textContent === label) as HTMLElement | undefined;
const text = (blob: Blob) => new Promise<string>((resolve) => {
  const reader = new FileReader();
  reader.onload = () => resolve(String(reader.result));
  reader.readAsText(blob);
});

describe('product readiness page', () => {
  it('reads the whole catalog when asked and lists what each product lacks', async () => {
    vi.mocked(api.get)
      .mockResolvedValueOnce({ currency: 'USD', products: [product('1')], skipped: 2, nextCursor: 'c2' } as never)
      .mockResolvedValueOnce({ currency: 'USD', products: [gaps], skipped: 0, nextCursor: null } as never);
    const { container } = open();
    fireEvent.click(screen.getByRole('tab', { name: 'Missing fields' }));
    expect(api.get).not.toHaveBeenCalled();

    await act(async () => { fireEvent.click(button(container, 'Read my products')!); });
    await screen.findByText('Mug 2');
    expect(vi.mocked(api.get).mock.calls.map(([path]) => path)).toEqual(['/ai-discovery/product-fields', '/ai-discovery/product-fields?cursor=c2']);
    expect(screen.queryByText('Mug 1')).toBeNull();
    expect(screen.getByText(/published products read/).textContent).toBe('2 published products read, 2 unpublished left out.');
    expect(screen.getByText('No image', { exact: false })).toBeTruthy();
    expect(container.querySelector('s-button[href="/content-studio?new=product&target=2&qa=1"]')).toBeTruthy();
    expect(container.querySelector('s-button[href="https://s.myshopify.com/admin/products/2"]')).toBeTruthy();

    // The file tab uses the same read.
    fireEvent.click(screen.getByRole('tab', { name: 'Product data file' }));
    expect(button(container, 'Download file (2 rows)')).toBeTruthy();
    expect(api.get).toHaveBeenCalledTimes(2);
  });

  it('says what to do when the store is not connected', async () => {
    vi.mocked(api.get).mockRejectedValue(new ApiError('Connect your Shopify store first.', 409, 'SHOPIFY_NOT_CONNECTED'));
    const { container } = open();
    fireEvent.click(screen.getByRole('tab', { name: 'Missing fields' }));
    await act(async () => { fireEvent.click(button(container, 'Read my products')!); });
    expect(container.querySelector('s-banner[tone="critical"]')?.textContent).toContain('Open Integrations');
  });
});

describe('product files', () => {
  it('has a row for each variant, with only what the store holds', async () => {
    const rows = (await text(productDataFile([product('1')], 'USD'))).trim().split('\r\n');
    expect(rows).toHaveLength(2);
    expect(rows[1]).toBe('10,1,Mug 1 - Red,"A mug, ""glazed"".",https://shop.example/products/mug-1?variant=10,https://cdn/a.jpg,https://cdn/b.jpg,out_of_stock,12.50 USD,Clay Co,,S1,Mugs,Mugs,Color: Red');
  });

  it('keeps required and recommended gaps in separate columns', async () => {
    const rows = (await text(missingFieldsFile([gaps]))).trim().split('\r\n');
    expect(rows[1]).toBe('Mug 2,No image,Description is only 2 words,https://s.myshopify.com/admin/products/2,https://shop.example/products/mug-2');
  });
});
