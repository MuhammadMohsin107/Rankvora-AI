import { sql, type SQL } from 'drizzle-orm';
import { aiFixProposals, audits, findings, notifications, shopifyConnections } from '../db/schema.js';

/**
 * The rule that keeps one shop's history from reaching another shop's staff.
 *
 * A store row keeps its audit history across Disconnect, and a different shop can then be connected to
 * it (services/shopify-oauth.service.ts). Each engine audit records the shop it read
 * (metadata.shopDomain). Everything a store has stored from an audit — findings, the fixes proposed or
 * applied on them, the notices about them — belongs to the shop that audit read, so once another shop
 * is connected those rows are not shown. assertAuditOfConnectedShop (audit.service.ts) is the same rule
 * for the audit pages; these conditions are for the reads that are not one audit.
 *
 * Nothing is hidden when the store has no live connection (its own history is still its own), or for an
 * audit that recorded no shop (a development fixture, or one that predates the field).
 *
 * Plain SQL fragments rather than a query each, so a read applies the rule in the statement it already
 * runs and adds no round trip. The inner selects name their own table, so they are safe to embed in a
 * query that has that table joined.
 */

const connectedShop = (storeId: number) => sql`(SELECT lower(${shopifyConnections.shopDomain}) FROM ${shopifyConnections} WHERE ${shopifyConnections.storeId} = ${storeId} AND ${shopifyConnections.uninstalledAt} IS NULL LIMIT 1)`;

const auditedShop = sql`lower(coalesce(json_extract(${audits.metadata}, '$.shopDomain'), ''))`;

/** True for an audit (in an `audits` scope) of the shop connected to `storeId` now — or of no recorded shop. */
function auditIsOfConnectedShop(storeId: number): SQL {
  return sql`(${auditedShop} = '' OR ${connectedShop(storeId)} IS NULL OR ${auditedShop} = ${connectedShop(storeId)})`;
}

/**
 * The ids of the store's audits that may be shown while its present shop is connected. A query that
 * also asks for the NEWEST audit gets nothing when that audit read another shop: this shop has no audit
 * yet, as assertAuditOfConnectedShop tells the audit pages.
 */
export function visibleAuditIds(storeId: number): SQL {
  return sql`(SELECT ${audits.id} FROM ${audits} WHERE ${audits.storeId} = ${storeId} AND ${auditIsOfConnectedShop(storeId)})`;
}

/** For a query on `ai_fix_proposals`: only fixes on findings of an audit of the shop connected now. */
export function proposalsOfConnectedShop(storeId: number): SQL {
  return sql`${aiFixProposals.findingId} IN (SELECT ${findings.id} FROM ${findings} WHERE ${findings.auditId} IN ${visibleAuditIds(storeId)})`;
}

/** For a query with `audits` joined in: only a finding of an audit of the shop connected now. */
export const auditOfConnectedShop = auditIsOfConnectedShop;

/**
 * For a query on `notifications`. A notice records no shop, so the line is drawn by time: once the
 * store holds audits of a shop other than the connected one, only notices from the connection's own
 * install onward are shown. A store that has only ever held one shop is unaffected.
 */
export function notificationsOfConnectedShop(storeId: number): SQL {
  return sql`(${connectedShop(storeId)} IS NULL
    OR NOT EXISTS (SELECT 1 FROM ${audits} WHERE ${audits.storeId} = ${storeId} AND ${auditedShop} <> '' AND ${auditedShop} <> ${connectedShop(storeId)})
    OR ${notifications.createdAt} >= (SELECT ${shopifyConnections.installedAt} FROM ${shopifyConnections} WHERE ${shopifyConnections.storeId} = ${storeId} AND ${shopifyConnections.uninstalledAt} IS NULL LIMIT 1))`;
}
