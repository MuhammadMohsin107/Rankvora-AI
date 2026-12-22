import { act, fireEvent, render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ToastProvider } from '../../host/Toast';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { StoreState } from '../../state/types';

const { store } = vi.hoisted(() => ({ store: { state: {} as unknown as StoreState } }));
vi.mock('../../state/store', () => ({ useStore: () => ({ state: store.state, dispatch: vi.fn(), refreshLive: vi.fn(), syncStatus: 'ready' }) }));
vi.mock('../../components/nav', () => ({ useSectionTab: () => ['products', vi.fn()] }));
vi.mock('../../data/linkScan.repository', () => ({ fetchInboundLinks: vi.fn(async () => ({ measured: false })) }));

import { ContentOpt } from './ContentOpt';
import { createEmptyLiveState } from '../../state/backendSync';

const product = (id: string, title: string, over: object = {}) => ({ id, handle: id, title, type: '', material: '', color: '', collectionIds: [], price: 1, variants: [], description: 'd', seoTitle: 't', seoDescription: 'd', imageAlt: 'a', imageCount: 1, status: 'active', locale: 'en', updatedAt: new Date().toISOString(), category: '', attributes: {}, inventory: 1, metafields: {}, ...over });

beforeEach(() => {
  const s = createEmptyLiveState(null);
  s.products = [product('1', 'Aaa Lamp'), product('2', 'Bbb Chair')] as never;
  store.state = s;
});

describe('the Content Optimization summary tiles', () => {
  it('are pressable and light up the tile that is filtering the list', async () => {
    render(<ToastProvider><MemoryRouter><ContentOpt /></MemoryRouter></ToastProvider>);
    const tile = document.querySelector('s-clickable[accessibilitylabel^="With critical issues"]') as HTMLElement;
    await act(async () => { fireEvent.click(tile); });
    expect(tile.querySelector('.rv-stat-active')).toBeTruthy();
    await act(async () => { fireEvent.click(tile); });
    expect(tile.querySelector('.rv-stat-active')).toBeNull();
    expect((document.querySelector('s-clickable[accessibilitylabel^="Products analyzed: 2"]') as HTMLElement).querySelector('.rv-stat-active')).toBeTruthy();
  });
});
