import { render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../../context/AuthContext', () => ({
  AuthProvider: ({ children }: { children: ReactNode }) => children,
  useAuth: () => ({ status: 'unauthenticated', user: null }),
  useOptionalAuth: () => ({ status: 'unauthenticated', user: null }),
}));

import { StoreProvider } from '../../state/store';
import { ToastProvider } from '../../host/Toast';
import { AiDiscovery } from './AiDiscovery';
import { Keywords } from './Keywords';
import { Speed } from './Speed';
import { IndexingTools } from './Indexing';

function visit(path: string, element: ReactNode, routePath: string) {
  return render(<ToastProvider><StoreProvider><MemoryRouter initialEntries={[path]}><Routes><Route path={routePath} element={element} /></Routes></MemoryRouter></StoreProvider></ToastProvider>);
}

/** The demo (no connected store) keeps its fixture store and every control. */
describe('the demo still renders every page of this area', () => {
  it.each(['visibility', 'questions', 'mentions', 'products', 'crawlers', 'overview'])('AI Discovery %s', (tab) => {
    visit(`/ai/${tab}`, <AiDiscovery />, '/ai/:tab?');
    expect(document.body.textContent).toContain('Whether assistants and shopping agents');
  });
  it('AI visibility offers the demo brand and its example questions', () => {
    visit('/ai/visibility', <AiDiscovery />, '/ai/:tab?');
    expect(document.querySelector('s-option[value="Northline Home"]')).toBeTruthy();
  });
  it('crawlers keep the access switches and the demo files', () => {
    visit('/ai/crawlers', <AiDiscovery />, '/ai/:tab?');
    expect(document.querySelector('s-switch[label$=": allowed"], s-switch[label$=": blocked"]')).toBeTruthy();
    expect(screen.getByText('Generate both files')).toBeTruthy();
  });
  it.each(['tracker', 'mapping', 'suggestions', 'competitors', 'gsc'])('Keywords %s', (tab) => {
    visit(`/keywords/${tab}`, <Keywords />, '/keywords/:tab?');
    expect(document.body.textContent).toContain('Track where you rank');
  });
  it.each(['/speed', '/speed/image-optimization', '/speed/app-script-bloat', '/speed/theme-weight'])('Speed %s', (path) => {
    visit(path, <Speed />, '/speed/:tab?');
    expect(document.body.textContent).toMatch(/Speed|Image|Apps|Theme/);
  });
  it('indexing tools render', () => {
    visit('/seo', <IndexingTools />, '/seo');
    expect(document.body.textContent).toContain('IndexNow key');
  });
});
