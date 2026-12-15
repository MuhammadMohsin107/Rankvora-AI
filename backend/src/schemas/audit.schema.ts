import { z } from 'zod';
import { storeIdQueryShape, strictNumber } from './common.schema.js';

const pagination = {
  page: strictNumber(z.number().int().min(1)).default(1),
  limit: strictNumber(z.number().int().min(1).max(100)).default(25),
};

export const auditListQuerySchema = z.object({ ...pagination, ...storeIdQueryShape }).strict();
export const latestAuditQuerySchema = z.object({
  pillar: z.enum(['seo', 'content', 'speed', 'cro', 'ai-discovery']).optional(),
  ...storeIdQueryShape,
}).strict();
export const auditIdParamSchema = z.object({
  id: strictNumber(z.number().int().positive()),
}).strict();

export const subPillarParamSchema = z.object({
  pillar: z.enum(['seo', 'content', 'speed', 'cro', 'ai-discovery']),
  subPillar: z.string().trim().min(1).max(120),
}).strict();

export type AuditListQuery = z.infer<typeof auditListQuerySchema>;
export type LatestAuditQuery = z.infer<typeof latestAuditQuerySchema>;
