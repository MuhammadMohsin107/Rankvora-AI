import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgentTemplateSet, IndexNowOverview, LiveAgentFile, SchemaPublishState, SubmissionRecord } from '../data/publishing.repository';
import { ApiError } from '../lib/api';

// Only the network is stood in for: the tabs, forms, dialogs and messages are real.
vi.mock('../data/publishing.repository', () => ({
  fetchIndexNow: vi.fn(),
  verifyIndexNowKeyFile: vi.fn(),
  fetchSitemapPreview: vi.fn(),
  submitIndexNow: vi.fn(),
  saveIndexNowAutoSubmit: vi.fn(),
  fetchAgentFileStatus: vi.fn(),
  fetchAgentTemplates: vi.fn(),
  fetchSchemaPublishState: vi.fn(),
  publishSchema: vi.fn(),
  checkStorefrontSchema: vi.fn(),
  fetchWholeSchemaCatalog: vi.fn(),
}));
vi.mock('../data/aiDiscovery.repository', () => ({ saveIndexNowKey: vi.fn(), removeIndexNowKey: vi.fn() }));
vi.mock('../data/schema.repository', () => ({
  fetchSchemaTemplate: vi.fn(),
  fetchSchemaTemplates: vi.fn(),
  previewSchemaTemplate: vi.fn(),
  saveSchemaTemplate: vi.fn(),
}));

import { ToastProvider } from '../components/Toast';
import { saveIndexNowKey } from '../data/aiDiscovery.repository';
import * as publishing from '../data/publishing.repository';
import * as schema from '../data/schema.repository';
import Publishing from './Publishing';

const KEY = 'a1b2c3d4e5f60718';

const record = (over: Partial<SubmissionRecord> = {}): SubmissionRecord => ({
  id: 'r1', at: '2026-06-10T10:00:00Z', trigger: 'manual', mode: 'all', outcome: 'accepted', httpStatus: 200,
  urlCount: 2, receivedCount: 2, explanation: 'IndexNow accepted 2 addresses (HTTP 200).', responseDetail: null, sampleUrls: [], ...over,
});

const overview = (over: Partial<IndexNowOverview> = {}): IndexNowOverview => ({
  key: KEY, keySetAt: '2026-06-01T00:00:00Z', keyFileUrl: `https://shop.example.com/${KEY}.txt`,
  storefront: { origin: 'https://shop.example.com', host: 'shop.example.com', shopDomain: 'shop.myshopify.com' }, storefrontProblem: null,
  settings: { autoSubmit: false, baselineAt: null, retryNotBefore: null }, waiting: false, log: [], maxSelectedUrls: 500, ...over,
});

function LocationProbe() {
  return <p data-testid="where">{useLocation().search}</p>;
}

async function open(url = '/publishing') {
  render(
    <MemoryRouter initialEntries={[url]}>
      <ToastProvider>
        <LocationProbe />
        <Publishing />
      </ToastProvider>
    </MemoryRouter>,
  );
  // The loads resolve, and the Polaris fields attach their listeners in an effect.
  await act(async () => {});
}

const button = (label: string) => screen.getByText(label, { selector: 's-button' });
const press = async (element: Element) => { await act(async () => { fireEvent.click(element); }); };
const banner = (heading: string) => document.querySelector(`s-banner[heading="${heading}"]`);

async function set(selector: string, property: 'value' | 'checked', value: unknown, event: string) {
  const element = document.querySelector(selector) as HTMLElement;
  await act(async () => {
    Object.assign(element, { [property]: value });
    element.dispatchEvent(new Event(event));
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(publishing.fetchIndexNow).mockResolvedValue(overview());
});

describe('IndexNow', () => {
  it('offers to make a key, and nothing can be submitted without one', async () => {
    vi.mocked(publishing.fetchIndexNow).mockResolvedValue(overview({ key: null, keyFileUrl: null }));
    vi.mocked(saveIndexNowKey).mockResolvedValue({ indexNowKey: KEY, indexNowKeySetAt: '2026-06-10T00:00:00Z' });
    await open();

    expect(button('Submit all pages')).toHaveAttribute('disabled');
    expect(screen.getByText('Nothing has been submitted yet.')).toBeInTheDocument();
    await press(button('Generate key'));
    expect(saveIndexNowKey).toHaveBeenCalledWith(undefined);
  });

  it('asks before submitting everything, and does not show a 202 as accepted', async () => {
    vi.mocked(publishing.submitIndexNow).mockResolvedValue(record({ outcome: 'pending', httpStatus: 202, explanation: 'IndexNow received 2 addresses (HTTP 202).' }));
    await open();
    expect(button('Submit changed pages')).toHaveAttribute('disabled');

    await press(button('Submit all pages'));
    expect(publishing.submitIndexNow).not.toHaveBeenCalled();
    await press(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Submit all pages' }));

    expect(publishing.submitIndexNow).toHaveBeenCalledWith({ mode: 'all' });
    expect(banner('Received, not confirmed')).toHaveAttribute('tone', 'warning');
    expect(banner('Accepted')).toBeNull();
  });

  it('sends the chosen lines, and shows why a submission was not attempted', async () => {
    vi.mocked(publishing.submitIndexNow).mockRejectedValue(new ApiError('These are not addresses on shop.example.com: https://x.example.com/a.', 400));
    await open();

    await set('s-text-area[label="Submit chosen pages"]', 'value', ' /products/mug \n\nhttps://x.example.com/a', 'input');
    await press(button('Submit these pages'));

    expect(publishing.submitIndexNow).toHaveBeenCalledWith({ mode: 'selected', urls: ['/products/mug', 'https://x.example.com/a'] });
    expect(screen.getByRole('alert')).toHaveTextContent('These are not addresses on shop.example.com');
  });

  it('reports what the key file check found', async () => {
    vi.mocked(publishing.verifyIndexNowKeyFile).mockResolvedValue({
      url: '', finalUrl: '', verdict: 'missing', usable: false, httpStatus: 404, explanation: 'The key file is not published.', checkedAt: '2026-06-10T00:00:00Z',
    });
    await open();
    await press(button('Check key file'));
    expect(banner('Key file not verified')).toHaveTextContent('The key file is not published.');
  });

  it('lists every attempt with the status that came back, and waits when asked to', async () => {
    vi.mocked(publishing.fetchIndexNow).mockResolvedValue(overview({
      waiting: true,
      settings: { autoSubmit: false, baselineAt: null, retryNotBefore: '2026-06-10T12:00:00Z' },
      log: [record({ outcome: 'rejected', httpStatus: 429, receivedCount: 0, explanation: 'Too many requests (HTTP 429).' })],
    }));
    await open();

    expect(screen.getByText(/HTTP 429 · 0 of 2 received/)).toBeInTheDocument();
    expect(screen.getByText('Refused')).toBeInTheDocument();
    expect(banner('Waiting')).not.toBeNull();
    expect(button('Submit all pages')).toHaveAttribute('disabled');
  });

  it('puts the automatic submission switch back when saving it fails', async () => {
    vi.mocked(publishing.saveIndexNowAutoSubmit).mockRejectedValue(new ApiError('Not saved.', 500));
    await open();
    await set('s-switch[label="Submit changed pages after each analysis"]', 'checked', true, 'change');

    expect(publishing.saveIndexNowAutoSubmit).toHaveBeenCalledWith(true);
    expect(screen.getByRole('alert')).toHaveTextContent('Not saved.');
    expect((document.querySelector('s-switch') as HTMLElement & { checked: boolean }).checked).toBeFalsy();
  });
});

const live = (path: string, over: Partial<LiveAgentFile> = {}): LiveAgentFile => ({
  path, url: `https://shop.example.com${path}`, state: 'shopify-default', httpStatus: 200, bytes: 900, template: null, upToDate: null,
  detail: 'Serving Shopify’s own default file.', ...over,
});

describe('llms.txt and agents.md', () => {
  const templates: AgentTemplateSet = {
    shopDomain: 'shop.myshopify.com', capturedAt: '2026-06-10T00:00:00Z', warnings: ['pages: no access'],
    source: { products: 3, productsTruncated: false, collections: 1, pages: 0, policies: 2 },
    templates: [{ filename: 'llms.txt.liquid', path: '/llms.txt', content: '# Shop', bytes: 6, includes: ['3 products'], omitted: [] }],
    files: [live('/llms.txt', { state: 'generated', upToDate: false, detail: 'Serving your Rankvora AI llms.txt.liquid template.' })],
  };

  it('shows what is served, then builds templates and compares them with it', async () => {
    vi.mocked(publishing.fetchAgentFileStatus).mockResolvedValue({ checkedAt: '2026-06-10T00:00:00Z', shopDomain: 'shop.myshopify.com', files: [live('/llms.txt')] });
    vi.mocked(publishing.fetchAgentTemplates).mockResolvedValue(templates);
    await open('/publishing?tab=agent-files');
    expect(screen.getByText('Shopify’s default')).toBeInTheDocument();

    await press(button('Build templates'));

    expect(screen.getByRole('textbox', { name: 'llms.txt.liquid contents' })).toHaveValue('# Shop');
    expect(screen.getByText('Differs from template')).toBeInTheDocument();
    expect(banner('Some of your store could not be read')).toHaveTextContent('pages: no access');
  });

  it('says why the templates could not be built', async () => {
    vi.mocked(publishing.fetchAgentFileStatus).mockResolvedValue({ checkedAt: '2026-06-10T00:00:00Z', shopDomain: null, files: [] });
    vi.mocked(publishing.fetchAgentTemplates).mockRejectedValue(new ApiError('Connect your Shopify store first.', 409));
    await open('/publishing?tab=agent-files');
    await press(button('Build templates'));
    expect(screen.getByRole('alert')).toHaveTextContent('Connect your Shopify store first.');
  });
});

describe('Schema', () => {
  const state = (over: Partial<SchemaPublishState> = {}): SchemaPublishState => ({
    connected: true, state: 'never', publishedAt: null, publishedTypes: [], themeEditorUrl: 'https://shop.myshopify.com/admin/themes/current/editor',
    report: [{ type: 'Product', context: 'product', publishes: ['name'], cannot: [{ property: 'dateModified', reason: 'The theme cannot read it.' }], missingRequired: ['offers'], notes: [], willOutput: true }],
    ...over,
  });

  beforeEach(() => {
    vi.mocked(publishing.fetchSchemaPublishState).mockResolvedValue(state());
    vi.mocked(publishing.fetchWholeSchemaCatalog).mockResolvedValue({
      fields: [],
      types: [
        { type: 'Product', category: 'Commerce', description: 'A product.', contexts: ['product'], builtIn: true, googleDocs: null, properties: [] },
        { type: 'Recipe', category: 'Content', description: 'A recipe.', contexts: ['article'], builtIn: true, googleDocs: null, properties: [] },
      ],
    });
    vi.mocked(schema.fetchSchemaTemplates).mockResolvedValue([{ type: 'Product', context: 'product', enabled: true, properties: {} }]);
    vi.mocked(schema.fetchSchemaTemplate).mockImplementation(async (type, context) => ({ type, context, enabled: false, properties: {} }));
    vi.mocked(schema.saveSchemaTemplate).mockImplementation(async (type, context, body) => ({ type, context, ...body }));
  });

  it('says what will not be printed, publishes, and explains the deploy step', async () => {
    vi.mocked(publishing.publishSchema).mockResolvedValue(state({ state: 'published' }));
    await open('/publishing?tab=schema');

    expect(screen.getByText('Cannot print dateModified:')).toBeInTheDocument();
    expect(screen.getByText('Google also needs:')).toBeInTheDocument();
    expect(banner('If “Rankvora AI schema” is not listed')).toHaveTextContent('theme extension has been released');
    expect(button('Switch on in theme editor')).toHaveAttribute('target', '_blank');

    await press(button('Publish'));
    expect(publishing.publishSchema).toHaveBeenCalledWith(false);
  });

  it('shows the less common types on request and saves a switch', async () => {
    await open('/publishing?tab=schema');
    expect(document.querySelector('s-switch[label="Recipe on blog articles"]')).toBeNull();
    await press(button('Show all types'));

    await set('s-switch[label="Recipe on blog articles"]', 'checked', true, 'change');
    expect(schema.saveSchemaTemplate).toHaveBeenCalledWith('Recipe', 'article', { enabled: true, properties: {} });
  });

  it('warns when the page describes the same thing twice', async () => {
    vi.mocked(publishing.checkStorefrontSchema).mockResolvedValue({
      checkedAt: '2026-06-10T00:00:00Z', url: 'https://shop.example.com/products/mug', context: 'product', status: 'ok', httpStatus: 200,
      blocks: [{ source: 'rankvora', types: ['Product'], parseError: null }, { source: 'other', types: ['Product'], parseError: null }],
      expected: ['Product'], missing: [], duplicates: [{ rankvora: ['Product'], other: ['Product'] }], summary: 'Product is on the page.',
    });
    await open('/publishing?tab=schema');
    await press(button('Check page'));

    expect(publishing.checkStorefrontSchema).toHaveBeenCalledWith({ context: 'product' });
    expect(screen.getByText('Theme or another app')).toBeInTheDocument();
    expect(banner('Described twice')).toHaveTextContent('your theme or another app prints Product');
  });
});

describe('the page itself', () => {
  it('keeps the other address parameters when a tab is chosen, and offers a retry when loading fails', async () => {
    vi.mocked(publishing.fetchAgentFileStatus).mockRejectedValue(new ApiError('Shopify could not be reached.', 502));
    await open('/publishing?host=abc&shop=shop.myshopify.com');

    await press(screen.getByRole('tab', { name: 'llms.txt and agents.md' }));

    expect(screen.getByTestId('where')).toHaveTextContent('host=abc');
    expect(screen.getByTestId('where')).toHaveTextContent('tab=agent-files');
    // The failure is the page's empty-state card, announced, with the reason under its title.
    expect(screen.getByRole('heading', { name: 'Your storefront files could not be checked' }).closest('[role="alert"]')).toHaveTextContent('Shopify could not be reached.');
    await press(button('Try again'));
    expect(publishing.fetchAgentFileStatus).toHaveBeenCalledTimes(2);
  });
});
