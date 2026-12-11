import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { CATALOG_KIND_LIST } from '../data/catalogKinds';
import { HELP_SECTIONS, searchHelp } from '../data/help';
import { pillarList } from '../data/pillarMeta';
import { TOOL_PAGES } from '../data/toolPages';
import Help from './Help';

const guides = HELP_SECTIONS.flatMap((section) => section.guides);

const open = (url = '/help') => render(<MemoryRouter initialEntries={[url]}><Help /></MemoryRouter>);

async function search(container: HTMLElement, value: string) {
  await act(async () => {});
  await act(async () => {
    const field = container.querySelector('s-search-field') as HTMLElement & { value: string };
    field.value = value;
    field.dispatchEvent(new Event('input'));
  });
}

describe('help guides', () => {
  it('links only to pages the app has, and gives every guide its own address', () => {
    const pages = new Set([
      '/', '/integrations', '/onboarding',
      ...CATALOG_KIND_LIST.map((kind) => kind.listPath),
      ...TOOL_PAGES.map((page) => page.to),
      ...pillarList.flatMap((pillar) => [`/${pillar.key}`, ...pillar.subPillars.map((sub) => `/${pillar.key}/${sub.id}`)]),
    ]);
    const missing = guides.flatMap((guide) => (guide.link && !pages.has(guide.link.to.split('?')[0]!) ? [guide.link.to] : []));
    expect(missing).toEqual([]);
    expect(new Set(guides.map((guide) => guide.id)).size).toBe(guides.length);
  });

  it('covers every tool page', () => {
    const linked = new Set(guides.map((guide) => guide.link?.to.split('?')[0]));
    expect(TOOL_PAGES.map((page) => page.to).filter((to) => !linked.has(to))).toEqual([]);
  });

  it('names no support channel and no hidden module', () => {
    const everything = JSON.stringify(HELP_SECTIONS);
    expect(everything).not.toMatch(/support|contact|live chat|help ?desk|phone|@/i);
    expect(everything).not.toMatch(/\bCRO\b|conversion \(/i);
  });

  it('finds guides holding every word typed', () => {
    expect(searchHelp('INDEXED google').flatMap((section) => section.guides.map((guide) => guide.id))).toContain('index-coverage');
    expect(searchHelp('zebra')).toEqual([]);
    expect(searchHelp('   ')).toBe(HELP_SECTIONS);
  });
});

describe('help page', () => {
  it('lists every guide closed, and opens the one named in the address', () => {
    const { container } = open('/help?guide=indexnow');
    expect(container.querySelectorAll('details')).toHaveLength(guides.length);
    expect([...container.querySelectorAll('details[open]')].map((element) => element.id)).toEqual(['guide-indexnow']);
    expect(container.querySelector('#guide-indexnow s-button[href="/publishing?tab=indexnow"]')?.textContent).toBe('Open IndexNow');
  });

  it('narrows to what is searched for, says when nothing matches and offers everything back', async () => {
    const { container } = open();
    await search(container, 'robots.txt');
    expect(screen.getByRole('heading', { name: 'AI discovery' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Set up' })).not.toBeInTheDocument();
    // The only match is opened.
    expect(container.querySelectorAll('details[open]')).toHaveLength(1);

    await search(container, 'zebra');
    expect(screen.getByText('Nothing mentions “zebra”. Try fewer or different words.')).toBeInTheDocument();
    fireEvent.click([...container.querySelectorAll('s-button')].find((element) => element.textContent === 'Show all guides')!);
    expect(container.querySelectorAll('details')).toHaveLength(guides.length);
  });

  it('shows one topic at a time', () => {
    const { container } = open();
    fireEvent.click(screen.getByRole('tab', { name: /Publishing/ }));
    expect([...container.querySelectorAll('details')].map((element) => element.id)).toEqual(['guide-indexnow', 'guide-agent-files', 'guide-schema']);
  });
});
