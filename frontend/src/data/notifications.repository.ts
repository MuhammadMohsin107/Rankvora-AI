import { hiddenPillarKeys } from '../config/modules';
import { api } from '../lib/api';
import { pillarMeta, pillarOrder } from './pillarMeta';

// ─── Notifications ───────────────────────────────────────────────────
// The in-app notices of /api/notifications, and where each one leads. Nothing is emailed.

export interface NotificationRow {
  id: number;
  storeId: number;
  type: string;
  title: string;
  message: string;
  tone: 'neutral' | 'success' | 'warning' | 'critical' | 'info';
  link: string | null;
  isRead: boolean;
  createdAt: string;
}

export interface NotificationPage {
  items: NotificationRow[];
  unreadCount: number;
  total: number;
  /** How many match the filters asked for. */
  matching: number;
}

export type NotificationCategory = 'analysis' | 'critical' | 'score' | 'weekly' | 'connection';

export const NOTIFICATION_PAGE_SIZE = 20;
/** The most the server returns at once (backend schemas/notification.schema.ts). */
export const NOTIFICATION_LIST_MAX = 200;

export function fetchNotifications(options: { limit: number; category?: NotificationCategory; unread?: boolean }): Promise<NotificationPage> {
  const query = new URLSearchParams({ limit: String(options.limit) });
  if (options.category) query.set('category', options.category);
  if (options.unread) query.set('unread', 'true');
  const hidden = hiddenPillarKeys();
  if (hidden.length > 0) query.set('exclude', hidden.join(','));
  return api.get<NotificationPage>(`/notifications?${query.toString()}`);
}

export async function fetchUnreadCount(): Promise<number> {
  return (await fetchNotifications({ limit: 1 })).unreadCount;
}

export function markNotificationRead(id: number): Promise<NotificationRow> {
  return api.patch<NotificationRow>(`/notifications/${id}/read`);
}

export async function markAllNotificationsRead(): Promise<void> {
  await api.patch<unknown>('/notifications/read-all');
}

export async function deleteNotification(id: number): Promise<void> {
  await api.delete<unknown>(`/notifications/${id}`);
}

export function clearReadNotifications(): Promise<{ deleted: number }> {
  return api.delete<{ deleted: number }>('/notifications/read');
}

// ─── Where a notice leads ────────────────────────────────────────────

/**
 * An in-app path and nothing else — the same rule the server applies when it writes one
 * (safeNotificationLink). Checked again here: a stored link is data, and data does not get to send a
 * merchant off-site because it was trusted once. "//host" and "/\host" are both off-site to a browser.
 */
export function safeAppPath(link: string | null | undefined): string | null {
  if (typeof link !== 'string' || link.length > 512) return null;
  if (!link.startsWith('/') || link[1] === '/' || link[1] === '\\') return null;
  // oxlint-disable-next-line no-control-regex -- control characters are exactly what is being refused
  return /[\u0000- \u007f]/.test(link) ? null : link;
}

/** The app's routes a notice may open (App.tsx). A hidden pillar has no pages, so it is not here. */
const PAGES = new Set<string>([
  '', 'integrations', 'fix-center', 'ai-visibility', 'content-studio', 'research', 'publishing', 'reports',
  'products', 'collections', 'blog-articles', ...pillarOrder,
]);
/** The routes that also have pages under them. */
const WITH_SUBPAGES = new Set<string>(['products', 'collections', 'blog-articles', ...pillarOrder]);

/** The best page for a kind of notice whose own link is missing or leads nowhere. */
const PAGE_FOR_TYPE: Record<string, string> = {
  analysis_complete: '/reports',
  analysis_failed: '/reports',
  critical_issue: '/',
  score_change: '/reports',
  weekly_summary: '/reports',
  integration_alert: '/integrations',
};

/** Where opening this notice goes, or null when there is nowhere to send the merchant. */
export function notificationTarget(notification: Pick<NotificationRow, 'type' | 'link'>): string | null {
  const path = safeAppPath(notification.link);
  if (path) {
    const segments = path.split(/[?#]/)[0].split('/').filter(Boolean);
    const root = segments[0] ?? '';
    const exists = PAGES.has(root) && (segments.length <= 1 || (segments.length === 2 && WITH_SUBPAGES.has(root)));
    if (exists) return path;
  }
  return PAGE_FOR_TYPE[notification.type] ?? null;
}

/**
 * The weekly summary names the pillar that moved most, which may be one this customer is not shown
 * (config/modules.ts). That sentence is left out.
 */
export function visibleMessage(message: string): string {
  return hiddenPillarKeys().reduce(
    (text, key) => text.replace(new RegExp(` ?${pillarMeta[key].label} moved the most, from \\d+ to \\d+\\.`, 'g'), ''),
    message,
  );
}
