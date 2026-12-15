import { render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useMatchHeight } from './useMatchHeight';

function Layout() {
  const fit = useMatchHeight();
  return (
    <div>
      <div ref={fit.cell} data-testid="cell"><div ref={fit.list} data-testid="list" /></div>
      <div ref={fit.side} data-testid="side" />
    </div>
  );
}

/** jsdom has no layout, so each element reports the height the test gives it. */
function heights(map: Record<string, number>) {
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    const height = map[this.dataset.testid ?? ''] ?? 0;
    return { height, width: 100, top: 0, left: 0, right: 100, bottom: height, x: 0, y: 0, toJSON: () => ({}) } as DOMRect;
  });
}
function wide(matches: boolean) {
  window.matchMedia = vi.fn().mockReturnValue({ matches }) as unknown as typeof window.matchMedia;
}

afterEach(() => { vi.restoreAllMocks(); });

describe('useMatchHeight', () => {
  it('holds the list to the side column: its height minus what the card adds around the list', () => {
    wide(true);
    heights({ cell: 700, list: 500, side: 800 }); // the card adds 200 around the list
    const { getByTestId } = render(<Layout />);
    expect(getByTestId('list').style.height).toBe('600px');
  });

  it('never squeezes the list below a usable height', () => {
    wide(true);
    heights({ cell: 700, list: 500, side: 400 });
    const { getByTestId } = render(<Layout />);
    expect(getByTestId('list').style.height).toBe('320px');
  });

  it('leaves the list at the height of its rows when the columns are stacked', () => {
    wide(false);
    heights({ cell: 700, list: 500, side: 800 });
    const { getByTestId } = render(<Layout />);
    expect(getByTestId('list').style.height).toBe('');
  });

  it('does nothing without a layout to measure', () => {
    wide(true);
    heights({});
    const { getByTestId } = render(<Layout />);
    expect(getByTestId('list').style.height).toBe('');
  });
});
