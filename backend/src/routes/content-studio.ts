import { Router, type Request } from 'express';
import {
  getBlogs,
  getDrafts,
  getOneDraft,
  getResource,
  getResources,
  getStudioCapabilities,
  postAiDraft,
  postCheck,
  postDraft,
  postPreview,
  postPublish,
  postRelease,
  postReview,
  putDraft,
  removeDraft,
} from '../controllers/content-studio.controller.js';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { authenticate } from '../middleware/authenticate.js';
import { rateLimit } from '../middleware/rateLimit.js';
import { validateRequest } from '../middleware/validateRequest.js';
import { storeIdQuerySchema } from '../schemas/common.schema.js';
import {
  aiDraftSchema,
  createDraftSchema,
  draftParamsSchema,
  previewSchema,
  publishSchema,
  resourceParamsSchema,
  resourceSearchSchema,
  updateDraftSchema,
} from '../schemas/content-studio.schema.js';

/** Drafting blog posts, pages and descriptions, and publishing them to the store. */
export const contentStudioRouter = Router();

contentStudioRouter.use(authenticate);

/** Per signed-in user, so one merchant's limit is never spent by another's traffic. */
const perUser = (req: Request) => `user:${req.user?.id ?? req.ip ?? 'unknown'}`;

const store = validateRequest({ query: storeIdQuerySchema });
const oneDraft = validateRequest({ params: draftParamsSchema, query: storeIdQuerySchema });

contentStudioRouter.get('/capabilities', store, asyncHandler(getStudioCapabilities));

contentStudioRouter.get('/drafts', store, asyncHandler(getDrafts));
contentStudioRouter.post('/drafts', validateRequest({ query: storeIdQuerySchema, body: createDraftSchema }), asyncHandler(postDraft));
contentStudioRouter.get('/drafts/:id', oneDraft, asyncHandler(getOneDraft));
contentStudioRouter.put(
  '/drafts/:id',
  validateRequest({ params: draftParamsSchema, query: storeIdQuerySchema, body: updateDraftSchema }),
  asyncHandler(putDraft),
);
contentStudioRouter.delete('/drafts/:id', oneDraft, asyncHandler(removeDraft));

contentStudioRouter.post('/drafts/:id/review', oneDraft, asyncHandler(postReview));

// Writes to the live store. Generous for a person working through drafts, far below a loop.
contentStudioRouter.post(
  '/drafts/:id/publish',
  rateLimit({ name: 'content-studio:publish', windowMs: 15 * 60 * 1000, max: 30, keyFor: perUser, message: 'Too many publish requests. Please wait a few minutes and try again.' }),
  validateRequest({ params: draftParamsSchema, query: storeIdQuerySchema, body: publishSchema }),
  asyncHandler(postPublish),
);
contentStudioRouter.post('/drafts/:id/check', oneDraft, asyncHandler(postCheck));
contentStudioRouter.post('/drafts/:id/release', oneDraft, asyncHandler(postRelease));

// Each draft is paid for on the AI account.
contentStudioRouter.post(
  '/ai-draft',
  rateLimit({ name: 'content-studio:ai', windowMs: 60 * 60 * 1000, max: 40, keyFor: perUser, message: 'Too many AI drafts this hour. Please wait and try again later.' }),
  validateRequest({ query: storeIdQuerySchema, body: aiDraftSchema }),
  asyncHandler(postAiDraft),
);

contentStudioRouter.post('/preview', validateRequest({ query: storeIdQuerySchema, body: previewSchema }), asyncHandler(postPreview));

contentStudioRouter.get('/blogs', store, asyncHandler(getBlogs));
contentStudioRouter.get('/resources', validateRequest({ query: resourceSearchSchema }), asyncHandler(getResources));
contentStudioRouter.get(
  '/resources/:type/:resourceId',
  validateRequest({ params: resourceParamsSchema, query: storeIdQuerySchema }),
  asyncHandler(getResource),
);
