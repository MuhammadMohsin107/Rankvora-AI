import { act, fireEvent, render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { StoreState } from '../../state/types';
import { ToastProvider } from '../../host/Toast';

const { store } = vi.hoisted(() => ({ store: { state: {} as unknown as StoreState } }));
vi.mock('../../state/store', () => ({ useStore: () => ({ state: store.state, dispatch: vi.fn(), refreshLive: vi.fn(), syncStatus: 'ready' }) }));
vi.mock('../../components/nav', () => ({ useSectionTab: () => ['tracker', vi.fn()] }));

import { Keywords } from './Keywords';
import { createEmptyLiveState } from '../../state/backendSync';

const kw = (keyword: string, position: number | null, previousPosition: number | null = null) => ({ keyword, addedAt: '2026-01-01', live: position === null ? null : { position, previousPosition, clicks: 1, impressions: 10, history: [] } });

beforeEach(() => {
  const s = createEmptyLiveState(null);
  s.trackedKeywords = [kw('top three', 2, 5), kw('page one', 8, 7), kw('far away', 40, 50), kw('unranked', null)] as never;
  store.state = s;
});

const tile = (label: string) => document.querySelector(`s-clickable[accessibilitylabel^="${label}"]`) as HTMLElement;

describe('the keyword tracker summary tiles', () => {
  it('narrow the list to the keywords they count, and clear again', async () => {
    render(<ToastProvider><MemoryRouter><Keywords /></MemoryRouter></ToastProvider>);
    const body = () => document.body.textContent ?? '';
    expect(body()).toContain('unranked');
    await act(async () => { fireEvent.click(tile('In the top 3')); });
    expect(body()).toContain('top three'); expect(body()).not.toContain('page one'); expect(body()).not.toContain('far away');
    await act(async () => { fireEvent.click(tile('In the top 10')); });
    expect(body()).toContain('page one'); expect(body()).not.toContain('far away');
    await act(async () => { fireEvent.click(tile('Improved')); });
    expect(body()).toContain('far away'); expect(body()).not.toContain('page one');
    await act(async () => { fireEvent.click(tile('Improved')); });
    expect(body()).toContain('unranked');
  });
});
