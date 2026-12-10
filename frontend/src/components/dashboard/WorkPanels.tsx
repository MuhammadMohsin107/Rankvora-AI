import { Link } from 'react-router-dom';
import { isPillarVisible } from '../../config/modules';
import { formatLastUpdated, routeFor } from '../../data/dashboard/dashboard.repository';
import type { PillarKey } from '../../data/dashboard/dashboard.types';
import type { FixGroup } from '../../data/dashboard/signals.repository';
import type { OnboardingSnapshot } from '../../data/onboarding.repository';
import { pillarMeta } from '../../data/pillarMeta';
import CapabilityList from '../onboarding/CapabilityList';
import Badge from '../polaris/Badge';
import type { SignalsState } from './Outcomes';
import Panel from './Panel';
import { plural } from './format';

/** A fix on a pillar this customer cannot see has no page to open, and is not listed. */
const shown = (group: FixGroup) => isPillarVisible(group.pillar) && group.pillar in pillarMeta;

// A text link, as in the reference: Polaris's quiet button does not follow the app's dark theme.
const cardLink = 'cursor-pointer rounded text-[12px] font-semibold text-brand-700 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500';

const Note = ({ children }: { children: string }) => <p className="px-4 pb-4 pt-2 text-[12px] text-surface-500">{children}</p>;

function Loading() {
  return (
    <div className="space-y-2 px-4 pb-4 pt-3" aria-busy="true" aria-label="Loading">
      <div className="skeleton h-3.5 w-4/5" />
      <div className="skeleton h-3 w-2/5" />
    </div>
  );
}

function FixList({ groups, badge }: { groups: FixGroup[]; badge: { text: string; tone: 'warning' | 'success' } }) {
  return (
    <ul className="divide-y divide-surface-200/70 px-4 pb-2 pt-1">
      {groups.map((group) => (
        <li key={`${group.findingId}-${group.at}`} className="flex items-start justify-between gap-2 py-2">
          <div className="min-w-0">
            <Link
              to={routeFor(group.pillar as PillarKey, group.subPillar)}
              className="text-[12px] font-semibold leading-snug text-brand-700 hover:underline"
            >
              {group.title}
            </Link>
            <p className="mt-0.5 text-[11px] text-surface-500">
              {group.count.toLocaleString()} {plural(group.count, 'change')} · {formatLastUpdated(group.at)}
            </p>
          </div>
          <Badge tone={badge.tone}>{badge.text}</Badge>
        </li>
      ))}
    </ul>
  );
}

/** Fixes Rankvora AI has drafted and the merchant has not yet approved. */
export function WaitingPanel({ state, total }: { state: SignalsState; total: number | null | undefined }) {
  const activity = state.phase === 'ready' ? state.signals.fixActivity : undefined;
  const waiting = activity?.status === 'ready' ? activity.data.waiting.filter(shown) : [];

  return (
    <Panel
      title="Waiting for you"
      subtitle={total ? `${total.toLocaleString()} prepared ${plural(total, 'change')}` : 'Prepared changes you have not approved'}
    >
      {state.phase === 'loading' ? <Loading />
        : state.phase === 'error' || activity?.status === 'unavailable' ? <Note>Prepared changes could not be loaded.</Note>
          : waiting.length > 0 ? <FixList groups={waiting} badge={{ text: 'Review', tone: 'warning' }} />
            : <Note>{total ? 'Open a pillar to review them.' : 'Nothing is waiting for your approval.'}</Note>}
    </Panel>
  );
}

/** What is running now, the fixes saved lately and when the store was last read. */
export function ActivityPanel({
  state,
  running,
  progress,
  stage,
  lastUpdated,
  onShowHistory,
}: {
  state: SignalsState;
  running: boolean;
  progress: number;
  stage: string | null;
  lastUpdated: string;
  onShowHistory: () => void;
}) {
  const activity = state.phase === 'ready' ? state.signals.fixActivity : undefined;
  const applied = activity?.status === 'ready' ? activity.data.applied.filter(shown) : [];

  return (
    <Panel
      title="Activity"
      subtitle="Running now and recently saved"
      actions={<button type="button" onClick={onShowHistory} className={cardLink}>History</button>}
    >
      {running && (
        <div className="px-4 pt-2.5">
          <p className="text-[12px] font-semibold text-surface-900">Analyzing your store… {progress}%</p>
          {stage && <p className="mt-0.5 text-[11px] text-surface-500">{stage}</p>}
          <div className="mt-1.5 h-1.5 rounded-full bg-surface-100" role="progressbar" aria-label="Analysis progress" aria-valuenow={progress} aria-valuemin={0} aria-valuemax={100}>
            <div className="h-full rounded-full bg-brand-600" style={{ width: `${progress}%` }} />
          </div>
        </div>
      )}
      {state.phase === 'loading' ? <Loading />
        : applied.length > 0 ? <FixList groups={applied} badge={{ text: 'Saved', tone: 'success' }} />
          : <Note>No saved fixes yet.</Note>}
      {lastUpdated && (
        <p className="mt-auto border-t border-surface-200/70 px-4 py-2 text-[11px] text-surface-500">
          Last analysis {formatLastUpdated(lastUpdated)}
        </p>
      )}
    </Panel>
  );
}

/**
 * What would make the results better that is not set up yet — a source not connected, questions not
 * added. Only for a store whose guided setup is finished (the resume card owns the rest), and only
 * while something is left.
 *
 * THIS IS NOT A WARNING. A source the merchant chose not to connect is an invitation, shown in the
 * brand colour — never a red mark against their store.
 */
export function SetupPanel({ snapshot }: { snapshot: OnboardingSnapshot | null }) {
  if (!snapshot || !snapshot.connected || !snapshot.completedAt) return null;
  const left = snapshot.capabilities.filter((capability) => capability.status === 'action_required').length;
  if (left === 0) return null;

  return (
    <Panel
      title="Finish setting up"
      subtitle={`${left} ${plural(left, 'thing')} left`}
      actions={<Link to="/onboarding" className={cardLink}>Open setup</Link>}
    >
      <div className="px-4 pb-4 pt-3">
        <CapabilityList capabilities={snapshot.capabilities} onlyAttention plain />
      </div>
    </Panel>
  );
}
