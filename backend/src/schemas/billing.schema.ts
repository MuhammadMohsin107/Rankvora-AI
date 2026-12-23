import { z } from 'zod';
import { PLAN_IDS } from '../services/billing-plans.js';

export const changePlanSchema = z.object({
  planId: z.enum(PLAN_IDS),
  interval: z.enum(['monthly', 'yearly']).default('monthly'),
}).strict();
