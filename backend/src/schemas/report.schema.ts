import { z } from 'zod';
import { storeIdQueryShape, strictNumber } from './common.schema.js';

export const reportTrendQuerySchema = z.object({
  limit: strictNumber(z.number().int().min(1).max(100)).default(12),
  ...storeIdQueryShape,
}).strict();

export type ReportTrendQuery = z.infer<typeof reportTrendQuerySchema>;

const auditIdParam = strictNumber(z.number().int().positive());

/** Pillar keys to leave out, comma separated — the ones the app hides from this customer. */
const excludeParam = z.string().trim().max(120).optional();

/**
 * `auditId` selects one historical report to export. It is a filter, not an authorisation:
 * the service resolves it inside the caller's own store, so an id belonging to another
 * merchant simply does not match and returns 404. `previousId` names the analysis the file is
 * compared with; without it, the measured analysis before `auditId`.
 */
export const reportExportQuerySchema = z.object({
  auditId: auditIdParam.optional(),
  previousId: auditIdParam.optional(),
  exclude: excludeParam,
  ...storeIdQueryShape,
}).strict();

export type ReportExportQuery = z.infer<typeof reportExportQuerySchema>;

/** The analyses a merchant can open or compare, newest first. */
export const reportAuditListQuerySchema = z.object({
  limit: strictNumber(z.number().int().min(1).max(100)).default(50),
  exclude: excludeParam,
  ...storeIdQueryShape,
}).strict();

export type ReportAuditListQuery = z.infer<typeof reportAuditListQuerySchema>;

export const reportAuditParamsSchema = z.object({ id: auditIdParam });

export const reportAuditQuerySchema = z.object({
  exclude: excludeParam,
  ...storeIdQueryShape,
}).strict();

/** Without ids: the latest analysis against the measured one before it. */
export const reportComparisonQuerySchema = z.object({
  currentId: auditIdParam.optional(),
  previousId: auditIdParam.optional(),
  exclude: excludeParam,
  ...storeIdQueryShape,
}).strict();

export type ReportComparisonQuery = z.infer<typeof reportComparisonQuerySchema>;
