/** Wording and small rules the studio's screens share. */
import type { Draft, DraftFields, DraftStatus, DraftType, LostContent, PageKind } from '../../data/contentStudio.repository';
import type { BadgeTone } from '../polaris/Badge';

export const DRAFT_TYPES: readonly DraftType[] = ['blog', 'page', 'product', 'collection'];
export const PAGE_KINDS: readonly PageKind[] = ['faq', 'about', 'comparison', 'other'];

export const TYPE_LABEL: Record<DraftType, string> = {
  blog: 'Blog post',
  page: 'Page',
  product: 'Product description',
  collection: 'Collection description',
};

export const TYPE_HINT: Record<DraftType, string> = {
  blog: 'An article for one of your blogs.',
  page: 'FAQ, about us or a comparison.',
  product: 'Rewrite what one product says.',
  collection: 'Rewrite what one collection says.',
};

export const PAGE_KIND_LABEL: Record<PageKind, string> = {
  faq: 'Questions and answers (FAQ)',
  about: 'About the store',
  comparison: 'Product comparison',
  other: 'Something else',
};

export const isRewrite = (type: DraftType): type is 'product' | 'collection' => type === 'product' || type === 'collection';

export const draftTypeOf = (value: string | null): DraftType | null => DRAFT_TYPES.find((type) => type === value) ?? null;

export function statusOf(status: DraftStatus, visible: boolean | null): { label: string; tone: BadgeTone } {
  if (status === 'unconfirmed') return { label: 'Check Shopify', tone: 'critical' };
  if (status === 'published') return visible === false ? { label: 'In Shopify, hidden', tone: 'info' } : { label: 'Published', tone: 'success' };
  return { label: 'Draft', tone: 'neutral' };
}

export type DraftForm = DraftFields & { type: DraftType };

export const blankForm = (type: DraftType, keyword: string): DraftForm => ({
  type,
  pageKind: type === 'page' ? 'other' : null,
  title: '',
  body: '',
  seoTitle: '',
  seoDescription: '',
  keyword,
  target: null,
  blogId: null,
  author: '',
  aiModel: null,
});

export const formOf = (draft: Draft): DraftForm => ({
  type: draft.type,
  pageKind: draft.pageKind,
  title: draft.title,
  body: draft.body,
  seoTitle: draft.seoTitle,
  seoDescription: draft.seoDescription,
  keyword: draft.keyword,
  target: draft.target,
  blogId: draft.blogId,
  author: draft.author,
  aiModel: draft.aiModel,
});

export const fieldsOf = ({ type: _type, ...fields }: DraftForm): DraftFields => fields;

export const sameForm = (a: DraftForm, b: DraftForm) => JSON.stringify(a) === JSON.stringify(b);

/** What a rewrite would remove, in words. Empty when nothing would be. */
export function lostWords(lost: LostContent): string[] {
  const counted = (count: number, one: string) => (count > 0 ? [`${count} ${one}${count === 1 ? '' : 's'}`] : []);
  return [
    ...counted(lost.videos, 'video'),
    ...counted(lost.embeds, 'embedded frame'),
    ...counted(lost.forms, 'form'),
    ...counted(lost.scripts, 'script'),
    ...counted(lost.images, 'image that cannot be kept'),
    ...counted(lost.missingImages ?? 0, 'image left out of the new text'),
    ...(lost.styling ? ['custom styling and layout'] : []),
  ];
}

export const messageOf = (error: unknown) => (error instanceof Error ? error.message : 'Something went wrong. Please try again.');

export const hintClass = 'text-[11.5px] leading-snug text-surface-500';
