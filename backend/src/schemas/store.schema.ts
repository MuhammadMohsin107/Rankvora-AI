import { z } from 'zod';
import { checkAddress } from '../link-scan/network-guard.js';

/**
 * Whether a storefront address is an ordinary public website the server may request: http or https, no credentials,
 * no private or local host, no unusual port. Exported so that every place a merchant can type the store's address
 * (Settings here, guided setup in services/onboarding.service.ts) applies this one rule and cannot drift apart.
 */
export const isPublicStorefrontAddress = (value: string): boolean => checkAddress(value).ok;

/**
 * The storefront address is requested by the server (bot test, index coverage, publishing checks), so it has to be an
 * ordinary public website: http or https, no credentials, no private or local host. Anything else is refused when it
 * is saved, not only when it is used.
 */
const storefrontUrl = z
  .string()
  .trim()
  .url()
  .max(2048)
  .refine(isPublicStorefrontAddress, 'Enter the public web address of your store, starting with https://.');

export const updateStoreSchema = z.object({
  workspaceName: z.string().trim().min(1).max(160).optional(),
  name: z.string().trim().min(1).max(160).optional(),
  url: storefrontUrl.optional(),
  platform: z.string().trim().min(1).max(80).optional(),
  industry: z.string().trim().min(1).max(120).optional(),
  country: z.string().trim().min(1).max(120).optional(),
  timezone: z.string().trim().min(1).max(80).optional(),
  currency: z.string().trim().min(1).max(80).optional(),
  autoAnalysis: z.boolean().optional(),
  analysisFrequency: z.enum(['Daily', 'Weekly', 'Fortnightly', 'Monthly']).optional(),
  crawlScope: z.enum(['Entire store', 'Products & collections only', 'Key templates only']).optional(),
  pageLimit: z.number().int().min(1).max(100000).optional(),
  includeBlog: z.boolean().optional(),
  includeCollections: z.boolean().optional(),
  respectRobots: z.boolean().optional(),
}).strict().refine((value) => Object.keys(value).length > 0, 'Send at least one field to change.');

export type UpdateStoreInput = z.infer<typeof updateStoreSchema>;
