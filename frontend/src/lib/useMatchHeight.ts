import { useCallback, useLayoutEffect, useRef } from 'react';
import { scrollChaining } from './scrollChaining';

/**
 * ─── A long list beside a short column: scroll the list, do not stretch the page ─────────────
 *
 * Two cards sit side by side (the findings list on the left, a stack of smaller cards on the right).
 * The list can be 30 rows long and the stack 3 cards tall, which leaves a tall empty gap under the
 * right-hand column. This makes the LIST the part that scrolls: its card is held to the height of the
 * right-hand column, and the rows scroll inside it.
 *
 * Use:
 *   const fit = useMatchHeight();
 *   <div className="rv-grid rv-split">
 *     <div ref={fit.cell} className="rv-fit-cell"><Card …><div ref={fit.list} className="rv-fit-list">…rows…</div></Card></div>
 *     <div ref={fit.side} className="rv-stack rv-fit-side">…the shorter column…</div>
 *   </div>
 *
 * Only when the two columns really are side by side (wider than 900px, where `.rv-split` collapses to one
 * column). Stacked, the list takes the height of its rows, as it always did.
 *
 * Nothing here measures the list's rows. The target is the side column's own height minus what the card
 * adds around the list (its heading, padding and source line), so a heading that wraps onto two lines
 * is accounted for. The side column and the card are both `align-self: start`, so neither one's height
 * depends on the other and this cannot chase its own tail.
 */

/** Matches the breakpoint where `.rv-split` stops being two columns (app.css). */
const SIDE_BY_SIDE = '(min-width: 901px)';
/** However short the side column is, a list is never squeezed below this: it must still be usable. */
const MIN_LIST_PX = 320;

export function useMatchHeight() {
  const cell = useRef<HTMLDivElement | null>(null);
  const list = useRef<HTMLDivElement | null>(null);
  const side = useRef<HTMLDivElement | null>(null);

  // The list's ref: remembers the element for the sizing below, and gives its wheel to the page at its ends (scrollChaining).
  const listRef = useCallback((node: HTMLDivElement | null) => {
    list.current = node;
    const release = scrollChaining(node);
    return () => { list.current = null; release?.(); };
  }, []);

  // After every render, because the three elements can come and go with what the page is showing; the
  // work is two reads and a write, and the observers are replaced rather than stacked.
  useLayoutEffect(() => {
    const cellEl = cell.current;
    const listEl = list.current;
    const sideEl = side.current;
    if (!cellEl || !listEl || !sideEl) return undefined;

    const fit = () => {
      const sideBySide = typeof window.matchMedia !== 'function' || window.matchMedia(SIDE_BY_SIDE).matches;
      if (!sideBySide) {
        if (listEl.style.height) listEl.style.height = '';
        return;
      }
      const sideHeight = sideEl.getBoundingClientRect().height;
      // No layout (not shown yet, or no layout engine at all): leave the list as it is.
      if (!sideHeight) return;
      const chrome = cellEl.getBoundingClientRect().height - listEl.getBoundingClientRect().height;
      const target = `${Math.max(MIN_LIST_PX, Math.floor(sideHeight - chrome))}px`;
      if (listEl.style.height !== target) listEl.style.height = target;
    };

    fit();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(fit);
    observer.observe(sideEl);
    observer.observe(cellEl);
    return () => observer.disconnect();
  });

  return { cell, list: listRef, side };
}
