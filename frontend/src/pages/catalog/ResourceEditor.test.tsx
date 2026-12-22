import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as apiMod from '../../lib/api';
import type { StoreState } from '../../state/types';

const { refreshLive, store } = vi.hoisted(() => ({ refreshLive: vi.fn(), store: { state: {} as unknown as StoreState } }));
vi.mock('../../state/store', () => ({ useStore: () => ({ state: store.state, refreshLive, syncStatus: 'ready' }) }));
vi.mock('../../data/linkScan.repository', () => ({ fetchInboundLinks: vi.fn(async () => ({ measured: false })) }));

import { ProductDetail } from './ResourceEditor';

const LONG_ENOUGH = 'Acme Brass Desk Lamp for Warm Evening Reading';
const lamp = { id: '11', handle: 'acme-lamp', title: 'Acme Brass Desk Lamp', type: '', material: '', color: '', collectionIds: [], price: 49, variants: [], description: 'A brass lamp.', seoTitle: '', seoDescription: '', imageAlt: '', imageCount: 0, status: 'active', locale: 'en', updatedAt: new Date().toISOString(), category: '', attributes: {}, inventory: 3, metafields: {}, onlineStoreUrl: 'https://acme-store.com/products/acme-lamp' };

const fix = (subPillar: string, generator: 'ai' | 'template', findingIds: number[]) => ({ findingIds, subPillar, generator, fieldLabel: subPillar, note: null });
function setStore(results: unknown[]) {
  store.state = {
    store: { name: 'Acme Store', domain: 'acme-store.com', myshopifyDomain: 'acme.myshopify.com', currency: 'USD' },
    products: [lamp], collections: [], pages: [], articles: [], html: {}, batches: [], results,
  } as unknown as StoreState;
}

function server(opts: { plan?: unknown; apply?: unknown } = {}) {
  const posts: Array<{ path: string; body: unknown }> = [];
  vi.spyOn(apiMod.api, 'get').mockImplementation(async (path: string) => {
    if (path === '/audits/latest/seo/title-tags') return { evidenceRows: [], titleSuffix: null } as never;
    throw new Error(`unexpected GET ${path}`);
  });
  vi.spyOn(apiMod.api, 'post').mockImplementation(async (path: string, body?: unknown) => {
    posts.push({ path, body });
    if (/\/ai-fix-plan$/.test(path)) return opts.plan as never;
    if (path === '/ai-fixes/apply') return opts.apply as never;
    throw new Error(`unexpected POST ${path}`);
  });
  return posts;
}

const mount = async () => {
  render(<MemoryRouter initialEntries={['/content/products/11']}><Routes><Route path="/content/products/:id" element={<ProductDetail />} /></Routes></MemoryRouter>);
  await act(async () => { fireEvent.click(await screen.findByRole('tab', { name: /SEO/ })); });
};
const type = (label: string, value: string) => {
  const field = document.querySelector(`[label="${label}"]`) as HTMLElement & { value: string };
  field.value = value;
  act(() => { fireEvent.input(field); });
};

const val = (label: string) => { const el = document.querySelector(`[label="${label}"]`) as (HTMLElement & { value?: string }) | null; return el?.value ?? el?.getAttribute('value'); };

beforeEach(() => { vi.restoreAllMocks(); refreshLive.mockReset(); });

describe('the page editor of a connected store', () => {
  it('is read-only, with no save bar, when no open finding covers the meta fields', async () => {
    setStore([]);
    server();
    await mount();
    expect((document.querySelector('[label="Meta title"]') as HTMLElement).hasAttribute('readonly')).toBe(true);
    expect(screen.getAllByText(/Read-only: the latest audit flags no/).length).toBe(2);
    expect(screen.queryByText('Save')).toBeNull();
    expect(screen.queryByText('Rewrite with AI')).toBeNull();
  });

  it('drafts through the server only when asked, and puts the draft in the field without saving', async () => {
    setStore([{ issueId: 'title-missing', liveFix: fix('title-tags', 'ai', [7]) }]);
    const posts = server({ plan: { findingId: 7, planned: true, proposals: [{ id: 1, findingId: 7, resourceType: 'product', resourceId: '11', field: 'seo.title', currentValue: '', proposedValue: LONG_ENOUGH, deterministicValue: null, reason: 'r', status: 'proposed', statusDetail: null, model: 'test-model' }], skipped: [], model: 'test-model' } });
    await mount();
    expect(posts).toHaveLength(0);
    await act(async () => { fireEvent.click(screen.getByText('Rewrite with AI')); });
    await waitFor(() => expect(val('Meta title')).toBe(LONG_ENOUGH));
    expect(posts).toEqual([{ path: '/findings/7/ai-fix-plan', body: { resourceIds: ['product:11'] } }]);
    expect(screen.getByText(/Drafted by AI/)).toBeTruthy();
    expect(screen.getByText('Unsaved change')).toBeTruthy();
  });

  it('saves exactly what was typed through the finding, then reports what the server answered', async () => {
    setStore([{ issueId: 'title-missing', liveFix: fix('title-tags', 'ai', [7]) }]);
    const posts = server({ apply: { applied: 1, failed: 0, skipped: 0, reaudit: 'queued', results: [{ proposalId: 5, resourceRef: 'product:11', status: 'applied' }] } });
    await mount();
    type('Meta title', LONG_ENOUGH);
    await act(async () => { fireEvent.click(screen.getByText('Save')); });
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0]).toEqual({ path: '/ai-fixes/apply', body: { fixes: [{ findingId: 7, resourceRef: 'product:11', value: LONG_ENOUGH }] } });
    expect(await screen.findByText('Meta title: Saved to your store')).toBeTruthy();
    expect(screen.queryByText('Unsaved change')).toBeNull();
    expect(refreshLive).toHaveBeenCalled();
  });

  it('shows a refusal as a refusal and keeps the change unsaved', async () => {
    setStore([{ issueId: 'title-missing', liveFix: fix('title-tags', 'ai', [7]) }]);
    server({ apply: { applied: 0, failed: 1, skipped: 0, reaudit: 'not-needed', results: [{ proposalId: 5, resourceRef: 'product:11', status: 'failed', detail: 'Shopify said no.' }] } });
    await mount();
    type('Meta title', LONG_ENOUGH);
    await act(async () => { fireEvent.click(screen.getByText('Save')); });
    expect(await screen.findByText(/Could not be saved: Shopify said no\./)).toBeTruthy();
    expect(refreshLive).not.toHaveBeenCalled();
  });

  it('tries the next finding when the first does not name this product', async () => {
    setStore([{ issueId: 'title-missing', liveFix: fix('title-tags', 'ai', [7, 8]) }]);
    const posts: unknown[] = [];
    vi.spyOn(apiMod.api, 'get').mockResolvedValue({ evidenceRows: [], titleSuffix: null } as never);
    vi.spyOn(apiMod.api, 'post').mockImplementation(async (_p: string, body?: unknown) => {
      posts.push(body);
      const first = (body as { fixes: Array<{ findingId: number }> }).fixes[0].findingId === 7;
      return (first
        ? { applied: 0, failed: 0, skipped: 1, reaudit: 'not-needed', results: [{ proposalId: 0, resourceRef: 'product:11', status: 'skipped', detail: 'That resource is not part of this finding.' }] }
        : { applied: 1, failed: 0, skipped: 0, reaudit: 'queued', results: [{ proposalId: 6, resourceRef: 'product:11', status: 'applied' }] }) as never;
    });
    await mount();
    type('Meta title', LONG_ENOUGH);
    await act(async () => { fireEvent.click(screen.getByText('Save')); });
    expect(await screen.findByText('Meta title: Saved to your store')).toBeTruthy();
    expect(posts).toHaveLength(2);
  });

  it('does not offer Save for a value the server is certain to refuse', async () => {
    setStore([{ issueId: 'title-missing', liveFix: fix('title-tags', 'ai', [7]) }]);
    const posts = server();
    await mount();
    type('Meta title', 'Too short');
    expect(screen.getByText(/The server would refuse this/)).toBeTruthy();
    expect(screen.getByText('Save').hasAttribute('disabled')).toBe(true);
    expect(posts).toHaveLength(0);
  });

  it('Discard puts the saved text back', async () => {
    setStore([{ issueId: 'title-missing', liveFix: fix('title-tags', 'ai', [7]) }]);
    server();
    await mount();
    type('Meta title', LONG_ENOUGH);
    await act(async () => { fireEvent.click(screen.getByText('Discard')); });
    expect(screen.queryByText('Unsaved change')).toBeNull();
  });
});
