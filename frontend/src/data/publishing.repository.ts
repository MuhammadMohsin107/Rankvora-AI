import { api } from '../lib/api';
import type { SchemaCatalog, SchemaContextKind } from './schema.repository';

/**
 * ─── Publishing to the storefront ────────────────────────────────────
 * Talks to /api/publishing: IndexNow submissions, the agent files Shopify serves, and the schema the
 * theme app extension prints. `request()` already unwraps `{ data }`.
 */

// ── IndexNow ──

export type KeyVerdict =
  | 'ok' | 'ok-redirect' | 'missing' | 'mismatch' | 'html' | 'password' | 'http-error' | 'redirect-elsewhere' | 'unreachable';

export interface KeyFileCheck {
  url: string;
  finalUrl: string;
  verdict: KeyVerdict;
  usable: boolean;
  httpStatus: number | null;
  explanation: string;
  checkedAt: string;
}

export type SubmitOutcome = 'accepted' | 'pending' | 'rejected' | 'failed' | 'partial' | 'not-sent' | 'nothing-to-send';

export interface SubmissionRecord {
  id: string;
  at: string;
  trigger: 'manual' | 'after-analysis';
  mode: 'all' | 'changed' | 'selected';
  outcome: SubmitOutcome;
  httpStatus: number | null;
  urlCount: number;
  receivedCount: number;
  explanation: string;
  responseDetail: string | null;
  sampleUrls: string[];
}

export interface IndexNowOverview {
  key: string | null;
  keySetAt: string | null;
  keyFileUrl: string | null;
  storefront: { origin: string; host: string; shopDomain: string | null } | null;
  storefrontProblem: string | null;
  settings: { autoSubmit: boolean; baselineAt: string | null; retryNotBefore: string | null };
  /** True while IndexNow has asked for no more requests. */
  waiting: boolean;
  log: SubmissionRecord[];
  maxSelectedUrls: number;
}

export interface SitemapPreview {
  readAt: string;
  total: number;
  baselineAt: string | null;
  changed: number | null;
  undated: number;
  changedSample: string[];
  files: number;
  skippedOtherHost: number;
  truncated: boolean;
  problems: string[];
}

export type SubmitRequest = { mode: 'all' } | { mode: 'changed' } | { mode: 'selected'; urls: string[] };

export const fetchIndexNow = () => api.get<IndexNowOverview>('/publishing/indexnow');
export const verifyIndexNowKeyFile = () => api.post<KeyFileCheck>('/publishing/indexnow/verify');
export const fetchSitemapPreview = () => api.get<SitemapPreview>('/publishing/indexnow/sitemap');
export const submitIndexNow = (request: SubmitRequest) => api.post<SubmissionRecord>('/publishing/indexnow/submit', request);
export const saveIndexNowAutoSubmit = (autoSubmit: boolean) =>
  api.put<IndexNowOverview['settings']>('/publishing/indexnow/settings', { autoSubmit });

// ── llms.txt / agents.md ──

export type AgentFileState = 'shopify-default' | 'generated' | 'customised' | 'missing' | 'password' | 'html' | 'unreadable';

export interface LiveAgentFile {
  path: string;
  url: string;
  state: AgentFileState;
  httpStatus: number | null;
  bytes: number | null;
  template: string | null;
  upToDate: boolean | null;
  detail: string;
}

export interface AgentTemplate {
  filename: string;
  path: string;
  content: string;
  bytes: number;
  includes: string[];
  omitted: string[];
}

export interface AgentFileStatus {
  checkedAt: string;
  shopDomain: string | null;
  files: LiveAgentFile[];
}

export interface AgentTemplateSet {
  templates: AgentTemplate[];
  shopDomain: string;
  capturedAt: string;
  source: { products: number; productsTruncated: boolean; collections: number; pages: number; policies: number };
  warnings: string[];
  files: LiveAgentFile[];
}

export const fetchAgentFileStatus = () => api.get<AgentFileStatus>('/publishing/agent-files/status');
export const fetchAgentTemplates = () => api.get<AgentTemplateSet>('/publishing/agent-files');

// ── Schema ──

export interface TemplateReport {
  type: string;
  context: SchemaContextKind;
  publishes: string[];
  cannot: Array<{ property: string; reason: string }>;
  missingRequired: string[];
  notes: string[];
  willOutput: boolean;
}

export interface SchemaPublishState {
  connected: boolean;
  state: 'never' | 'published' | 'changed';
  publishedAt: string | null;
  publishedTypes: Array<{ type: string; context: SchemaContextKind }>;
  report: TemplateReport[];
  themeEditorUrl: string | null;
}

export interface StorefrontSchemaCheck {
  checkedAt: string;
  url: string;
  context: SchemaContextKind;
  status: 'ok' | 'password' | 'unreadable';
  httpStatus: number | null;
  blocks: Array<{ source: 'rankvora' | 'other'; types: string[]; parseError: string | null }>;
  expected: string[];
  missing: string[];
  duplicates: Array<{ rankvora: string[]; other: string[] }>;
  summary: string;
}

export const fetchSchemaPublishState = () => api.get<SchemaPublishState>('/publishing/schema');
export const publishSchema = (remove = false) => api.post<SchemaPublishState>('/publishing/schema/publish', { remove });
export const checkStorefrontSchema = (request: { path?: string; context?: SchemaContextKind }) =>
  api.post<StorefrontSchemaCheck>('/publishing/schema/check', request);

/** Every type in the library, whatever page it belongs to. */
export const fetchWholeSchemaCatalog = () => api.get<SchemaCatalog>('/schema/catalog');
