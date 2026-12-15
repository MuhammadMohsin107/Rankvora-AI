import { z } from 'zod';
import { storeIdQueryShape, strictNumber } from './common.schema.js';

export const notificationIdSchema = z.object({
  id: strictNumber(z.number().int().positive()),
});

/**
 * The list was unbounded: every header mount and every visit to /notifications selected every
 * notification the store had ever received. A bell shows the recent ones, so it asks for the
 * recent ones — and the unread COUNT is computed separately, server-side, so truncating the list
 * can never make the badge lie.
 *
 * The ceiling is what "Show older" on /notifications can reach. Notifications are written a few at
 * a time per audit or connection event, so 200 is months of history for a weekly store.
 */
export const NOTIFICATION_LIST_MAX = 200;

/** The kinds /notifications can be filtered to. Which types each holds: notification.service.ts. */
export const NOTIFICATION_CATEGORIES = ['analysis', 'critical', 'score', 'weekly', 'connection'] as const;

export type NotificationCategory = (typeof NOTIFICATION_CATEGORIES)[number];

export const notificationListQuerySchema = z.object({
  limit: strictNumber(z.number().int().min(1).max(NOTIFICATION_LIST_MAX)).default(30),
  category: z.enum(NOTIFICATION_CATEGORIES).optional(),
  // 'true' / 'false' as text: z.coerce.boolean() would read "false" as true.
  unread: z.enum(['true', 'false']).optional(),
  /** Pillar keys the app hides from this customer, comma separated: notices about them are left out. */
  exclude: z.string().trim().max(120).optional(),
  ...storeIdQueryShape,
}).strict();

export type NotificationListQuery = z.infer<typeof notificationListQuerySchema>;

