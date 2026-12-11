import { Router } from 'express';
import { getPagespeedStatus, postPagespeedPageRun, postPagespeedRun } from '../controllers/pagespeed.controller.js';
import { pageSpeedPageSchema } from '../schemas/pagespeed.schema.js';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { authenticate } from '../middleware/authenticate.js';
import { validateRequest } from '../middleware/validateRequest.js';
import { storeIdQuerySchema } from '../schemas/common.schema.js';

/**
 * PageSpeed Insights.
 *
 * Three routes and no OAuth: the API measures a public url and asks for no merchant credential, so
 * there is no consent screen, no callback and no token. Every route is authenticated — the store
 * whose storefront is measured, and whose stored results are read, is always the caller's own.
 *
 * /run takes nothing: the url is read from the store record the Shopify install wrote. /run-page
 * takes the address of one product or collection page, of which only the handle is used, on that
 * same storefront. Neither lets a request point a number presented as "your store's performance"
 * at another site.
 */
export const pagespeedRouter = Router();

pagespeedRouter.get('/status', authenticate, validateRequest({ query: storeIdQuerySchema }), asyncHandler(getPagespeedStatus));
pagespeedRouter.post('/run', authenticate, validateRequest({ query: storeIdQuerySchema }), asyncHandler(postPagespeedRun));
pagespeedRouter.post('/run-page', authenticate, validateRequest({ query: storeIdQuerySchema, body: pageSpeedPageSchema }), asyncHandler(postPagespeedPageRun));
