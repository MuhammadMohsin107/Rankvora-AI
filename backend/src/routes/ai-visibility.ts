import { Router, type Request } from 'express';
import {
  deleteCompetitor,
  getAiVisibility,
  getBrandSentiment,
  getCompetitors,
  getFanoutHistory,
  patchCompetitor,
  postBrandSentiment,
  postCompetitor,
  postCompetitorComparison,
  postFanout,
  postRun,
  putEngines,
} from '../controllers/aiVisibility.controller.js';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { rateLimit } from '../middleware/rateLimit.js';
import { validateRequest } from '../middleware/validateRequest.js';
import { daysQuerySchema } from '../schemas/aiDiscovery.schema.js';
import {
  competitorRemoveQuerySchema,
  competitorSchema,
  competitorUpdateSchema,
  fanoutSchema,
  runPairsSchema,
  saveEnginesSchema,
} from '../schemas/aiVisibility.schema.js';
import { storeIdQuerySchema } from '../schemas/common.schema.js';

/**
 * Mounted inside the AI Discovery router (/api/ai-discovery), which has already authenticated the
 * caller. Everything that calls an assistant or another website is rate limited per account, because
 * each call is paid for or lands on somebody else's server.
 */
export const aiVisibilityRouter = Router();

const account = (req: Request) => String(req.user?.id ?? req.ip);
const TEN_MINUTES = 10 * 60_000;

/** Manual runs of tracked questions. Shared with the older "check all now" route. */
export const promptRunLimit = rateLimit({
  name: 'ai-visibility:run',
  windowMs: TEN_MINUTES,
  max: 30,
  keyFor: account,
  message: 'That is a lot of checks in a short time. Wait a few minutes and carry on.',
});
const sentimentLimit = rateLimit({ name: 'ai-visibility:sentiment', windowMs: 60 * 60_000, max: 6, keyFor: account, message: 'Brand sentiment can be run six times an hour. Try again later.' });
const fanoutLimit = rateLimit({ name: 'ai-visibility:fanout', windowMs: TEN_MINUTES, max: 10, keyFor: account, message: 'Ten analyses in ten minutes is the limit. Try again shortly.' });
const compareLimit = rateLimit({ name: 'ai-visibility:compare', windowMs: TEN_MINUTES, max: 10, keyFor: account, message: 'Ten comparisons in ten minutes is the limit. Try again shortly.' });

aiVisibilityRouter.get('/visibility', validateRequest({ query: daysQuerySchema }), asyncHandler(getAiVisibility));
aiVisibilityRouter.put('/visibility/engines', validateRequest({ query: storeIdQuerySchema, body: saveEnginesSchema }), asyncHandler(putEngines));
aiVisibilityRouter.post('/visibility/run', promptRunLimit, validateRequest({ query: storeIdQuerySchema, body: runPairsSchema }), asyncHandler(postRun));

aiVisibilityRouter.get('/sentiment', validateRequest({ query: storeIdQuerySchema }), asyncHandler(getBrandSentiment));
aiVisibilityRouter.post('/sentiment', sentimentLimit, validateRequest({ query: storeIdQuerySchema }), asyncHandler(postBrandSentiment));

aiVisibilityRouter.get('/fanout', validateRequest({ query: storeIdQuerySchema }), asyncHandler(getFanoutHistory));
aiVisibilityRouter.post('/fanout', fanoutLimit, validateRequest({ query: storeIdQuerySchema, body: fanoutSchema }), asyncHandler(postFanout));

aiVisibilityRouter.get('/competitors', validateRequest({ query: daysQuerySchema }), asyncHandler(getCompetitors));
aiVisibilityRouter.post('/competitors', validateRequest({ query: storeIdQuerySchema, body: competitorSchema }), asyncHandler(postCompetitor));
aiVisibilityRouter.patch('/competitors', validateRequest({ query: storeIdQuerySchema, body: competitorUpdateSchema }), asyncHandler(patchCompetitor));
aiVisibilityRouter.delete('/competitors', validateRequest({ query: competitorRemoveQuerySchema }), asyncHandler(deleteCompetitor));
aiVisibilityRouter.post('/competitors/compare', compareLimit, validateRequest({ query: storeIdQuerySchema, body: competitorSchema }), asyncHandler(postCompetitorComparison));
