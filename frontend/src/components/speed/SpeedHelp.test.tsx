import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '../Toast';
import type { OversizedImage, ThemeHelp } from '../../data/speedHelp.repository';
import { api, ApiError } from '../../lib/api';
import { csvCell } from '../../lib/csv';
import SpeedHelp from './SpeedHelp';

vi.mock('../../lib/api', async (importActual) => ({
  ...(await importActual<typeof import('../../lib/api')>()),
  api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), delete: vi.fn(), download: vi.fn(), upload: vi.fn() },
}));

const image = (id: string, title: string): OversizedImage => ({
  id, productId: `1${id}`, productTitle: title, alt: 'A mug', url: 'https://cdn.shopify.com/a.png?v=1', width: 6000, height: 4000,
  targetWidth: 2048, targetHeight: 1365, resizedUrl: 'https://cdn.shopify.com/a.png?v=1&width=2048', adminUrl: `https://s.myshopify.com/admin/products/1${id}`,
});

const themeHelp: ThemeHelp = {
  theme: { name: 'Dawn', editorUrl: 'https://s/admin/themes/5/editor', appEmbedsUrl: 'https://s/admin/themes/5/editor?context=apps', layoutUrl: 'https://s/admin/themes/5?key=layout', themesUrl: 'https://s/admin/themes' },
  appEmbeds: [{ app: 'Old Popup', block: 'Popup', disabled: true }, { app: 'Judge Me Reviews', block: 'Core', disabled: false }],
  layoutScripts: [{ src: 'https://widgets.example.net/chat.js', host: 'widgets.example.net', bytes: 5120 }],
  heaviest: [{ filename: 'assets/theme.js', kind: 'js', bytes: 245760, heavy: true, editUrl: 'https://s/admin/themes/5?key=assets%2Ftheme.js' }],
  totals: { js: 245760, css: 0, font: 0, files: 1 }, assetsTruncated: false,
  measured: {
    state: 'measured', strategy: 'mobile', url: 'https://s.example/', measuredAt: '2026-12-09T10:00:00.000Z',
    resources: [{ url: 'https://cdn.shopify.com/extensions/a/judge-me-reviews-1/assets/loader.js', name: 'loader.js', bytes: 184320, type: 'script', source: 'app', owner: 'Judge Me Reviews' }],
    owners: [{ owner: 'Judge Me Reviews', source: 'app', bytes: 184320, files: 1 }],
  },
};

beforeEach(() => {
  vi.mocked(api.get).mockReset();
  vi.mocked(api.download).mockReset();
});

const open = (route: string) => render(<ToastProvider><MemoryRouter><SpeedHelp route={route} /></MemoryRouter></ToastProvider>);
const button = (container: HTMLElement, label: string) => [...container.querySelectorAll('s-button')].find((element) => element.textContent === label) as HTMLElement | undefined;

describe('oversized images', () => {
  it('reads every page of products only when asked, and lists a smaller copy and how to swap it in', async () => {
    vi.mocked(api.get)
      .mockResolvedValueOnce({ images: [image('1', 'Blue Mug')], nextCursor: 'next page', scannedProducts: 50, scannedImages: 80, partialProducts: 0 } as never)
      .mockResolvedValueOnce({ images: [image('2', 'Red Mug')], nextCursor: null, scannedProducts: 3, scannedImages: 4, partialProducts: 0 } as never);
    const { container } = open('speed/image-weight');
    expect(api.get).not.toHaveBeenCalled();

    await act(async () => { fireEvent.click(button(container, 'Find oversized images')!); });
    await screen.findByText('Red Mug');
    expect(vi.mocked(api.get).mock.calls.map(([path]) => path)).toEqual(['/speed-help/images', '/speed-help/images?cursor=next%20page']);
    expect(screen.getByText(/looked at, 2 oversized/).textContent).toBe('84 images on 53 products looked at, 2 oversized.');
    expect(screen.getByText('To replace an image')).toBeTruthy();
    expect(container.querySelector('s-button[href="https://s.myshopify.com/admin/products/11"]')).toBeTruthy();
  });

  it('downloads the copy through the app, and says when it cannot', async () => {
    vi.mocked(api.get).mockResolvedValue({ images: [image('1', 'Blue Mug')], nextCursor: null, scannedProducts: 1, scannedImages: 1, partialProducts: 0 } as never);
    vi.mocked(api.download).mockRejectedValue(new ApiError('Shopify’s image server did not return the image. Try again.', 502));
    const { container } = open('speed/image-weight');
    await act(async () => { fireEvent.click(button(container, 'Find oversized images')!); });
    await act(async () => { fireEvent.click(button(container, 'Download')!); });
    expect(api.download).toHaveBeenCalledWith('/speed-help/images/1/file', 'image-1');
    await screen.findByText(/image server did not return/);
  });
});

describe('apps and theme', () => {
  it('names the apps, switched-on ones first, with what they weigh and how to turn them off', async () => {
    vi.mocked(api.get).mockResolvedValue(themeHelp as never);
    const { container } = open('speed/app-bloat');
    await screen.findByText('App embeds');
    const rows = [...container.querySelectorAll('li')].map((row) => row.textContent);
    expect(rows[0]).toContain('Judge Me Reviews · Core180 KB measuredOn');
    expect(rows[1]).toContain('Old Popup');
    expect(screen.getByRole('link', { name: 'App embeds in the theme editor' }).getAttribute('href')).toBe(themeHelp.theme.appEmbedsUrl);
    expect(screen.getByText('https://widgets.example.net/chat.js')).toBeTruthy();
  });

  it('lists the heaviest theme files with a way into the code', async () => {
    vi.mocked(api.get).mockResolvedValue(themeHelp as never);
    open('speed/theme-weight');
    expect(await screen.findByText('assets/theme.js')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Open code' }).getAttribute('href')).toBe(themeHelp.heaviest[0]!.editUrl);
  });

  it('offers the way to connect when no store is connected', async () => {
    vi.mocked(api.get).mockRejectedValue(new ApiError('Connect your Shopify store first.', 409, 'SHOPIFY_NOT_CONNECTED'));
    const { container } = open('speed/theme-weight');
    await waitFor(() => expect(button(container, 'Open Integrations')).toBeTruthy());
  });
});

it('shows nothing on a page with nothing to add', () => {
  const { container } = open('speed/cwv');
  expect(container.querySelector('section')).toBeNull();
});

it('stops a value in a CSV from being run as a spreadsheet formula', () => {
  expect(csvCell('=HYPERLINK("x")')).toBe(`"'=HYPERLINK(""x"")"`);
  expect(csvCell(-5)).toBe('-5');
  expect(csvCell(null)).toBe('');
});
