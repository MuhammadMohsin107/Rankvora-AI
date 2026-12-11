import { Router } from 'express';
import {
  getAgentFilesStatus,
  getAgentFilesTemplates,
  getIndexNow,
  getIndexNowSitemap,
  getSchemaState,
  postIndexNowSubmit,
  postIndexNowVerify,
  postSchemaCheck,
  postSchemaPublish,
  putIndexNowSettings,
} from '../controllers/publishing.controller.js';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { authenticate } from '../middleware/authenticate.js';
import { rateLimit } from '../middleware/rateLimit.js';
import { validateRequest } from '../middleware/validateRequest.js';
import { storeIdQuerySchema } from '../schemas/common.schema.js';
import {
  indexNowSettingsSchema,
  indexNowSubmitSchema,
  schemaCheckSchema,
  schemaPublishSchema,
} from '../schemas/publishing.schema.js';

/** Putting Rankvora AI output on the storefront: IndexNow, llms.txt / agents.md and schema. */
export const publishingRouter = Router();

publishingRouter.use(authenticate);

/** For routes that request the storefront, Shopify or IndexNow. Counted per account. */
const outbound = rateLimit({
  name: 'publishing:outbound',
  windowMs: 60_000,
  max: 20,
  keyFor: (req) => String(req.user?.id ?? req.ip ?? 'unknown'),
});

const query = validateRequest({ query: storeIdQuerySchema });

// ── IndexNow ──
publishingRouter.get('/indexnow', query, asyncHandler(getIndexNow));
publishingRouter.post('/indexnow/verify', outbound, query, asyncHandler(postIndexNowVerify));
publishingRouter.get('/indexnow/sitemap', outbound, query, asyncHandler(getIndexNowSitemap));
publishingRouter.post(
  '/indexnow/submit',
  outbound,
  validateRequest({ query: storeIdQuerySchema, body: indexNowSubmitSchema }),
  asyncHandler(postIndexNowSubmit),
);
publishingRouter.put(
  '/indexnow/settings',
  validateRequest({ query: storeIdQuerySchema, body: indexNowSettingsSchema }),
  asyncHandler(putIndexNowSettings),
);

// ── llms.txt / agents.md ──
publishingRouter.get('/agent-files/status', outbound, query, asyncHandler(getAgentFilesStatus));
publishingRouter.get('/agent-files', outbound, query, asyncHandler(getAgentFilesTemplates));

// ── Schema ──
publishingRouter.get('/schema', query, asyncHandler(getSchemaState));
publishingRouter.post(
  '/schema/publish',
  outbound,
  validateRequest({ query: storeIdQuerySchema, body: schemaPublishSchema.optional() }),
  asyncHandler(postSchemaPublish),
);
publishingRouter.post(
  '/schema/check',
  outbound,
  validateRequest({ query: storeIdQuerySchema, body: schemaCheckSchema }),
  asyncHandler(postSchemaCheck),
);
