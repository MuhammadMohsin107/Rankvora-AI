/** The content studio's API (backend: routes/content-studio.ts). */
import { api } from '../lib/api';

export type DraftType = 'blog' | 'page' | 'product' | 'collection';
export type ResourceType = 'product' | 'collection';
export type PageKind = 'faq' | 'about' | 'comparison' | 'other';
export type DraftStatus = 'draft' | 'unconfirmed' | 'published';

export interface DraftTarget {
  id: string;
  title: string;
  handle: string;
}

export interface DraftFields {
  pageKind: PageKind | null;
  title: string;
  /** The studio's text format, never HTML. */
  body: string;
  seoTitle: string;
  seoDescription: string;
  keyword: string;
  target: DraftTarget | null;
  blogId: string | null;
  author: string;
  aiModel: string | null;
}

export interface Draft extends DraftFields {
  id: string;
  type: DraftType;
  status: DraftStatus;
  published: { at: string; resourceId: string; handle: string; visible: boolean; adminUrl: string; publicUrl: string | null } | null;
  attempt: { at: string; visible: boolean; path: string } | null;
  lastError: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface DraftSummary {
  id: string;
  type: DraftType;
  pageKind: PageKind | null;
  title: string;
  keyword: string;
  targetTitle: string | null;
  status: DraftStatus;
  visible: boolean | null;
  createdAt: string;
  updatedAt: string;
}

export interface WriteGate { allowed: boolean; code: string | null; reason: string | null }
export interface Bounds { minLength: number; maxLength: number }

export interface Capabilities {
  ai: { configured: boolean; model: string | null };
  publish: { content: WriteGate; products: WriteGate; connected: boolean };
  seo: { title: Bounds; description: Bounds; suffixLength: number };
  author: string;
  keywords: string[];
  limits: { title: number; body: number; seoTitle: number; seoDescription: number; keyword: number; author: number; drafts: number };
}

export interface LostContent {
  videos: number;
  embeds: number;
  forms: number;
  scripts: number;
  images: number;
  styling: boolean;
  missingImages?: number;
}

export interface PublishReview {
  newHtml: string;
  newSeoTitle: string;
  newSeoDescription: string;
  current: { title: string; html: string; seoTitle: string; seoDescription: string } | null;
  currentHash: string | null;
  lost: LostContent | null;
  problems: string[];
  blocked: WriteGate | null;
}

export interface AiDraft {
  title: string;
  body: string;
  seoTitle: string;
  seoDescription: string;
  model: string;
  factsUsed: string[];
}

export interface AiDraftRequest {
  type: DraftType;
  pageKind?: PageKind | null;
  title?: string;
  keyword?: string;
  instructions?: string;
  targetId?: string;
  productIds?: string[];
  includeQa?: boolean;
}

export interface Blog { id: string; title: string; handle: string }
export interface ResourceHit { id: string; title: string; handle: string; status: string | null }

export interface StudioResource {
  id: string;
  type: ResourceType;
  title: string;
  handle: string;
  descriptionHtml: string;
  markup: string;
  lost: LostContent;
  seoTitle: string;
  seoDescription: string;
  /** A product's questions and answers, made only from facts on its record. */
  qa?: { markup: string; questions: number } | null;
}

const base = '/content-studio';

export const fetchCapabilities = () => api.get<Capabilities>(`${base}/capabilities`);
export const fetchDrafts = () => api.get<DraftSummary[]>(`${base}/drafts`);
export const fetchDraft = (id: string) => api.get<Draft>(`${base}/drafts/${encodeURIComponent(id)}`);
export const createDraft = (type: DraftType, fields: Partial<DraftFields>) => api.post<Draft>(`${base}/drafts`, { type, ...fields });
export const updateDraft = (id: string, version: string, fields: Partial<DraftFields>) => api.put<Draft>(`${base}/drafts/${id}`, { version, ...fields });
export const deleteDraft = (id: string) => api.delete<void>(`${base}/drafts/${id}`);

export const reviewDraft = (id: string) => api.post<PublishReview>(`${base}/drafts/${id}/review`);
export const publishDraft = (id: string, input: { version: string; visibility: 'hidden' | 'visible'; currentHash?: string }) =>
  api.post<Draft>(`${base}/drafts/${id}/publish`, input);
export const checkPublished = (id: string) => api.post<{ found: boolean; draft: Draft }>(`${base}/drafts/${id}/check`);
export const releaseDraft = (id: string) => api.post<Draft>(`${base}/drafts/${id}/release`);

export const draftWithAi = (input: AiDraftRequest) => api.post<AiDraft>(`${base}/ai-draft`, input);
export const previewBody = (body: string) => api.post<{ html: string }>(`${base}/preview`, { body });
export const fetchBlogs = () => api.get<Blog[]>(`${base}/blogs`);
export const searchResources = (type: ResourceType, search: string) =>
  api.get<ResourceHit[]>(`${base}/resources?type=${type}${search ? `&search=${encodeURIComponent(search)}` : ''}`);
export const fetchResource = (type: ResourceType, id: string) => api.get<StudioResource>(`${base}/resources/${type}/${id}`);
