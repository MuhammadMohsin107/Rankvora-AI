import { Router } from 'express';
import { getPagespeedStatus, postPagespeedPageRun, postPagespeedRun } from '../controllers/pagespeed.controller.js';
import { pageSpeedPageSchema } from '../schemas/pagespeed.schema.js';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { authenticate } from '../middleware/authenticate.js';
import { validateRequest } from '../middleware/validateRequest.js';
import { storeIdQuerySchema } from '../schemas/common.schema.js';
import { perUserKey, rateLimit } from '../middleware/rateLimit.js';

/**
 * PageSpeed Insights.
 *
 * Three routes and no OAuth: the API measures a public url and asks for no merchant credential, so
 * there is no consent screen, no callback and no token. Every route is authenticated — the store
 * whose storefront is measured, and whose stored results are read, is always the caller's own.
 *
 * /run takes nothing: the address measured is the one Shopify reported for the shop (its primary
 * domain, or the shop's own address) — never a value the merchant typed. /run-page takes the address
 * of one product or collection page, of which only the handle is used, on that same storefront.
 * Neither lets a request point a number presented as "your store's performance" at another site.
 *
 * One merchant-started test per store at a time, whichever of the two it is: a second one while
 * another is being measured is refused with 409 PAGESPEED_RUN_IN_PROGRESS.
 */
export const pagespeedRouter = Router();

pagespeedRouter.get('/status', authenticate, validateRequest({ query: storeIdQuerySchema }), asyncHandler(getPagespeedStatus));
// /run and /run-page each make two Google PageSpeed calls on the server's shared key and store two
// rows, so they are limited per account (the status read is not).
const runLimit = rateLimit({ name: 'pagespeed:run', windowMs: 60 * 60 * 1000, max: 10, keyFor: perUserKey, message: 'Too many speed tests. Please try again later.' });
const runPageLimit = rateLimit({ name: 'pagespeed:run-page', windowMs: 60 * 60 * 1000, max: 30, keyFor: perUserKey, message: 'Too many speed tests. Please try again later.' });

pagespeedRouter.post('/run', authenticate, runLimit, validateRequest({ query: storeIdQuerySchema }), asyncHandler(postPagespeedRun));
pagespeedRouter.post('/run-page', authenticate, runPageLimit, validateRequest({ query: storeIdQuerySchema, body: pageSpeedPageSchema }), asyncHandler(postPagespeedPageRun));
