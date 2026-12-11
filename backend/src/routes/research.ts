import { Router, type Request } from 'express';
import {
  deleteTrackedKeyword,
  getKeywordQueries,
  getTrackedKeywords,
  postKeywordIdeas,
  postTrackedKeywords,
} from '../controllers/research.controller.js';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { authenticate } from '../middleware/authenticate.js';
import { rateLimit } from '../middleware/rateLimit.js';
import { validateRequest } from '../middleware/validateRequest.js';
import { storeIdQuerySchema } from '../schemas/common.schema.js';
import { addKeywordsSchema, keywordIdeasSchema, removeKeywordSchema, reportQuerySchema } from '../schemas/research.schema.js';

/** Keyword research and competitor comparison. */
export const researchRouter = Router();

researchRouter.use(authenticate);

// ── Keywords ──
const report = validateRequest({ query: reportQuerySchema });

researchRouter.get('/keywords/queries', report, asyncHandler(getKeywordQueries));
researchRouter.get('/keywords/tracked', report, asyncHandler(getTrackedKeywords));
researchRouter.post(
  '/keywords/tracked',
  validateRequest({ query: storeIdQuerySchema, body: addKeywordsSchema }),
  asyncHandler(postTrackedKeywords),
);
researchRouter.delete('/keywords/tracked', validateRequest({ query: removeKeywordSchema }), asyncHandler(deleteTrackedKeyword));
researchRouter.post(
  '/keywords/ideas',
  rateLimit({
    name: 'research:keyword-ideas',
    windowMs: 60 * 60 * 1000,
    max: 30,
    keyFor: (req: Request) => `user:${req.user?.id ?? req.ip ?? 'unknown'}`,
    message: 'Too many idea requests this hour. Please wait and try again later.',
  }),
  validateRequest({ query: storeIdQuerySchema, body: keywordIdeasSchema }),
  asyncHandler(postKeywordIdeas),
);
