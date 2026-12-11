import { useCallback, useEffect, useState } from 'react';
import type { UserRow } from '../../data/api.types';
import { updateCachedUser } from '../../data/user.repository';
import { api } from '../../lib/api';
import Panel from '../dashboard/Panel';
import Button from '../polaris/Button';
import { SwitchField } from '../polaris/fields';
import { useToast } from '../Toast';

type Preference =
  | 'notifyAnalysisComplete'
  | 'notifyCriticalIssues'
  | 'notifyScoreChanges'
  | 'notifyWeeklySummary'
  | 'notifyIntegrationAlerts'
  | 'notifyProductUpdates';

/** Each switch, in the words of the rule the server applies (notification.service.ts). */
const PREFERENCES: Array<{ key: Preference; label: string; details: string }> = [
  { key: 'notifyAnalysisComplete', label: 'Analysis finished', details: 'When an analysis of your store completes.' },
  { key: 'notifyCriticalIssues', label: 'Critical issues', details: 'When an analysis finds critical issues the one before it did not have.' },
  { key: 'notifyScoreChanges', label: 'Score changes', details: 'When a score moves by more than 5 points between two analyses.' },
  { key: 'notifyWeeklySummary', label: 'Weekly summary', details: 'Every Monday: how your score moved over the week and where to start.' },
  { key: 'notifyIntegrationAlerts', label: 'Shopify connection', details: 'Connected or uninstalled, a failed sync, or an expired authorization.' },
  { key: 'notifyProductUpdates', label: 'Product updates', details: 'News about Rankvora AI. None are sent at the moment.' },
];

/** The six notification switches. Each is saved the moment it is changed. */
export default function AlertPreferences() {
  const toast = useToast();
  const [user, setUser] = useState<UserRow | null>(null);
  const [failed, setFailed] = useState(false);
  const [saving, setSaving] = useState<ReadonlySet<Preference>>(new Set());

  // Read fresh rather than from the shell's cache: guided setup changes these too.
  const load = useCallback(async () => {
    setFailed(false);
    try {
      setUser(await api.get<UserRow>('/users/me'));
    } catch {
      setFailed(true);
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const change = async (key: Preference, value: boolean) => {
    if (!user || user[key] === value) return;
    setUser((current) => (current ? { ...current, [key]: value } : current));
    setSaving((current) => new Set(current).add(key));
    try {
      const saved = await api.put<UserRow>('/users/me', { [key]: value });
      updateCachedUser(saved);
      // Only this switch is taken from the answer: another may be on its way to the server still.
      setUser((current) => (current ? { ...current, [key]: saved[key] } : current));
      toast('Alert preference saved');
    } catch {
      setUser((current) => (current ? { ...current, [key]: !value } : current));
      toast('That alert preference could not be saved. Try again.', { error: true });
    } finally {
      setSaving((current) => {
        const next = new Set(current);
        next.delete(key);
        return next;
      });
    }
  };

  return (
    <Panel title="Alert preferences" subtitle="What gets added to this page. Rankvora AI does not send email.">
      <div className="px-4 pb-4 pt-3">
        {failed && (
          <div className="flex flex-col items-start gap-2 text-[12px] text-surface-600" role="alert">
            <p>Your alert preferences could not be loaded.</p>
            <Button variant="secondary" onClick={() => void load()}>Try again</Button>
          </div>
        )}
        {!failed && !user && (
          <div className="space-y-2.5" role="status" aria-busy="true" aria-label="Loading alert preferences">
            {PREFERENCES.map(({ key }) => <div key={key} className="skeleton h-9 w-full rounded-md" />)}
          </div>
        )}
        {user && (
          <>
            <div className="space-y-3">
              {PREFERENCES.map(({ key, label, details }) => (
                <SwitchField
                  key={key}
                  id={key}
                  label={label}
                  details={details}
                  checked={user[key]}
                  disabled={saving.has(key)}
                  onChange={(value) => void change(key, value)}
                />
              ))}
            </div>
            <p className="mt-3 border-t border-surface-200/70 pt-2.5 text-[11.5px] leading-snug text-surface-500">
              While any of the first four is on, you are also told when an analysis could not finish.
              Switching one off does not remove notices you already have.
            </p>
          </>
        )}
      </div>
    </Panel>
  );
}
