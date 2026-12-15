import { z } from 'zod';
import { storeIdQueryShape, strictNumber } from './common.schema.js';
import { MAX_KEYWORD_LENGTH, MAX_TRACKED, REPORT_DAYS } from '../services/keyword-research.service.js';

export const reportQuerySchema = z.object({
  days: strictNumber(z.number().refine((value) => (REPORT_DAYS as readonly number[]).includes(value), 'Choose one of the offered periods.')).default(28),
  ...storeIdQueryShape,
}).strict();

const keyword = z.string().trim().min(1).max(MAX_KEYWORD_LENGTH);

export const addKeywordsSchema = z.object({
  keywords: z.array(keyword).min(1).max(MAX_TRACKED),
  source: z.enum(['manual', 'setup', 'search-console', 'idea']).default('manual'),
}).strict();

export const removeKeywordSchema = z.object({ keyword, ...storeIdQueryShape }).strict();

export const keywordIdeasSchema = z.object({ topic: z.string().trim().max(100).optional() }).strict();
