/**
 * ─── What Rankvora AI has done to the store ───
 *
 * Read from `ai_fix_proposals`, which keeps one row per issue, resource and field: the row of a fix
 * that is saved, refused or undone says what the field held before and what was written to it. Drafts
 * that were only ever proposed or turned down are not part of the record.
 */
import { and, count, desc, eq, inArray, like, or, sql } from 'drizzle-orm';
import { db } from '../db/client.js';
import { aiFixProposals, auditScores, findings } from '../db/schema.js';
import { FIELD_RULES, type FixableField } from '../lib/ai/fix-policy.js';
import type { FixHistoryQuery } from '../schemas/finding.schema.js';
import { PREVIOUS_VALUE_READ } from './fix-apply.service.js';
import { REVERTED_PREFIX } from './fix-revert.service.js';
import { getFixContext } from './fixability.service.js';
import { automationConsentFor, writeIsPermitted } from './onboarding.service.js';
import { proposalsOfConnectedShop } from './shop-scope.js';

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
  /** The resource's name and storefront path, when the analysis recorded them. */
  resourceName: string | null;
  resourcePath: string | null;
  field: string;
  fieldLabel: string;
  /** What the field held before, and what was written (or refused). */
  before: string;
  after: string;
  /** For an applied fix: whether `before` was read from the store just before saving, or is what the analysis recorded. */
  beforeSource: 'store' | 'analysis' | null;
  /** Why it failed, or how it was undone. */
  detail: string | null;
  at: string;
  canRevert: boolean;
  /** Why an applied fix cannot be undone here, or null. */
  revertBlockedReason: string | null;
}

interface EvidenceRow {
  id?: unknown;
  cells?: { name?: unknown; title?: unknown; url?: unknown };
}

const text = (value: unknown): string | null => (typeof value === 'string' && value.trim() ? value.trim() : null);

/** The path of a storefront address; a value that is already a path is kept. */
function pathOf(url: string | null): string | null {
  if (!url || url.startsWith('/')) return url;
  try {
    return new URL(url).pathname;
  } catch {
    return null;
  }
}

type Proposal = typeof aiFixProposals.$inferSelect;
type Finding = Pick<typeof findings.$inferSelect, 'id' | 'auditId' | 'pillar' | 'subPillar' | 'title' | 'evidenceRows'>;

/**
 * The evidence rows that name each resource on this page of history: the finding's own, or, as most
 * checks keep them, the sample stored with the sub-pillar's score for that audit.
 */
async function evidenceByFinding(list: Finding[]): Promise<Map<number, EvidenceRow[]>> {
  const result = new Map<number, EvidenceRow[]>();
  const lacking: Finding[] = [];
  for (const finding of list) {
    const own = Array.isArray(finding.evidenceRows) ? (finding.evidenceRows as EvidenceRow[]) : [];
    if (own.length > 0) result.set(finding.id, own);
    else lacking.push(finding);
  }
  if (lacking.length === 0) return result;

  const auditIds = [...new Set(lacking.map((finding) => finding.auditId))];
  const subPillars = [...new Set(lacking.map((finding) => finding.subPillar))];
  const scores = await db
    .select({ auditId: auditScores.auditId, subPillar: auditScores.subPillar, rows: sql<string | null>`json_extract(${auditScores.details}, '$.evidenceRows')` })
    .from(auditScores)
    .where(and(inArray(auditScores.auditId, auditIds), inArray(auditScores.subPillar, subPillars)));
  const samples = new Map<string, EvidenceRow[]>();
  for (const score of scores) {
    const rows: unknown = score.rows ? JSON.parse(score.rows) : null;
    if (Array.isArray(rows)) samples.set(`${score.auditId}|${score.subPillar}`, rows as EvidenceRow[]);
  }
  for (const finding of lacking) result.set(finding.id, samples.get(`${finding.auditId}|${finding.subPillar}`) ?? []);
  return result;
}

const FILTERS: Record<FixHistoryStatus, () => ReturnType<typeof and>> = {
  applied: () => and(eq(aiFixProposals.status, 'applied')),
  failed: () => and(eq(aiFixProposals.status, 'failed')),
  reverted: () => and(eq(aiFixProposals.status, 'rejected'), like(aiFixProposals.statusDetail, `${REVERTED_PREFIX}%`)),
};

function statusOf(row: Proposal): FixHistoryStatus {
  return row.status === 'rejected' ? 'reverted' : (row.status as 'applied' | 'failed');
}

export async function listFixHistory(storeId: number, query: Pick<FixHistoryQuery, 'page' | 'limit' | 'status'>) {
  const which = query.status ? FILTERS[query.status]() : or(FILTERS.applied(), FILTERS.failed(), FILTERS.reverted());
  // Fixes made under a shop that is no longer the connected one are not this shop's history.
  const where = and(eq(aiFixProposals.storeId, storeId), proposalsOfConnectedShop(storeId), which);
  // A row that never reached a decision is dated by when it was drafted.
  const at = sql`coalesce(${aiFixProposals.decidedAt}, ${aiFixProposals.createdAt})`;

  const [rows, [{ total }]] = await Promise.all([
    db
      .select({
        proposal: aiFixProposals,
        finding: {
          id: findings.id,
          auditId: findings.auditId,
          pillar: findings.pillar,
          subPillar: findings.subPillar,
          title: findings.title,
          evidenceRows: findings.evidenceRows,
        },
      })
      .from(aiFixProposals)
      .innerJoin(findings, eq(findings.id, aiFixProposals.findingId))
      .where(where)
      .orderBy(desc(at), desc(aiFixProposals.id))
      .limit(query.limit)
      .offset((query.page - 1) * query.limit),
    db.select({ total: count() }).from(aiFixProposals).where(where),
  ]);

  // Undo is offered only where it could go through; otherwise the row says why.
  const permission = writeIsPermitted(await automationConsentFor(storeId));
  const { grantedScopes } = await getFixContext(storeId);
  const evidence = await evidenceByFinding([...new Map(rows.map((row) => [row.finding.id, row.finding])).values()]);

  const items: FixHistoryItem[] = rows.map(({ proposal, finding }) => {
    const status = statusOf(proposal);
    const rule = FIELD_RULES[proposal.field as FixableField];
    const ref = `${proposal.resourceType}:${proposal.resourceId}`;
    const cells = evidence.get(finding.id)?.find((row) => row.id === ref)?.cells;

    let blocked: string | null = null;
    if (status === 'applied') {
      if (!permission.allowed) blocked = permission.reason;
      else if (!rule || !grantedScopes.includes(rule.writeScope)) blocked = 'Reconnect your Shopify store to grant Rankvora AI permission to save changes.';
    }

    return {
      id: proposal.id,
      status,
      findingId: finding.id,
      findingTitle: finding.title,
      pillar: finding.pillar,
      subPillar: finding.subPillar,
      resourceType: proposal.resourceType,
      resourceId: proposal.resourceId,
      resourceName: text(cells?.name) ?? text(cells?.title),
      resourcePath: pathOf(text(cells?.url)),
      field: proposal.field,
      fieldLabel: rule?.label ?? proposal.field,
      before: proposal.currentValue,
      after: proposal.proposedValue,
      beforeSource: status !== 'applied' ? null : proposal.statusDetail === PREVIOUS_VALUE_READ ? 'store' : 'analysis',
      detail: status === 'applied' ? null : proposal.statusDetail,
      at: (proposal.decidedAt ?? proposal.createdAt).toISOString(),
      canRevert: status === 'applied' && blocked === null,
      revertBlockedReason: blocked,
    };
  });

  return {
    items,
    pagination: { page: query.page, limit: query.limit, total, totalPages: Math.ceil(total / query.limit) },
  };
}
