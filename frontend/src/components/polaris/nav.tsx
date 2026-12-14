import { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';

/** Intercepts clicks on Polaris links/buttons with in-app hrefs so React Router handles them. */
export function useAppLinkInterception(rootId: string) {
  const navigate = useNavigate();
  useEffect(() => {
    const root = document.getElementById(rootId);
    if (!root) return;
    const handler = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const path = e.composedPath();
      const el = path.find(
        (n) =>
          n instanceof HTMLElement &&
          (n.tagName === 'S-LINK' || n.tagName === 'S-BUTTON' || n.tagName === 'S-CLICKABLE' || n.tagName === 'S-CLICKABLE-CHIP') &&
          n.getAttribute('href'),
      ) as HTMLElement | undefined;
      if (!el) return;
      const href = el.getAttribute('href')!;
      if (!href.startsWith('/') || el.getAttribute('target') === '_blank') return;
      e.preventDefault();
      navigate(href);
    };
    root.addEventListener('click', handler);
    return () => root.removeEventListener('click', handler);
  }, [navigate, rootId]);
}

/**
 * Polaris 2.0 `s-page` uses manual slot assignment (shadow slots are named `primaryAction`, `accessory`,
 * `supplementalStart`, `aside`). It assigns light-DOM children when the element connects, but not when React
 * later inserts or swaps a slotted child (client-side navigation, conditional primary actions).
 * This observer re-runs the assignment so header actions never silently disappear.
 */
export function useSlotAssignmentFix(rootId: string) {
  useEffect(() => {
    const root = document.getElementById(rootId);
    if (!root) return;
    const map: [string, string][] = [
      ['primary-action', 'primaryAction'],
      ['accessory', 'accessory'],
      ['supplemental-start', 'supplementalStart'],
      ['aside', 'aside'],
    ];
    let scheduled = false;
    const run = () => {
      scheduled = false;
      root.querySelectorAll('s-page, s-section').forEach((el) => {
        const sr = el.shadowRoot;
        if (!sr || sr.slotAssignment !== 'manual') return;
        for (const [attr, name] of map) {
          const slot = sr.querySelector<HTMLSlotElement>(`slot[name="${name}"]`);
          if (!slot) continue;
          const kids = Array.from(el.children).filter((c) => c.getAttribute('slot') === attr);
          const assigned = slot.assignedElements();
          if (kids.length !== assigned.length || kids.some((k) => !assigned.includes(k))) slot.assign(...kids);
        }
      });
    };
    const schedule = () => {
      if (!scheduled) {
        scheduled = true;
        requestAnimationFrame(run);
      }
    };
    const mo = new MutationObserver(schedule);
    mo.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ['slot'] });
    schedule();
    return () => mo.disconnect();
  }, [rootId]);
}

/**
 * React 19 calls `onChange` twice for a custom element: once from a listener it attaches on the element itself
 * and once from its delegated listener at the root. Handlers that toggle (row checkboxes) cancel themselves out.
 * Stopping the bubbling `change` of Polaris elements here leaves exactly one call, with `currentTarget` set.
 */
export function usePolarisChangeOnce(rootId: string) {
  useEffect(() => {
    const root = document.getElementById(rootId);
    if (!root) return;
    const stop = (e: Event) => {
      if (e.target instanceof HTMLElement && e.target.tagName.startsWith('S-')) e.stopPropagation();
    };
    root.addEventListener('change', stop);
    return () => root.removeEventListener('change', stop);
  }, [rootId]);
}

/**
 * Polaris 2.0 draws the line between table rows with a colour variable that resolves to a near-white grey in the
 * standalone bundle, so rows look borderless. The variable's name carries a build hash, so it is read from the
 * row's own stylesheet at runtime and set to the standard Polaris border colour for every table in the app.
 */
export function usePolarisTableBorders() {
  useEffect(() => {
    let done = false;
    const apply = () => {
      if (done) return;
      const sheets = document.querySelector('s-table-row')?.shadowRoot?.adoptedStyleSheets;
      if (!sheets?.length) return;
      const css = sheets.flatMap((sh) => Array.from(sh.cssRules).map((r) => r.cssText)).join('\n');
      const name = css.match(/--s-table-cell-border-color[\w-]*/)?.[0];
      if (!name) return;
      const style = document.createElement('style');
      style.id = 'rv-table-borders';
      style.textContent = `.rv-app s-table-cell { ${name}: #e3e3e3; }`;
      document.head.appendChild(style);
      done = true;
      mo.disconnect();
    };
    const mo = new MutationObserver(apply);
    mo.observe(document.body, { childList: true, subtree: true });
    apply();
    return () => {
      mo.disconnect();
      document.getElementById('rv-table-borders')?.remove();
    };
  }, []);
}

