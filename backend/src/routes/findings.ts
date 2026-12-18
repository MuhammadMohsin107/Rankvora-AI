import { Router } from 'express';
import { getAiFixProposals, getAiFixStatus, getAiStatus, getFindingById, getFindings, patchBulkFindingStatus, patchFindingStatus, postAiFixPlan, postAiRecommendation } from '../controllers/finding.controller.js';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { authenticate } from '../middleware/authenticate.js';
import { perUserKey, rateLimit } from '../middleware/rateLimit.js';
import { validateRequest } from '../middleware/validateRequest.js';
import { aiRecommendationSchema, bulkFindingStatusSchema, findingIdParamSchema, findingListQuerySchema, planAiFixesSchema, updateFindingStatusSchema } from '../schemas/finding.schema.js';
import { storeIdQuerySchema } from '../schemas/common.schema.js';

export const findingsRouter = Router();

findingsRouter.use(authenticate);
findingsRouter.get('/', validateRequest({ query: findingListQuerySchema }), asyncHandler(getFindings));
// Declared before '/:id' so 'ai-status' is never parsed as a finding id.
findingsRouter.get('/ai-status', getAiStatus);
findingsRouter.get('/ai-fix-status', getAiFixStatus);
findingsRouter.get('/:id', validateRequest({ params: findingIdParamSchema, query: storeIdQuerySchema }), asyncHandler(getFindingById));
findingsRouter.patch('/:id/status', validateRequest({ params: findingIdParamSchema, query: storeIdQuerySchema, body: updateFindingStatusSchema }), asyncHandler(patchFindingStatus));
// The two routes below each ask a language model, so each has an hourly budget per merchant, like the other AI routes
// (content-studio:ai and product-images:generate are 40 an hour; the bulk /api/ai-fixes/plan is 20 and plans many
// findings per request). 40 because the Fix dialog drafts one finding per request, so one press on a selection of
// findings is several of these. Checked after sign-in (the key is the account, not the address) and before validation,
// so a flood of malformed requests spends the same budget as a flood of good ones. Separate buckets: a merchant who
// has used one up can still use the other.
findingsRouter.post(
  '/:id/ai-recommendation',
  rateLimit({ name: 'findings:ai-recommendation', windowMs: 60 * 60 * 1000, max: 40, keyFor: perUserKey, message: 'Too many AI recommendation requests this hour. Please wait and try again later.' }),
  validateRequest({ params: findingIdParamSchema, query: storeIdQuerySchema, body: aiRecommendationSchema }),
  asyncHandler(postAiRecommendation),
);
findingsRouter.post('/bulk-status', validateRequest({ query: storeIdQuerySchema, body: bulkFindingStatusSchema }), asyncHandler(patchBulkFindingStatus));
findingsRouter.post(
  '/:id/ai-fix-plan',
  rateLimit({ name: 'findings:ai-fix-plan', windowMs: 60 * 60 * 1000, max: 40, keyFor: perUserKey, message: 'Too many fix-planning requests this hour. Please wait and try again later.' }),
  validateRequest({ params: findingIdParamSchema, query: storeIdQuerySchema, body: planAiFixesSchema }),
  asyncHandler(postAiFixPlan),
);
findingsRouter.get('/:id/ai-fix-proposals', validateRequest({ params: findingIdParamSchema, query: storeIdQuerySchema }), asyncHandler(getAiFixProposals));
