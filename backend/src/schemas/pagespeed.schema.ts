import { z } from 'zod';

/**
 * Which product or collection page to measure. `address` is what the merchant pasted; only the
 * product or collection handle is taken from it, and the URL measured is built on the store's own
 * storefront (services/pagespeed.service.ts).
 */
export const pageSpeedPageSchema = z.object({
  page: z.enum(['product', 'collection']),
  address: z.string().trim().min(1).max(1000),
}).strict();

export type PageSpeedPageInput = z.infer<typeof pageSpeedPageSchema>;
