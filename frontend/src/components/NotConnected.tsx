import type { ReactNode } from 'react';
import { useStore } from '../state/store';
import { Notice } from './viz';

/**
 * Shown on a page whose controls have no server operation behind them yet, but only for a connected store. Without it a
 * merchant would fill in a form that could only ever be refused. The demo (no connected store) shows nothing.
 */
export function NotConnectedNotice({ children }: { children: ReactNode }) {
  const { isLive } = useStore();
  if (!isLive) return null;
  return (
    <Notice tone="info" heading="Not connected to your store yet">
      <s-paragraph>{children}</s-paragraph>
    </Notice>
  );
}
