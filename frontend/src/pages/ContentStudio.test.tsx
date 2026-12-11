import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '../components/Toast';
import type { Capabilities, Draft, PublishReview } from '../data/contentStudio.repository';
import { api, ApiError } from '../lib/api';
import ContentStudio from './ContentStudio';

vi.mock('../lib/api', async (importActual) => ({
  ...(await importActual<typeof import('../lib/api')>()),
  api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), delete: vi.fn(), download: vi.fn(), upload: vi.fn() },
}));

const ID = 'aaaaaaaaaaaaaaaa';
const allowed = { allowed: true, code: null, reason: null };
const capabilities: Capabilities = {
  ai: { configured: true, model: 'test-model' },
  publish: { content: allowed, products: allowed, connected: true },
  seo: { title: { minLength: 30, maxLength: 60 }, description: { minLength: 70, maxLength: 160 }, suffixLength: 0 },
  author: 'Mug Store',
  keywords: [],
  limits: { title: 255, body: 30_000, seoTitle: 200, seoDescription: 500, keyword: 100, author: 80, drafts: 100 },
};

const draftOf = (changes: Partial<Draft> = {}): Draft => ({
  id: ID, type: 'page', pageKind: 'about', title: 'Our story', body: 'We make mugs.', seoTitle: '', seoDescription: '', keyword: '',
  target: null, blogId: null, author: '', aiModel: null, status: 'draft', published: null, attempt: null, lastError: null,
  createdAt: '2026-12-01T10:00:00.000Z', updatedAt: '2026-12-01T10:00:00.000Z', ...changes,
});

const reviewOf = (changes: Partial<PublishReview> = {}): PublishReview => ({
  newHtml: '<p>We make mugs.</p>', newSeoTitle: '', newSeoDescription: '', current: null, currentHash: null, lost: null, problems: [], blocked: null, ...changes,
});

let stored: Draft;
let review: PublishReview;
let caps: Capabilities;
let publishAnswer: () => Promise<Draft>;

beforeEach(() => {
  stored = draftOf();
  review = reviewOf();
  caps = capabilities;
  publishAnswer = async () => {
    stored = draftOf({ status: 'published', published: { at: '2026-12-02T10:00:00.000Z', resourceId: 'gid://shopify/Page/1', handle: 'our-story', visible: false, adminUrl: 'https://shop.example/admin/pages/1', publicUrl: null } });
    return stored;
  };
  vi.mocked(api.get).mockImplementation(async (path: string) => {
    if (path === '/content-studio/capabilities') return caps;
    if (path === '/content-studio/drafts') {
      return [
        { id: ID, type: 'page', pageKind: 'about', title: 'Our story', keyword: 'handmade mugs', targetTitle: null, status: 'draft', visible: null, createdAt: stored.createdAt, updatedAt: stored.updatedAt },
        { id: 'bbbbbbbbbbbbbbbb', type: 'blog', pageKind: null, title: 'Caring for mugs', keyword: '', targetTitle: null, status: 'published', visible: true, createdAt: stored.createdAt, updatedAt: stored.updatedAt },
      ] as never;
    }
    if (path === `/content-studio/drafts/${ID}`) return stored as never;
    if (path.startsWith('/content-studio/resources/product/')) {
      return { id: '1', type: 'product', title: 'Blue Mug', handle: 'blue-mug', descriptionHtml: '<p>Old words.</p>', markup: 'Old words.', lost: { videos: 0, embeds: 1, forms: 0, scripts: 0, images: 0, styling: false }, seoTitle: '', seoDescription: '' } as never;
    }
    throw new Error(`unexpected GET ${path}`);
  });
  vi.mocked(api.post).mockImplementation(async (path: string, body?: unknown) => {
    if (path === '/content-studio/drafts') {
      stored = draftOf(body as Partial<Draft>);
      return stored as never;
    }
    if (path === `/content-studio/drafts/${ID}/review`) return review as never;
    if (path === `/content-studio/drafts/${ID}/publish`) return await publishAnswer() as never;
    if (path === `/content-studio/drafts/${ID}/check`) return { found: false, draft: stored } as never;
    if (path === '/content-studio/preview') return { html: '<p>Preview</p>' } as never;
    throw new Error(`unexpected POST ${path}`);
  });
  vi.mocked(api.delete).mockResolvedValue(undefined);
});

function Where() {
  const { search } = useLocation();
  return <p data-testid="where">{search}</p>;
}

function openAt(url: string) {
  render(
    <ToastProvider>
      <MemoryRouter initialEntries={[url]}>
        <Where />
        <ContentStudio />
      </MemoryRouter>
    </ToastProvider>,
  );
}

const sButton = (text: string) => screen.getByText((_, element) => element?.tagName === 'S-BUTTON' && element.textContent?.trim() === text);
const findSButton = (text: string) => screen.findByText((_, element) => element?.tagName === 'S-BUTTON' && element.textContent?.trim() === text);
const field = (label: string) => document.querySelector(`[label="${label}"]`) as HTMLElement & { value: string };
const banner = (heading: string) => document.querySelector(`s-banner[heading="${heading}"]`);

async function type(label: string, value: string) {
  // A field that has only just appeared attaches its listener in an effect: let that run first.
  await act(async () => {});
  await act(async () => {
    const element = field(label);
    element.value = value;
    element.dispatchEvent(new Event('input'));
  });
}

const publishCalls = () => vi.mocked(api.post).mock.calls.filter(([path]) => path.endsWith('/publish'));

describe('the list of drafts', () => {
  it('shows each draft’s state, finds one by keyword, and asks before deleting', async () => {
    openAt('/content-studio');
    expect(await screen.findByRole('link', { name: 'Our story' })).toBeInTheDocument();
    expect(screen.getByText('Draft')).toBeInTheDocument();
    expect(screen.getByText('Published')).toBeInTheDocument();

    await type('Search drafts', 'handmade');
    expect(screen.queryByRole('link', { name: 'Caring for mugs' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Delete Our story' }));
    expect(api.delete).not.toHaveBeenCalled();
    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(api.delete).toHaveBeenCalledWith(`/content-studio/drafts/${ID}`));
  });
});

describe('writing', () => {
  it('starts from the keyword in the address and saves a new draft under its own address', async () => {
    openAt('/content-studio?new=page&keyword=handmade%20mugs');
    expect(field('Keyword to write for (optional)').getAttribute('value')).toBe('handmade mugs');

    await type('Title', 'Our story');
    await type('Content', 'We make mugs.');
    expect(screen.getByText('Unsaved changes')).toBeInTheDocument();
    fireEvent.click(sButton('Save draft'));

    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent(`draft=${ID}`));
    expect(api.post).toHaveBeenCalledWith('/content-studio/drafts', expect.objectContaining({ type: 'page', title: 'Our story', body: 'We make mugs.', keyword: 'handmade mugs' }));
    expect(await screen.findByText('All changes saved')).toBeInTheDocument();
    // What was just saved is handed on, not read back.
    expect(api.get).not.toHaveBeenCalledWith(`/content-studio/drafts/${ID}`);
  });

  it('saves a draft that has no address yet before reviewing it', async () => {
    openAt('/content-studio?new=page');
    await type('Title', 'Our story');
    await type('Content', 'We make mugs.');
    fireEvent.click(sButton('Review and publish'));
    await findSButton('Save to Shopify as hidden');
    expect(screen.getByTestId('where')).toHaveTextContent(`draft=${ID}`);
    expect(vi.mocked(api.post).mock.calls.map(([path]) => path)).toEqual(['/content-studio/drafts', `/content-studio/drafts/${ID}/review`]);
  });

  it('asks before leaving unsaved work', async () => {
    openAt(`/content-studio?draft=${ID}`);
    await findSButton('Review and publish');
    await type('Title', 'Changed');

    fireEvent.click(sButton('All drafts'));
    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Cancel' }));
    expect(screen.getByTestId('where')).toHaveTextContent(`draft=${ID}`);

    fireEvent.click(sButton('All drafts'));
    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Leave' }));
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent(/^$/));
    expect(window.sessionStorage.getItem(`rankvora:content-draft:${ID}`)).toBeNull();
  });

  it('offers unsaved text again after the page was left some other way', async () => {
    window.sessionStorage.setItem(`rankvora:content-draft:${ID}`, JSON.stringify({ ...draftOf(), body: 'Typed and never saved.' }));
    openAt(`/content-studio?draft=${ID}`);
    await waitFor(() => expect(banner('You have changes from earlier that were not saved')).not.toBeNull());
    fireEvent.click(sButton('Restore them'));
    expect(field('Content').getAttribute('value') ?? field('Content').value).toBe('Typed and never saved.');
    expect(screen.getByText('Unsaved changes')).toBeInTheDocument();
  });

  it('previews in a frame that can run nothing', async () => {
    openAt(`/content-studio?draft=${ID}`);
    await findSButton('Review and publish');
    fireEvent.click(screen.getByRole('tab', { name: 'Preview' }));
    const frame = await screen.findByTitle('Preview');
    expect(frame).toHaveAttribute('sandbox', '');
    expect(frame.getAttribute('srcdoc')).toContain("default-src 'none'");
  });

  it('says so when AI drafting is not set up, and the draft can still be written', async () => {
    caps = { ...capabilities, ai: { configured: false, model: null } };
    openAt('/content-studio?new=page');
    expect(await screen.findByText(/AI drafting is not set up on this server/)).toBeInTheDocument();
    expect(field('Content')).not.toBeNull();
  });
});

describe('opened from a product', () => {
  const mug = (qa: { markup: string; questions: number } | null) => {
    const base = vi.mocked(api.get).getMockImplementation()!;
    vi.mocked(api.get).mockImplementation(async (path: string) => (path === '/content-studio/resources/product/1'
      ? { id: '1', type: 'product', title: 'Blue Mug', handle: 'blue-mug', descriptionHtml: '<p>Old words.</p>', markup: 'Old words.', lost: { videos: 0, embeds: 0, forms: 0, scripts: 0, images: 0, styling: false }, seoTitle: '', seoDescription: '', qa } as never
      : base(path)));
  };

  it('starts with the product chosen and appends questions answered from its record', async () => {
    mug({ markup: '## Questions and answers\n\n### What is it made of?\n\nClay.', questions: 1 });
    openAt('/content-studio?new=product&target=1&qa=1');
    expect(await screen.findByTitle('Current description of Blue Mug')).toBeInTheDocument();
    expect(banner('Add questions and answers to this description')).not.toBeNull();
    // Choosing the product the link named is not an edit.
    expect(screen.queryByText('Unsaved changes')).not.toBeInTheDocument();

    fireEvent.click(await findSButton('Add Q&A from product facts'));
    expect(field('New description').getAttribute('value')).toBe('Old words.\n\n## Questions and answers\n\n### What is it made of?\n\nClay.');
    expect(screen.getByText('Unsaved changes')).toBeInTheDocument();
    expect(sButton('Add Q&A from product facts')).toHaveAttribute('disabled');
    expect(screen.getByRole('checkbox', { name: /questions and answers section/ })).toBeChecked();
  });

  it('asks the AI draft for the questions section when the option is ticked', async () => {
    mug(null);
    const base = vi.mocked(api.post).getMockImplementation()!;
    vi.mocked(api.post).mockImplementation(async (path: string, body?: unknown) => (path === '/content-studio/ai-draft'
      ? { title: '', body: 'Fresh words.', seoTitle: '', seoDescription: '', model: 'test-model', factsUsed: [] } as never
      : base(path, body)));
    openAt('/content-studio?new=product&target=1&qa=1');
    await screen.findByTitle('Current description of Blue Mug');

    fireEvent.click(sButton('Draft with AI'));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/content-studio/ai-draft', expect.objectContaining({ type: 'product', targetId: '1', includeQa: true })));
  });

  it('offers no questions when the record holds nothing to answer them from', async () => {
    mug(null);
    openAt('/content-studio?new=product&target=1&qa=1');
    expect(await findSButton('Add Q&A from product facts')).toHaveAttribute('disabled');
    expect(screen.getByText(/no options, brand, type or fact fields/)).toBeInTheDocument();
  });

  it('says so when the product cannot be read, and ignores a target that is not an id', async () => {
    const base = vi.mocked(api.get).getMockImplementation()!;
    vi.mocked(api.get).mockImplementation(async (path: string) => {
      if (path.startsWith('/content-studio/resources/')) throw new ApiError('That product is no longer in your store.', 404, 'NOT_FOUND');
      return base(path);
    });
    openAt('/content-studio?new=product&target=9');
    await waitFor(() => expect(banner('That product could not be opened')).toHaveTextContent('no longer in your store'));

    vi.mocked(api.get).mockClear();
    openAt('/content-studio?new=product&target=..%2Fdrafts');
    await act(async () => {});
    expect(vi.mocked(api.get).mock.calls.some(([path]) => path.startsWith('/content-studio/resources/'))).toBe(false);
  });
});

describe('publishing', () => {
  it('saves a page hidden, and asks again before showing it to everyone', async () => {
    openAt(`/content-studio?draft=${ID}`);
    fireEvent.click(await findSButton('Review and publish'));
    await findSButton('Save to Shopify as hidden');

    fireEvent.click(sButton('Publish now'));
    const dialog = screen.getByRole('alertdialog');
    expect(dialog).toHaveTextContent('becomes visible to shoppers');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(publishCalls()).toHaveLength(0);

    fireEvent.click(sButton('Save to Shopify as hidden'));
    expect(await screen.findByText('Saved in Shopify as hidden')).toBeInTheDocument();
    expect(publishCalls()).toEqual([[`/content-studio/drafts/${ID}/publish`, { version: '2026-12-01T10:00:00.000Z', visibility: 'hidden' }]]);
    expect(screen.queryByText('Review and publish')).not.toBeInTheDocument();
  });

  it('offers no publishing while something stands in the way', async () => {
    review = reviewOf({ problems: ['Add a title.'], blocked: { allowed: false, code: 'MISSING_WRITE_SCOPE', reason: 'Reconnect your Shopify store.' } });
    openAt(`/content-studio?draft=${ID}`);
    fireEvent.click(await findSButton('Review and publish'));
    expect(await screen.findByText('Add a title.')).toBeInTheDocument();
    expect(sButton('Save to Shopify as hidden')).toHaveAttribute('disabled');
    expect(sButton('Publish now')).toHaveAttribute('disabled');
    expect(sButton('Open Integrations')).toBeInTheDocument();
  });

  it('locks a draft Shopify did not confirm until it has been checked', async () => {
    publishAnswer = async () => {
      stored = draftOf({ status: 'unconfirmed', attempt: { at: '2026-12-02T10:00:00.000Z', visible: false, path: '/pages/our-story' }, updatedAt: '2026-12-02T10:00:00.000Z' });
      throw new ApiError('Shopify did not confirm whether this was published.', 502, 'PUBLISH_UNCONFIRMED');
    };
    openAt(`/content-studio?draft=${ID}`);
    fireEvent.click(await findSButton('Review and publish'));
    fireEvent.click(await findSButton('Save to Shopify as hidden'));

    expect(await screen.findByText('Shopify did not confirm this')).toBeInTheDocument();
    expect(screen.getByText('Check Shopify', { selector: 's-badge' })).toBeInTheDocument();
    expect(screen.queryByText('Review and publish')).not.toBeInTheDocument();
    expect(field('Title')).toHaveAttribute('disabled');

    fireEvent.click(sButton('Check Shopify'));
    expect(await screen.findByText(/Shopify has nothing from that attempt/)).toBeInTheDocument();
  });

  it('replaces a description only after a confirmation, naming the one that was reviewed', async () => {
    stored = draftOf({ type: 'product', pageKind: null, title: 'Blue Mug', body: 'New words.', target: { id: '1', title: 'Blue Mug', handle: 'blue-mug' } });
    review = reviewOf({
      newHtml: '<p>New words.</p>',
      current: { title: 'Blue Mug', html: '<p>Old words.</p>', seoTitle: '', seoDescription: '' },
      currentHash: 'c'.repeat(64),
      lost: { videos: 0, embeds: 1, forms: 0, scripts: 0, images: 0, styling: false, missingImages: 0 },
    });
    openAt(`/content-studio?draft=${ID}`);
    fireEvent.click(await findSButton('Review and publish'));

    expect((await screen.findByTitle('Current description')).getAttribute('srcdoc')).toContain('Old words.');
    expect(screen.getByTitle('New description').getAttribute('srcdoc')).toContain('New words.');
    expect(banner('Replacing the description removes things it holds now')).toHaveTextContent('1 embedded frame');

    fireEvent.click(sButton('Replace description'));
    expect(publishCalls()).toHaveLength(0);
    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Replace it' }));
    await waitFor(() => expect(publishCalls()).toHaveLength(1));
    expect(publishCalls()[0]![1]).toEqual({ version: '2026-12-01T10:00:00.000Z', visibility: 'visible', currentHash: 'c'.repeat(64) });
  });
});
