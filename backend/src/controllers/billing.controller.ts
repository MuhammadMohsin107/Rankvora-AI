import type { Request, Response } from 'express';
import { optionalStoreId, requireUserId } from '../lib/requestContext.js';
import { getCurrentStoreId } from '../services/store.service.js';
import { changePlan, getBillingStatus } from '../services/billing.service.js';

export async function getBilling(req: Request, res: Response) {
  const storeId = await getCurrentStoreId(requireUserId(req), optionalStoreId(req));
  res.json({ data: await getBillingStatus(storeId) });
}

/** Starts a plan change: Shopify's approval address for a paid plan, or a cancellation for Free. */
export async function postBillingPlan(req: Request, res: Response) {
  const storeId = await getCurrentStoreId(requireUserId(req), optionalStoreId(req));
  res.json({ data: await changePlan(storeId, req.body.planId, req.body.interval) });
}
