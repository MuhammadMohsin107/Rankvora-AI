import { Router } from 'express';
import { getBilling, postBillingPlan } from '../controllers/billing.controller.js';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { authenticate } from '../middleware/authenticate.js';
import { perUserKey, rateLimit } from '../middleware/rateLimit.js';
import { validateRequest } from '../middleware/validateRequest.js';
import { storeIdQuerySchema } from '../schemas/common.schema.js';
import { changePlanSchema } from '../schemas/billing.schema.js';

/** Plans and usage. Billing itself happens on Shopify: this reads it and starts a change, never takes payment. */
export const billingRouter = Router();

billingRouter.use(authenticate);
billingRouter.get('/', validateRequest({ query: storeIdQuerySchema }), asyncHandler(getBilling));
billingRouter.post(
  '/plan',
  rateLimit({ name: 'billing:plan:minute', windowMs: 60 * 1000, max: 30, keyFor: perUserKey, message: 'Too many plan changes. Please wait a minute and try again.' }),
  validateRequest({ query: storeIdQuerySchema, body: changePlanSchema }),
  asyncHandler(postBillingPlan),
);
