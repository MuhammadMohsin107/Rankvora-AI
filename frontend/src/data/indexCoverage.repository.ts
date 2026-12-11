import { api } from '../lib/api';

/** Google index coverage: every sitemap page, checked in batches (backend services/index-coverage.service.ts). */

export type PageStatus = 'pending' | 'indexed' | 'not-indexed' | 'unanswered';
export type CoverageFilter = 'all' | PageStatus;
export type RunKind = 'all' | 'not-indexed' | 'unanswered' | 'selected';

export interface CoveragePage {
  url: string;
  status: PageStatus;
  due: boolean;
  reason: string | null;
  checkedAt: string | null;
  lastCrawlTime: string | null;
  googleCanonical: string | null;
  userCanonical: string | null;
  robotsTxtState: string | null;
  indexingState: string | null;
  pageFetchState: string | null;
  inspectionLink: string | null;
  error: string | null;
  change: 'now-indexed' | 'dropped' | null;
  changes: Array<{ at: string; status: 'indexed' | 'not-indexed'; reason: string | null }>;
}

export interface RunRecord {
  finishedAt: string;
  kind: RunKind;
  checked: number;
  failed: number;
  pages: number;
  indexed: number;
  notIndexed: number;
  unanswered: number;
}

export interface CoverageCheck {
  siteUrl: string;
  propertyChanged: boolean;
  listedAt: string;
  pages: number;
  sitemapUrlCount: number;
  outsideProperty: number;
  notes: string[];
  counts: { indexed: number; notIndexed: number; unanswered: number; pending: number };
  run: { kind: RunKind; startedAt: string; total: number; done: number; failed: number; remaining: number } | null;
  reasons: Array<{ reason: string; status: PageStatus; count: number }>;
  history: RunRecord[];
}

export interface CoverageView {
  connection: { connected: boolean; siteUrl: string | null };
  quota: { used: number; limit: number };
  check: CoverageCheck | null;
  results: { items: CoveragePage[]; total: number; page: number; pageSize: number };
}

export interface BatchOutcome {
  checked: number;
  remaining: number;
  total: number;
  done: number;
  finished: boolean;
  stopped: 'daily-limit' | 'google-limit' | 'no-answers' | null;
  retryAfterMs: number | null;
}

export interface CoverageQuery {
  filter: CoverageFilter;
  reason: string;
  search: string;
  page: number;
}

const BASE = '/ai-discovery/index-coverage';

function parameters(query: Partial<CoverageQuery>): string {
  const search = new URLSearchParams();
  if (query.filter && query.filter !== 'all') search.set('filter', query.filter);
  if (query.reason) search.set('reason', query.reason);
  if (query.search) search.set('search', query.search);
  if (query.page && query.page > 1) search.set('page', String(query.page));
  const text = search.toString();
  return text ? `?${text}` : '';
}

export const fetchIndexCoverage = (query: CoverageQuery) => api.get<CoverageView>(`${BASE}${parameters(query)}`);
export const startIndexCheck = () => api.post<{ pages: number }>(`${BASE}/start`);
export const runIndexBatch = () => api.post<BatchOutcome>(`${BASE}/batch`);
export const recheckPages = (scope: Exclude<RunKind, 'all'>, urls?: string[]) =>
  api.post<{ queued: number }>(`${BASE}/recheck`, { scope, ...(urls ? { urls } : {}) });

/** The pages matching the filter as a CSV file, written by the server. */
export const downloadIndexCoverage = (query: Omit<CoverageQuery, 'page'>) =>
  api.download(`${BASE}/export${parameters(query)}`, 'rankvora-ai-index-coverage.csv');
