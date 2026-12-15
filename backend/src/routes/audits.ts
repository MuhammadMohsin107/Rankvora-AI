import { Router } from 'express';
import { getCapabilities, getLatestAuditRun, getLatestSubPillarAnalysis, getScores, listAuditRuns, postRunAudit } from '../controllers/audit.controller.js';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { authenticate } from '../middleware/authenticate.js';
import { perUserKey, rateLimit } from '../middleware/rateLimit.js';
import { validateRequest } from '../middleware/validateRequest.js';
import { auditIdParamSchema, auditListQuerySchema, latestAuditQuerySchema, subPillarParamSchema } from '../schemas/audit.schema.js';
import { storeIdQuerySchema } from '../schemas/common.schema.js';

export const auditsRouter = Router();

auditsRouter.use(authenticate);
// Capability list — no storeId, because it describes the engine rather than a store's data.
// Declared before '/:id/scores' so 'capabilities' is never parsed as an audit id.
auditsRouter.get('/capabilities', getCapabilities);
// An audit reads the shop through Shopify's API, a budget shared with sync and fixes. This limit only stops a
// loop of requests (each one costs a store lookup, even a refused one); how many runs may START is bounded
// separately, by what was actually started, in createAuditJob.
auditsRouter.post(
  '/run',
  rateLimit({ name: 'audits:run:minute', windowMs: 60 * 1000, max: 30, keyFor: perUserKey, message: 'Too many audit requests. Please wait a minute and try again.' }),
  validateRequest({ query: storeIdQuerySchema }),
  asyncHandler(postRunAudit),
);
auditsRouter.get('/', validateRequest({ query: auditListQuerySchema }), asyncHandler(listAuditRuns));
auditsRouter.get('/latest', validateRequest({ query: latestAuditQuerySchema }), asyncHandler(getLatestAuditRun));
auditsRouter.get('/latest/:pillar/:subPillar', validateRequest({ params: subPillarParamSchema, query: storeIdQuerySchema }), asyncHandler(getLatestSubPillarAnalysis));
auditsRouter.get('/:id/scores', validateRequest({ params: auditIdParamSchema, query: storeIdQuerySchema }), asyncHandler(getScores));
