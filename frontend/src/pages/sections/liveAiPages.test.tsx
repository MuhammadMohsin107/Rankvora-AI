import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { authState, live } = vi.hoisted(() => ({
  authState: { status: 'authenticated' as const, user: { id: 1, fullName: 'Test Merchant', email: 'merchant@store.test' } },
  live: { make: null as null | (() => unknown) },
}));

vi.mock('../../context/AuthContext', () => ({
  AuthProvider: ({ children }: { children: ReactNode }) => children,
  useAuth: () => authState,
  useOptionalAuth: () => authState,
}));

vi.mock('../../state/backendSync', async (importActual) => {
  const actual = await importActual<typeof import('../../state/backendSync')>();
  return {
    ...actual,
    hydrateLiveStateDetailed: vi.fn(async () => {
      // The real hydration puts this session's real bot-test answers back after every refresh; the stand-in does the same.
      const state = live.make!() as import('../../state/types').StoreState;
      state.botTests = actual.recentBotTests();
      return { state, problem: null };
    }),
  };
});

import * as backendSync from '../../state/backendSync';
import * as aiVisibility from '../../data/aiVisibility.repository';
import * as aiDiscovery from '../../data/aiDiscovery.repository';
import * as publishing from '../../data/publishing.repository';
import { StoreProvider } from '../../state/store';
import { ToastProvider } from '../../host/Toast';
import type { StoreState } from '../../state/types';
import { AiDiscovery } from './AiDiscovery';
import { Keywords } from './Keywords';
import { Speed } from './Speed';
import { IndexingTools } from './Indexing';

/** What a real store looks like before anything has been measured, with a name that is not the demo's. */
function merchantState(patch?: (s: StoreState) => void): StoreState {
  const s = backendSync.createEmptyLiveState(null);
  s.store.name = 'Acme Store';
  s.store.domain = 'acme-store.com';
  s.onboarding.setup.brandName = 'Acme';
  patch?.(s);
  return s;
}

async function visit(path: string, element: ReactNode, routePath: string) {
  render(
    <ToastProvider><StoreProvider><MemoryRouter initialEntries={[path]}><Routes><Route path={routePath} element={element} /></Routes></MemoryRouter></StoreProvider></ToastProvider>,
  );
  // The first paint is the empty baseline; wait for the hydrated state to replace it.
  await waitFor(() => expect(backendSync.hydrateLiveStateDetailed).toHaveBeenCalled());
  await act(async () => { await Promise.resolve(); });
}

const body = () => document.body.textContent ?? '';
const disabled = (el: Element | null) => el?.hasAttribute('disabled') ?? false;
const button = (label: string | RegExp) => screen.getAllByText(label).map((n) => n.closest('s-button')).find(Boolean) as HTMLElement;

beforeEach(() => { vi.restoreAllMocks(); live.make = () => merchantState(); });

describe('a connected store never shows the demo store or invented figures', () => {
  it.each([
    ['AI Discovery overview', '/ai/overview', '/ai/:tab?', 'ai'],
    ['AI visibility', '/ai/visibility', '/ai/:tab?', 'ai'],
    ['Questions', '/ai/questions', '/ai/:tab?', 'ai'],
    ['Mentions', '/ai/mentions', '/ai/:tab?', 'ai'],
    ['Products', '/ai/products', '/ai/:tab?', 'ai'],
    ['Crawlers', '/ai/crawlers', '/ai/:tab?', 'ai'],
    ['Keyword tracker', '/keywords/tracker', '/keywords/:tab?', 'kw'],
    ['Keyword mapping', '/keywords/mapping', '/keywords/:tab?', 'kw'],
    ['Keyword suggestions', '/keywords/suggestions', '/keywords/:tab?', 'kw'],
    ['Keyword competitors', '/keywords/competitors', '/keywords/:tab?', 'kw'],
    ['Search Console data', '/keywords/gsc', '/keywords/:tab?', 'kw'],
    ['Speed', '/speed', '/speed/:tab?', 'speed'],
    ['Speed images', '/speed/image-optimization', '/speed/:tab?', 'speed'],
    ['Speed apps', '/speed/app-script-bloat', '/speed/:tab?', 'speed'],
  ])('%s', async (_name, path, route, which) => {
    await visit(path, which === 'ai' ? <AiDiscovery /> : which === 'kw' ? <Keywords /> : <Speed />, route);
    expect(body()).not.toMatch(/Northline|oakandlinen|hearthfurniture|hudson-oak|apartment-therapy|northline\.example/i);
  });
});

describe('a page with no check behind it is not offered', () => {
  it('has no Brand mentions tab, and the old address shows the overview', async () => {
    await visit('/ai/mentions', <AiDiscovery />, '/ai/:tab?');
    expect(body()).not.toMatch(/brand mentions/i);
    expect(body()).toContain('AI mention rate');
  });
});

describe('AI visibility for a connected store', () => {
  it('uses the merchant brand, takes a typed question and offers no fixture questions', async () => {
    live.make = () => merchantState((s) => { s.aiSettings.assistants = [{ id: 'chatgpt', label: 'ChatGPT', configured: true, selected: true, model: 'gpt-x' }]; s.aiSettings.promptTracking = { aiConfigured: true, maxQueries: 12, minSamples: 5, model: 'gpt-x' }; });
    const add = vi.spyOn(aiDiscovery, 'addPromptQuery').mockResolvedValue({ id: 1, query: 'q', brandTerm: 'Acme', active: true, createdAt: '', observations: [] });
    await visit('/ai/visibility', <AiDiscovery />, '/ai/:tab?');
    expect(body()).not.toMatch(/Where can I buy an oak dining table/);
    expect(body()).toContain('0 of 12 tracked');
    const brand = document.querySelector('s-text-field[label="Brand name to look for"]') as HTMLInputElement;
    expect(brand.getAttribute('value')).toBe('Acme');
    const question = document.querySelector('s-text-field[label="A question your shoppers ask"]') as HTMLInputElement;
    question.value = 'Where can I buy linen sheets?';
    fireEvent.input(question);
    await act(async () => { fireEvent.click(button('Track question')); });
    await waitFor(() => expect(add).toHaveBeenCalledWith('Where can I buy linen sheets?', 'Acme'));
  });

  it('says plainly when no assistant is set up and does not let the merchant ask', async () => {
    live.make = () => merchantState((s) => {
      s.aiSettings.assistants = [{ id: 'chatgpt', label: 'ChatGPT', configured: false, selected: false, model: null }];
      s.prompts = [{ id: '7', question: 'Where can I buy linen sheets?', brand: 'Acme', intent: 'Shopper question', market: 'US', language: 'en', frequency: 'Weekly', observations: [], trend: [], lastRunAt: '', runs: 0 }];
    });
    const run = vi.spyOn(aiVisibility, 'runPairs');
    await visit('/ai/visibility', <AiDiscovery />, '/ai/:tab?');
    expect(screen.getByText('No AI assistant is set up')).toBeTruthy();
    expect(disabled(button('Ask now'))).toBe(true);
    expect(body()).not.toMatch(/four providers|weekly/i);
    expect(run).not.toHaveBeenCalled();
  });

  it('asks only the assistants the server says are set up, through the server operation', async () => {
    live.make = () => merchantState((s) => {
      s.aiSettings.assistants = [{ id: 'chatgpt', label: 'ChatGPT', configured: true, selected: true, model: 'gpt-x' }, { id: 'claude', label: 'Claude', configured: false, selected: false, model: null }];
      s.prompts = [{ id: '7', question: 'Where can I buy linen sheets?', brand: 'Acme', intent: 'Shopper question', market: 'US', language: 'en', frequency: 'Weekly', observations: [], trend: [], lastRunAt: '', runs: 0 }];
    });
    const run = vi.spyOn(aiVisibility, 'runPairs').mockResolvedValue({ checked: 1, mentioned: 1, skipped: 0, failures: [] });
    await visit('/ai/visibility', <AiDiscovery />, '/ai/:tab?');
    expect(disabled(button('Ask now'))).toBe(false);
    await act(async () => { fireEvent.click(button('Ask now')); });
    await waitFor(() => expect(run).toHaveBeenCalledWith([{ queryId: 7, engine: 'chatgpt' }]));
    expect(await screen.findByText('Asked 1 assistant. 1 named your brand.')).toBeTruthy();
  });
});

describe('crawler tests, discovery files and readiness are the server\'s own answers', () => {
  it('shows no allow/block switch, no crawler visit counts and no fabricated test result', async () => {
    await visit('/ai/crawlers', <AiDiscovery />, '/ai/:tab?');
    expect(document.querySelector('s-switch[label$=": allowed"], s-switch[label$=": blocked"]')).toBeNull();
    expect(body()).not.toMatch(/writes your choices to robots\.txt|AI crawler visits|Pages fetched/i);
    expect(body()).toContain('No test has been run in this session');
  });

  it('runs the bot test through the server and shows what it returned, not a made-up page', async () => {
    live.make = () => merchantState((s) => { s.products = [{ id: 'p1', handle: 'linen-sheet', title: 'Linen sheet', description: '', attributes: {}, metafields: {}, variants: [] } as unknown as StoreState['products'][number]]; });
    const test = vi.spyOn(aiDiscovery, 'runBotTest').mockResolvedValue({
      bot: { name: 'GPTBot', vendor: 'OpenAI', purpose: 'training', effect: '', userAgent: 'x' }, url: 'https://acme-store.com/',
      robots: { fetched: true, allowed: false, hasSpecificGroup: true, crawlDelaySeconds: null },
      response: { status: 200, contentType: 'text/html', bytes: 4321, error: null, passwordGated: false }, content: { title: 'Acme home', textPreview: '', textLength: 0 },
      summary: 'robots.txt disallows OAI-SearchBot.', checkedAt: new Date().toISOString(),
    });
    await visit('/ai/crawlers', <AiDiscovery />, '/ai/:tab?');
    await act(async () => { fireEvent.click(button('Run test')); });
    await waitFor(() => expect(test).toHaveBeenCalledWith('OAI-SearchBot', '/'));
    expect((await screen.findAllByText(/robots\.txt disallows OAI-SearchBot\./)).length).toBeGreaterThan(0);
    expect(body()).toContain('4,321 bytes');
  });

  it('shows what the storefront really serves for llms.txt and agents.md and builds templates only on request', async () => {
    live.make = () => merchantState((s) => { s.aiSettings.agentFiles = [{ path: '/llms.txt', url: 'https://acme-store.com/llms.txt', state: 'shopify-default', httpStatus: 200, bytes: 100, upToDate: null, detail: 'Serving Shopify’s own default file.' }]; });
    const templates = vi.spyOn(publishing, 'fetchAgentTemplates').mockResolvedValue({ templates: [{ filename: 'llms.txt.liquid', path: '/llms.txt', content: '# Acme', bytes: 6, includes: ['products'], omitted: [] }], shopDomain: 'acme-store.com', capturedAt: '', source: { products: 3, productsTruncated: false, collections: 1, pages: 0, policies: 0 }, warnings: [], files: [] });
    await visit('/ai/crawlers', <AiDiscovery />, '/ai/:tab?');
    expect(screen.getByText('Shopify’s default file')).toBeTruthy();
    expect(body()).not.toMatch(/simulated in this preview|Mark(ed)? as removed|I removed the redirects/i);
    expect(templates).not.toHaveBeenCalled();
    await act(async () => { fireEvent.click(button('Build the files from my store')); });
    await waitFor(() => expect(templates).toHaveBeenCalledTimes(1));
  });

  it('shows product readiness as not measured until the server has read the catalogue', async () => {
    await visit('/ai/products', <AiDiscovery />, '/ai/:tab?');
    expect(body()).toContain('Not measured yet. Press Check my products');
    expect(body()).not.toMatch(/Has material and dimensions/);
    expect(document.body.querySelector('s-button[variant="primary"]')).toBeTruthy();
  });

  it('lists real readiness numbers once the server has answered', async () => {
    live.make = () => merchantState((s) => { s.productReadiness = { checkedAt: '2026-01-02T10:00:00Z', live: { checkedAt: '2026-01-02T10:00:00Z', analyzed: 4, available: 4, truncated: false, unpublished: 0, healthy: 3, needsWork: 1, critical: 0, averageScore: 80, signals: [{ label: 'Product identifiers', healthy: 3, needsWork: 1, critical: 0, notMeasured: 0 }], worst: [{ title: 'Linen sheet', status: 'Needs Work', issue: 'No barcode', url: null }] } }; });
    await visit('/ai/products', <AiDiscovery />, '/ai/:tab?');
    expect(body()).toContain('3/4 · 75%');
    expect(body()).toContain('No barcode');
  });

  it('IndexNow is only "found" after a real check of the storefront', async () => {
    live.make = () => merchantState((s) => { s.aiSettings.indexNowKey = 'abc123'; s.aiSettings.indexNowKeyFileUrl = 'https://acme-store.com/abc123.txt'; });
    const verify = vi.spyOn(publishing, 'verifyIndexNowKeyFile').mockResolvedValue({ url: 'u', finalUrl: 'u', verdict: 'missing', usable: false, httpStatus: 404, explanation: 'The file answered 404.', checkedAt: new Date().toISOString() });
    await visit('/seo', <IndexingTools />, '/seo');
    expect(screen.getByText('Not checked yet')).toBeTruthy();
    expect(screen.queryByText('Published')).toBeNull();
    expect(screen.queryByText('Mark unpublished')).toBeNull();
    await act(async () => { fireEvent.click(button('Check my storefront for the file')); });
    await waitFor(() => expect(verify).toHaveBeenCalledTimes(1));
    expect(await screen.findByText('The file answered 404.')).toBeTruthy();
  });
});

describe('keywords and speed show only what the server reported', () => {
  it('lists real tracked keywords with their real positions, and no competitor, gap or sitemap fixtures', async () => {
    live.make = () => merchantState((s) => {
      s.connections = s.connections.map((c) => (c.id === 'gsc' ? { ...c, status: 'connected' as const } : c));
      s.trackedKeywords = [{ keyword: 'linen sheets', addedAt: '2026-01-01', live: { position: 7.2, previousPosition: 9.1, clicks: 12, impressions: 340, history: [{ date: '2026-01-01', position: 9.1 }, { date: '2026-01-08', position: 7.2 }], source: 'manual' } }];
    });
    await visit('/keywords/tracker', <Keywords />, '/keywords/:tab?');
    expect(body()).toContain('linen sheets');
    expect(body()).toContain('7.2');
    expect(body()).not.toMatch(/Search features|Won: featured snippet|People also ask/);
  });

  it('competitors and mapping say not measured instead of listing invented rows', async () => {
    await visit('/keywords/competitors', <Keywords />, '/keywords/:tab?');
    expect(body()).toContain('Not measured. Rankvora has no keyword or link data for other sites');
  });

  it('suggestions are only the merchant\'s own untracked setup keywords', async () => {
    live.make = () => merchantState((s) => { s.keywordSuggestions = ['organic bedding']; });
    await visit('/keywords/suggestions', <Keywords />, '/keywords/:tab?');
    expect(body()).toContain('organic bedding');
    expect(body()).not.toMatch(/Volume \(year\)|Competition/);
  });

  it('speed shows the real report and no hardcoded extra cards', async () => {
    live.make = () => merchantState((s) => {
      s.speedTests = [{ id: 'tpl-home-mobile', templateId: 'tpl-home', url: 'https://acme-store.com/', device: 'mobile', runAt: new Date().toISOString(), lab: { lcp: 3.1, cls: 0.02, tbt: 120, fcp: null, speedIndex: null, ttfb: null }, field: null, opportunities: [{ id: 'unused-javascript', title: 'Reduce unused JavaScript', savingsMs: 900, detail: '120 KiB', resource: '' }], diagnostics: [], elementLcp: '', longTasks: [] }];
    });
    await visit('/speed', <Speed />, '/speed/:tab?');
    expect(body()).toContain('3.1');
    expect(body()).toContain('Reduce unused JavaScript');
    expect(body()).toContain('Not returned by the test');
    expect(body()).not.toMatch(/Page weight by type|Image formats served|Currency converter/);
  });
});
