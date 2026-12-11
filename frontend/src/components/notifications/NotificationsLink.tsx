import { useCallback, useEffect, useRef, useState } from 'react';
import { Bell } from 'lucide-react';
import { fetchUnreadCount } from '../../data/notifications.repository';
import { useAuditCompletion } from '../../data/useAuditRun';
import Button from '../polaris/Button';

/**
 * The way to /notifications, with how many are unread. Read when it appears and again after an
 * analysis finishes, which is when new notices are written. If the count cannot be read the button
 * still leads there, just without a number.
 */
export default function NotificationsLink() {
  const [unread, setUnread] = useState<number | null>(null);
  const mounted = useRef(true);

  const read = useCallback(async () => {
    try {
      const count = await fetchUnreadCount();
      if (mounted.current) setUnread(count);
    } catch {
      if (mounted.current) setUnread(null);
    }
  }, []);

  useEffect(() => {
    mounted.current = true;
    void read();
    return () => { mounted.current = false; };
  }, [read]);
  useAuditCompletion(read);

  return (
    <Button variant="secondary" to="/notifications" accessibilityLabel={unread ? `Notifications, ${unread} unread` : 'Notifications'}>
      <span className="inline-flex items-center gap-1.5">
        <Bell size={14} aria-hidden="true" />
        Notifications
        {Boolean(unread) && (
          <span className="rounded-full bg-brand-600 px-1.5 text-[10px] font-semibold leading-4 tabular-nums text-white">
            {(unread as number) > 99 ? '99+' : unread}
          </span>
        )}
      </span>
    </Button>
  );
}
