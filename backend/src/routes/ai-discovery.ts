import { Router, type Request } from 'express';
import {
  deleteIndexNowKey,
  getAiReferrals,
  getProductFields,
  getProductReadiness,
  getPromptQueries,
  getPromptTrend,
  getSettings,
  getTestableBots,
  patchPromptQuery,
  postBotTest,
  postIndexNowKey,
  postPromptQuery,
  postPromptSweep,
  removePromptQuery,
} from '../controllers/aiDiscovery.controller.js';
import { getCoverage, getExport, postBatch, postRecheck, postStart } from '../controllers/index-coverage.controller.js';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { authenticate } from '../middleware/authenticate.js';
import { rateLimit } from '../middleware/rateLimit.js';
import { validateRequest } from '../middleware/validateRequest.js';
import { storeIdQuerySchema } from '../schemas/common.schema.js';
import { aiVisibilityRouter, promptRunLimit } from './ai-visibility.js';
import {
  addPromptQuerySchema,
  botTestSchema,
  daysQuerySchema,
  productFieldsQuerySchema,
  promptQueryParamsSchema,
  setIndexNowKeySchema,
  updatePromptQuerySchema,
} from '../schemas/aiDiscovery.schema.js';
import { indexCoverageQuerySchema, indexExportQuerySchema, indexRecheckSchema } from '../schemas/index-coverage.schema.js';

export const aiDiscoveryRouter = Router();

aiDiscoveryRouter.use(authenticate);
// AI visibility (/visibility, /sentiment, /fanout, /competitors): see routes/ai-visibility.ts.
aiDiscoveryRouter.use(aiVisibilityRouter);

// Everything the settings page needs, in one round trip.
aiDiscoveryRouter.get('/settings', validateRequest({ query: storeIdQuerySchema }), asyncHandler(getSettings));

// ── IndexNow key ──
// POST with no body generates one; with a key adopts the merchant's existing one.
aiDiscoveryRouter.post(
  '/indexnow-key',
  validateRequest({ query: storeIdQuerySchema, body: setIndexNowKeySchema.optional() }),
  asyncHandler(postIndexNowKey),
);
aiDiscoveryRouter.delete('/indexnow-key', validateRequest({ query: storeIdQuerySchema }), asyncHandler(deleteIndexNowKey));

// ── Prompt tracking ──
aiDiscoveryRouter.get('/prompt-queries', validateRequest({ query: storeIdQuerySchema }), asyncHandler(getPromptQueries));
aiDiscoveryRouter.post(
  '/prompt-queries',
  validateRequest({ query: storeIdQuerySchema, body: addPromptQuerySchema }),
  asyncHandler(postPromptQuery),
);

// Declared before '/:id' so 'run' is never parsed as a query id.
aiDiscoveryRouter.post('/prompt-queries/run', promptRunLimit, validateRequest({ query: storeIdQuerySchema }), asyncHandler(postPromptSweep));

aiDiscoveryRouter.patch(
  '/prompt-queries/:id',
  validateRequest({ params: promptQueryParamsSchema, query: storeIdQuerySchema, body: updatePromptQuerySchema }),
  asyncHandler(patchPromptQuery),
);
aiDiscoveryRouter.delete(
  '/prompt-queries/:id',
  validateRequest({ params: promptQueryParamsSchema, query: storeIdQuerySchema }),
  asyncHandler(removePromptQuery),
);

// Recorded observations over time. Separate from '/prompt-queries' because it aggregates across
// every query and carries its own window, which the list endpoint has no business growing.
aiDiscoveryRouter.get('/prompt-history', validateRequest({ query: daysQuerySchema }), asyncHandler(getPromptTrend));

// ── AI referral traffic ──
// Real GA4 sessions from AI assistants. The pillar's only outcome measure; everything else is
// readiness. Reads through the analytics.readonly grant the store already has.
aiDiscoveryRouter.get('/referrals', validateRequest({ query: daysQuerySchema }), asyncHandler(getAiReferrals));

// ── Google index coverage ──
// Real URL Inspection results for every page in the store's sitemap, a batch at a time. Reads through
// webmasters.readonly — no re-consent. Each inspection spends the merchant's Search Console quota,
// so the service counts what it uses and stops at Google's limits; these limiters stop a loop.
const perUser = (req: Request) => `user:${req.user?.id ?? req.ip ?? 'unknown'}`;
const storeQuery = validateRequest({ query: storeIdQuerySchema });

aiDiscoveryRouter.get('/index-coverage', validateRequest({ query: indexCoverageQuerySchema }), asyncHandler(getCoverage));
aiDiscoveryRouter.get('/index-coverage/export', validateRequest({ query: indexExportQuerySchema }), asyncHandler(getExport));
aiDiscoveryRouter.post(
  '/index-coverage/start',
  rateLimit({ name: 'index-coverage:start', windowMs: 60 * 60 * 1000, max: 20, keyFor: perUser, message: 'The sitemap has been read many times this hour. Please wait and try again later.' }),
  storeQuery,
  asyncHandler(postStart),
);
// A whole day's allowance is 100 batches, so this is only ever reached by something going wrong.
aiDiscoveryRouter.post(
  '/index-coverage/batch',
  rateLimit({ name: 'index-coverage:batch', windowMs: 15 * 60 * 1000, max: 300, keyFor: perUser, message: 'Too many checks at once. Please wait a few minutes and continue.' }),
  storeQuery,
  asyncHandler(postBatch),
);
aiDiscoveryRouter.post(
  '/index-coverage/recheck',
  validateRequest({ query: storeIdQuerySchema, body: indexRecheckSchema }),
  asyncHandler(postRecheck),
);

// ── Per-product AI readiness ──
// The three product-level sub-pillar checks, inverted into one row per product so the merchant has
// a work queue instead of a percentage. Reads the store live through the audit's own provider.
aiDiscoveryRouter.get(
  '/product-readiness',
  validateRequest({ query: storeIdQuerySchema }),
  asyncHandler(getProductReadiness),
);
aiDiscoveryRouter.get(
  '/product-fields',
  rateLimit({ name: 'product-fields', windowMs: 5 * 60 * 1000, max: 120, keyFor: perUser, message: 'The catalog has been read many times. Please wait a few minutes and try again.' }),
  validateRequest({ query: productFieldsQuerySchema }),
  asyncHandler(getProductFields),
);

// ── Test as a bot ──
// The list is static and store-independent, so it needs no query validation; the probe is a POST
// because it performs a real outbound request, and its path is resolved against the store's own
// origin inside the controller.
aiDiscoveryRouter.get('/bots', getTestableBots);
aiDiscoveryRouter.post(
  '/bot-test',
  validateRequest({ query: storeIdQuerySchema, body: botTestSchema }),
  asyncHandler(postBotTest),
);
