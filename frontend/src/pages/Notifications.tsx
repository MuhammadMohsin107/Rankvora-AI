import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertCircle, AlertTriangle, BellOff, CalendarDays, Check, ChevronRight, Info, MailOpen, Trash2, TrendingUp } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import AlertPreferences from '../components/notifications/AlertPreferences';
import ConfirmBar from '../components/notifications/ConfirmBar';
import Panel from '../components/dashboard/Panel';
import { formatDateTime, plural } from '../components/dashboard/format';
import AppPage from '../components/polaris/AppPage';
import Banner from '../components/polaris/Banner';
import Button from '../components/polaris/Button';
import { useToast } from '../components/Toast';
import Tabs from '../components/ui/Tabs';
import { formatLastUpdated } from '../data/dashboard/dashboard.repository';
import {
  NOTIFICATION_LIST_MAX,
  NOTIFICATION_PAGE_SIZE,
  clearReadNotifications,
  deleteNotification,
  fetchNotifications,
  markAllNotificationsRead,
  markNotificationRead,
  notificationTarget,
  visibleMessage,
  type NotificationCategory,
  type NotificationPage,
  type NotificationRow,
} from '../data/notifications.repository';
import { useAuditCompletion } from '../data/useAuditRun';

type ReadFilter = 'all' | 'unread';
type KindFilter = 'all' | NotificationCategory;

const KINDS: Array<{ id: KindFilter; label: string }> = [
  { id: 'all', label: 'All kinds' },
  { id: 'analysis', label: 'Analyses' },
  { id: 'critical', label: 'Critical issues' },
  { id: 'score', label: 'Score changes' },
  { id: 'weekly', label: 'Weekly summaries' },
  { id: 'connection', label: 'Connection' },
];

const TONE_CLASS: Record<NotificationRow['tone'], string> = {
  success: 'bg-viz-good/10 text-viz-good-ink',
  warning: 'bg-viz-high/10 text-viz-high-ink',
  critical: 'bg-viz-critical/10 text-viz-critical-ink',
  info: 'bg-viz-low/10 text-viz-low-ink',
  neutral: 'bg-surface-100 text-surface-600',
};

function iconFor({ type, tone }: NotificationRow) {
  if (type === 'weekly_summary') return CalendarDays;
  if (type === 'score_change') return TrendingUp;
  if (tone === 'critical') return AlertCircle;
  if (tone === 'warning') return AlertTriangle;
  if (tone === 'success') return Check;
  return Info;
}

const rowButton = 'inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-md text-surface-500 hover:bg-surface-100 hover:text-surface-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 disabled:cursor-default disabled:opacity-50';

/**
 * What happened in the store while nobody was looking, and which of it to be told about.
 *
 * Reading and deleting are kept apart: opening a notice marks it read and keeps it, and only an
 * explicit, confirmed act removes one.
 */
export default function Notifications() {
  const navigate = useNavigate();
  const toast = useToast();
  const [readFilter, setReadFilter] = useState<ReadFilter>('all');
  const [kind, setKind] = useState<KindFilter>('all');
  const [limit, setLimit] = useState(NOTIFICATION_PAGE_SIZE);
  const [data, setData] = useState<NotificationPage | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  /** The one action in flight: 'all', 'clear', or a notification's id. */
  const [busy, setBusy] = useState<'all' | 'clear' | number | null>(null);
  /** What is waiting on "are you sure?". */
  const [confirming, setConfirming] = useState<'clear' | number | null>(null);
  const latestRequest = useRef(0);

  const load = useCallback(async () => {
    const request = (latestRequest.current += 1);
    setLoading(true);
    try {
      const page = await fetchNotifications({ limit, category: kind === 'all' ? undefined : kind, unread: readFilter === 'unread' });
      // An answer to a filter that has since changed is dropped.
      if (request !== latestRequest.current) return;
      setData(page);
      setLoadError(null);
    } catch (error) {
      if (request !== latestRequest.current) return;
      setLoadError(error instanceof Error ? error.message : 'Please try again.');
    } finally {
      if (request === latestRequest.current) setLoading(false);
    }
  }, [limit, kind, readFilter]);

  useEffect(() => { void load(); }, [load]);
  useAuditCompletion(load);

  /** Runs one change, then reads the list again so it and the counts show what the server holds. */
  const act = async (key: 'all' | 'clear' | number, work: () => Promise<unknown>, done: string) => {
    setBusy(key);
    try {
      await work();
      toast(done);
    } catch (error) {
      toast(error instanceof Error ? error.message : 'That did not work. Try again.', { error: true });
    } finally {
      await load();
      setBusy(null);
      setConfirming(null);
    }
  };

  const changeFilter = (apply: () => void) => {
    apply();
    setLimit(NOTIFICATION_PAGE_SIZE);
    setData(null);
    setConfirming(null);
  };

  const open = (notification: NotificationRow, target: string) => {
    // Not waited for: a failure leaves it unread, which the list shows the next time.
    if (!notification.isRead) void markNotificationRead(notification.id).catch(() => undefined);
    navigate(target);
  };

  const unreadCount = data?.unreadCount ?? 0;
  const readCount = data ? data.total - data.unreadCount : 0;
  const older = data ? data.matching - data.items.length : 0;
  const filtered = kind !== 'all' || readFilter === 'unread';

  return (
    <AppPage
      heading="Notifications"
      description="What happened in your store, and which alerts you get."
      secondaryActions={[
        { label: 'Mark all as read', onClick: () => void act('all', markAllNotificationsRead, 'All notifications marked as read'), disabled: unreadCount === 0 || busy !== null, loading: busy === 'all' },
        { label: 'Clear read', onClick: () => setConfirming('clear'), disabled: readCount === 0 || busy !== null },
      ]}
    >
      {/* One height for both: the list scrolls inside its card beside the switches. */}
      <div className="grid grid-cols-1 gap-3 @4xl:grid-cols-3">
        <div className="relative min-w-0 @4xl:col-span-2 @4xl:min-h-[34rem]">
          <Panel
            className="h-full @4xl:absolute @4xl:inset-0"
            title="Inbox"
            subtitle={data ? `${unreadCount.toLocaleString()} unread of ${data.total.toLocaleString()}` : 'Newest first'}
          >
            <div className="flex flex-col items-start gap-1.5 px-4 pt-3">
              <Tabs<ReadFilter>
                label="Filter by read state"
                tabs={[{ id: 'all', label: 'All' }, { id: 'unread', label: 'Unread', count: data?.unreadCount }]}
                active={readFilter}
                onChange={(id) => changeFilter(() => setReadFilter(id))}
              />
              <Tabs<KindFilter> label="Filter by kind" tabs={KINDS} active={kind} onChange={(id) => changeFilter(() => setKind(id))} />
            </div>

            {confirming === 'clear' && (
              <div className="px-4 pt-3">
                <ConfirmBar
                  question={`Delete ${readCount.toLocaleString()} read ${plural(readCount, 'notification')}? This cannot be undone. Unread ones are kept.`}
                  confirmLabel="Delete read"
                  busy={busy === 'clear'}
                  onConfirm={() => void act('clear', clearReadNotifications, 'Read notifications deleted')}
                  onCancel={() => setConfirming(null)}
                />
              </div>
            )}

            {loadError && (
              <div className="px-4 pt-3">
                <Banner tone="critical" heading="Notifications could not be loaded">
                  <s-text>{loadError}</s-text>
                  <s-button slot="secondary-actions" onClick={() => void load()}>Try again</s-button>
                </Banner>
              </div>
            )}

            {!data && loading && (
              <div className="space-y-2 px-4 py-3" role="status" aria-busy="true" aria-label="Loading notifications">
                {[0, 1, 2, 3].map((row) => <div key={row} className="skeleton h-14 w-full rounded-lg" />)}
              </div>
            )}

            {data && data.items.length === 0 && (
              <div className="flex flex-1 flex-col items-center justify-center gap-2 px-4 py-10 text-center">
                <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-brand-50 text-brand-700" aria-hidden="true">
                  <BellOff size={18} />
                </span>
                <p className="text-[13px] font-semibold text-surface-950">
                  {filtered ? 'Nothing matches this filter.' : 'No notifications yet.'}
                </p>
                {filtered ? (
                  <Button variant="secondary" onClick={() => changeFilter(() => { setKind('all'); setReadFilter('all'); })}>Show all</Button>
                ) : (
                  <p className="max-w-[44ch] text-[12px] leading-relaxed text-surface-600">
                    One is added when an analysis finishes, a score moves or your Shopify connection changes.
                  </p>
                )}
              </div>
            )}

            {data && data.items.length > 0 && (
              <ul className="mt-2.5 min-h-0 flex-1 overflow-y-auto border-t border-surface-200/70" aria-label="Notifications" aria-busy={loading}>
                {data.items.map((notification) => {
                  const Icon = iconFor(notification);
                  const target = notificationTarget(notification);
                  const title = (
                    <span className={`text-[12px] ${notification.isRead ? 'font-medium text-surface-700' : 'font-bold text-surface-950'}`}>{notification.title}</span>
                  );
                  return (
                    <li key={notification.id} className={`border-b border-surface-200/60 px-4 py-2.5 last:border-b-0 ${notification.isRead ? '' : 'bg-brand-50/40'}`}>
                      <div className="flex items-start gap-2.5">
                        <span className={`mt-0.5 flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-lg ${TONE_CLASS[notification.tone] ?? TONE_CLASS.neutral}`}>
                          <Icon size={13} aria-hidden="true" />
                        </span>
                        <div className="min-w-0 flex-1">
                          {target ? (
                            <button
                              type="button"
                              onClick={() => open(notification, target)}
                              className="group flex max-w-full cursor-pointer items-start gap-1 rounded text-left hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
                            >
                              {title}
                              <ChevronRight size={13} className="mt-0.5 flex-shrink-0 text-surface-400" aria-hidden="true" />
                            </button>
                          ) : title}
                          <p className="mt-0.5 break-words text-[11.5px] leading-snug text-surface-600">{visibleMessage(notification.message)}</p>
                          <p className="mt-1 text-[11px] text-surface-500">
                            <time dateTime={notification.createdAt} title={formatDateTime(notification.createdAt)}>{formatLastUpdated(notification.createdAt)}</time>
                            {!notification.isRead && <span className="font-semibold text-brand-700"> · Unread</span>}
                          </p>
                        </div>
                        <div className="flex flex-shrink-0 gap-0.5">
                          {!notification.isRead && (
                            <button
                              type="button"
                              className={rowButton}
                              disabled={busy !== null}
                              onClick={() => void act(notification.id, () => markNotificationRead(notification.id), 'Marked as read')}
                              aria-label={`Mark "${notification.title}" as read`}
                              title="Mark as read"
                            >
                              <MailOpen size={14} aria-hidden="true" />
                            </button>
                          )}
                          <button
                            type="button"
                            className={rowButton}
                            disabled={busy !== null}
                            onClick={() => setConfirming(notification.id)}
                            aria-label={`Delete "${notification.title}"`}
                            title="Delete"
                          >
                            <Trash2 size={14} aria-hidden="true" />
                          </button>
                        </div>
                      </div>
                      {confirming === notification.id && (
                        <div className="mt-2">
                          <ConfirmBar
                            question="Delete this notification? This cannot be undone."
                            confirmLabel="Delete"
                            busy={busy === notification.id}
                            onConfirm={() => void act(notification.id, () => deleteNotification(notification.id), 'Notification deleted')}
                            onCancel={() => setConfirming(null)}
                          />
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}

            {data && older > 0 && (
              <div className="flex justify-center border-t border-surface-200/70 px-4 py-2.5">
                {limit < NOTIFICATION_LIST_MAX ? (
                  <Button variant="ghost" loading={loading} onClick={() => setLimit((current) => Math.min(NOTIFICATION_LIST_MAX, current + NOTIFICATION_PAGE_SIZE))}>
                    {`Show older (${older.toLocaleString()} more)`}
                  </Button>
                ) : (
                  <p className="text-center text-[11.5px] text-surface-500">
                    Showing the newest {data.items.length}. Clear read notifications to see older ones.
                  </p>
                )}
              </div>
            )}
          </Panel>
        </div>

        <AlertPreferences />
      </div>
    </AppPage>
  );
}
