/** Keyword research (backend: routes/research.ts). */
import { api } from '../lib/api';

export type ReportDays = '28' | '90' | '180' | '365';
export const REPORT_DAYS: readonly ReportDays[] = ['28', '90', '180', '365'];

export type ConsoleState = 'ready' | 'not_configured' | 'not_connected' | 'no_property' | 'access_denied';

export interface ConsoleInfo {
  state: ConsoleState;
  siteUrl: string | null;
  startDate: string | null;
  endDate: string | null;
  message: string | null;
}

export type Opportunity = 'low-ctr' | 'striking' | 'buried';

export interface QueryRow {
  query: string;
  clicks: number;
  impressions: number;
  ctr: number;
  position: number;
  previousPosition: number | null;
  opportunity: Opportunity | null;
  usualCtr: number | null;
}

export interface QueryReport {
  console: ConsoleInfo;
  rows: QueryRow[];
  truncated: boolean;
  thresholds: { minImpressions: number; lowCtrMinImpressions: number };
}

export type KeywordSource = 'manual' | 'setup' | 'search-console' | 'idea';

export interface Metrics { clicks: number; impressions: number; ctr: number; position: number }
export interface KeywordPosition extends Metrics { date: string }

export interface TrackedKeyword {
  keyword: string;
  addedAt: string | null;
  source: KeywordSource;
  current: Metrics | null;
  previousPosition: number | null;
  history: KeywordPosition[];
}

export interface TrackedReport {
  console: ConsoleInfo;
  keywords: TrackedKeyword[];
  suggestions: string[];
  limit: number;
  aiConfigured: boolean;
}

export interface KeywordIdea {
  keyword: string;
  intent: 'informational' | 'commercial' | 'transactional' | 'navigational';
  reason: string;
  seen: { impressions: number; position: number } | null;
}

const base = '/research/keywords';

export const fetchQueries = (days: ReportDays) => api.get<QueryReport>(`${base}/queries?days=${days}`);
export const fetchTracked = (days: ReportDays) => api.get<TrackedReport>(`${base}/tracked?days=${days}`);
export const trackKeywords = (keywords: string[], source: KeywordSource) => api.post<unknown>(`${base}/tracked`, { keywords, source });
export const untrackKeyword = (keyword: string) => api.delete<unknown>(`${base}/tracked?keyword=${encodeURIComponent(keyword)}`);
export const fetchIdeas = (topic: string) => api.post<{ ideas: KeywordIdea[]; model: string }>(`${base}/ideas`, topic ? { topic } : {});

/** The same folding the server does, so "is this tracked?" gives one answer on both sides. */
export const normalizeKeyword = (value: string) => value.normalize('NFKC').replace(/\s+/g, ' ').trim().toLowerCase();
