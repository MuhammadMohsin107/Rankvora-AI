/**
 * ─── What the Fix Center reads and changes ───────────────────────────
 *
 * The latest analysis' findings, the record of fixes saved to the store, and the undo of one.
 */
import { api, ApiError } from '../lib/api';
import type { FindingRow } from './api.types';
import { fetchFindingRows } from './findings.repository';
import { NO_AUDIT_CODES } from './pillars/pillarDashboard.repository';

export interface FixCenterData {
  rows: FindingRow[];
  /** When the analysis these findings came from ran. */
  analysedAt: string | null;
  /** Set, with the server's own sentence, when there is no analysis of this store to show. */
  noAudit: string | null;
}

export async function fetchFixCenter(): Promise<FixCenterData> {
  try {
    // Asked for one pillar's scores, which keeps the answer small; what is needed is the audit
    // itself, and the server's refusal when there is none or it was of another shop.
    const [latest, rows] = await Promise.all([
      api.get<{ audit: { runAt: string } }>('/audits/latest?pillar=speed'),
      fetchFindingRows(),
    ]);
    return { rows, analysedAt: latest.audit.runAt, noAudit: null };
  } catch (error) {
    if (error instanceof ApiError && NO_AUDIT_CODES.includes(error.code ?? '')) {
      return { rows: [], analysedAt: null, noAudit: error.code === 'AUDIT_STALE_STORE' ? error.message : 'Run an analysis to see the issues in your store.' };
    }
    throw error;
  }
}

// ─── Fix history ─────────────────────────────────────────────────────

export type FixHistoryStatus = 'applied' | 'failed' | 'reverted';

export interface FixHistoryItem {
  id: number;
  status: FixHistoryStatus;
  findingId: number;
  findingTitle: string;
  pillar: string;
  subPillar: string;
  resourceType: string;
  resourceId: string;
  resourceName: string | null;
  resourcePath: string | null;
  field: string;
  fieldLabel: string;
  before: string;
  after: string;
  /** For an applied fix: whether `before` was read from the store just before saving. */
  beforeSource: 'store' | 'analysis' | null;
  detail: string | null;
  at: string;
  canRevert: boolean;
  revertBlockedReason: string | null;
}

export interface FixHistoryPage {
  items: FixHistoryItem[];
  pagination: { page: number; limit: number; total: number; totalPages: number };
}

export const HISTORY_PAGE_SIZE = 10;

export function fetchFixHistory(query: { status: FixHistoryStatus | 'all'; page: number }): Promise<FixHistoryPage> {
  const status = query.status === 'all' ? '' : `&status=${query.status}`;
  return api.get<FixHistoryPage>(`/ai-fixes/history?page=${query.page}&limit=${HISTORY_PAGE_SIZE}${status}`);
}

export interface RevertFixResult {
  proposalId: number;
  resourceRef: string;
  /** False when the store already held the previous value, so nothing was written. */
  written: boolean;
  reaudit: 'queued' | 'already-running' | 'not-needed' | 'failed';
  reauditJobId: number | null;
}

export function revertFix(proposalId: number): Promise<RevertFixResult> {
  return api.post<RevertFixResult>(`/ai-fixes/${proposalId}/revert`);
}
