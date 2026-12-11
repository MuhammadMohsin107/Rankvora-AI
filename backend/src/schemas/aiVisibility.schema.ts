import { z } from 'zod';
import { ENGINE_IDS } from '../lib/ai/engines/types.js';
import { RUN_BATCH_MAX } from '../services/ai-visibility.service.js';
import { storeIdQueryShape } from './common.schema.js';

/** Request shapes for the AI visibility page: engines, runs, brand sentiment, fan-out and competitors. */

const engine = z.enum(ENGINE_IDS);

export const saveEnginesSchema = z.object({ engines: z.array(engine).min(1, 'Choose at least one assistant.').max(ENGINE_IDS.length) }).strict();

export const runPairsSchema = z
  .object({
    pairs: z
      .array(z.object({ queryId: z.number().int().positive(), engine }).strict())
      .min(1)
      .max(RUN_BATCH_MAX),
  })
  .strict();

export const fanoutSchema = z
  .object({ question: z.string().trim().min(3, 'Enter a shopper’s question.').max(500), engine })
  .strict();

const domain = z.string().trim().min(1, 'Enter the competitor’s website.').max(253);

export const competitorSchema = z.object({ domain }).strict();

export const competitorUpdateSchema = z.object({ current: domain, domain }).strict();

export const competitorRemoveQuerySchema = z.object({ ...storeIdQueryShape, domain }).strict();
