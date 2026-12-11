/**
 * ─── What the merchant decided about an issue, kept across analyses ───
 *
 * Findings belong to one audit and every analysis writes a fresh set, so "ignored" or "reviewed"
 * lasted only until the next run: the same issue came back as new, every week. When an audit is
 * saved, the decision made on the previous copy of an issue is written onto the new one.
 *
 * ONLY 'ignored' AND 'reviewed'. Both are the merchant saying how they regard an issue, which does
 * not change because it was measured again. 'resolved' is a claim that the issue is gone, and an
 * audit that finds it again has just shown otherwise, so it comes back as open.
 *
 * THE SAME ISSUE is the same sub-pillar and the same title. Titles name the kind of problem and never
 * carry a count, so they hold still while the affected resources change.
 */
import { and, desc, eq, inArray, isNotNull, sql } from 'drizzle-orm';
import { db } from '../db/client.js';
import { auditScores, audits, findings } from '../db/schema.js';

/**
 * How many earlier audits are looked through. Normally only the newest matters; the older ones are
 * for a sub-pillar the newest could not measure (a Shopify timeout, a missing permission), which
 * must not wipe what was decided about it.
 */
const LOOKBACK_AUDITS = 5;

export interface CarriedStatus {
  status: 'ignored' | 'reviewed';
  statusChangedAt: Date | null;
}

export function findingKey(finding: { pillar: string; subPillar: string; title: string }): string {
  return `${finding.pillar}|${finding.subPillar}|${finding.title.trim().toLowerCase()}`;
}

/** The decisions that still stand for this store and shop, keyed by `findingKey`. */
export async function loadCarriedStatuses(storeId: number, shopDomain: string): Promise<Map<string, CarriedStatus>> {
  const carried = new Map<string, CarriedStatus>();

  // Engine audits of the same shop only: a decision about one shop says nothing about another.
  const earlier = await db
    .select({ id: audits.id })
    .from(audits)
    .where(and(
      eq(audits.storeId, storeId),
      eq(audits.source, 'engine'),
      sql`lower(json_extract(${audits.metadata}, '$.shopDomain')) = ${shopDomain.toLowerCase()}`,
    ))
    .orderBy(desc(audits.id))
    .limit(LOOKBACK_AUDITS);
  if (earlier.length === 0) return carried;
  const auditIds = earlier.map(({ id }) => id);

  const rows = await db
    .select({
      auditId: findings.auditId,
      pillar: findings.pillar,
      subPillar: findings.subPillar,
      title: findings.title,
      status: findings.status,
      statusChangedAt: findings.statusChangedAt,
    })
    .from(findings)
    .where(inArray(findings.auditId, auditIds));
  // The usual case for a store that has never ignored or reviewed anything: nothing more to read.
  if (!rows.some((row) => row.status === 'ignored' || row.status === 'reviewed')) return carried;

  // Which sub-pillars each audit actually measured. `json_extract` rather than reading `details`
  // whole, which holds every evidence row of the check.
  const measured = await db
    .select({ auditId: auditScores.auditId, pillar: auditScores.pillar, subPillar: auditScores.subPillar })
    .from(auditScores)
    .where(and(
      inArray(auditScores.auditId, auditIds),
      isNotNull(auditScores.subPillar),
      sql`json_extract(${auditScores.details}, '$.status') = 'ok'`,
    ));

  // Newest first. The first audit that has the issue, or measured its sub-pillar without finding it,
  // is the one that answers for it — an issue that was fixed and has come back is a new one.
  const answered = new Set<string>();
  const closedAreas = new Set<string>();
  for (const auditId of auditIds) {
    for (const row of rows) {
      if (row.auditId !== auditId || closedAreas.has(`${row.pillar}|${row.subPillar}`)) continue;
      const key = findingKey(row);
      if (answered.has(key)) continue;
      answered.add(key);
      if (row.status === 'ignored' || row.status === 'reviewed') {
        carried.set(key, { status: row.status, statusChangedAt: row.statusChangedAt });
      }
    }
    for (const area of measured) {
      if (area.auditId === auditId) closedAreas.add(`${area.pillar}|${area.subPillar}`);
    }
  }
  return carried;
}
