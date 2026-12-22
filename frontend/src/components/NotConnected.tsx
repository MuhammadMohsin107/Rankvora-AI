import type { ReactNode } from 'react';
import { Notice } from './viz';

/**
 * Shown on a page whose controls have no server operation behind them yet. Without it a merchant would fill in a form
 * that could only ever be refused.
 */
export function NotConnectedNotice({ children }: { children: ReactNode }) {
  return (
    <Notice tone="info" heading="Not connected to your store yet">
      <s-paragraph>{children}</s-paragraph>
    </Notice>
  );
}
