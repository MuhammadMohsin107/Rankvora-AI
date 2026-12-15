import { z } from 'zod';
import { storeIdQueryShape, strictNumber } from './common.schema.js';

/** Request shapes for the Google index coverage routes (routes/ai-discovery.ts). */

const filterShape = {
  filter: z.enum(['all', 'indexed', 'not-indexed', 'unanswered', 'pending']).optional(),
  /** One of the reasons the screen listed, matched exactly. */
  reason: z.string().trim().max(300).optional(),
  search: z.string().trim().max(300).optional(),
};

export const indexCoverageQuerySchema = z
  .object({
    ...storeIdQueryShape,
    ...filterShape,
    page: strictNumber(z.number().int().min(1).max(100_000)).optional(),
    pageSize: strictNumber(z.number().int().min(1).max(100)).optional(),
  })
  .strict();

export const indexExportQuerySchema = z.object({ ...storeIdQueryShape, ...filterShape }).strict();

export const indexRecheckSchema = z
  .object({
    scope: z.enum(['not-indexed', 'unanswered', 'selected']),
    /** Used when the scope is "selected": addresses already listed by the check. */
    urls: z.array(z.string().max(2048)).max(100).optional(),
  })
  .strict()
  .refine((value) => value.scope !== 'selected' || (value.urls?.length ?? 0) > 0, 'Choose at least one page to check again.');
