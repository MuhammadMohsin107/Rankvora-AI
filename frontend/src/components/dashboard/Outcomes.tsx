import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Bot, Gauge, MousePointerClick, Sparkles, type LucideIcon } from 'lucide-react';
import { formatLastUpdated } from '../../data/dashboard/dashboard.repository';
import type {
  AiMentionSignal,
  AiReferralSignal,
  DashboardSignals,
  MobileSpeedSignal,
  SearchTrafficSignal,
  Signal,
  SignalReason,
  VitalRating,
} from '../../data/dashboard/signals.repository';
import Badge, { type BadgeTone } from '../polaris/Badge';
import Button from '../polaris/Button';
import Panel, { DeltaChip } from './Panel';
import Sparkline from './Sparkline';
import { plural } from './format';

/** The dashboard's outside readings, read once and shared by the cards that need them. */
export type SignalsState =
  | { phase: 'loading' }
  | { phase: 'ready'; signals: DashboardSignals }
  | { phase: 'error' };

/**
 * What is HAPPENING, under how well the store is prepared: clicks Google sent, how fast a phone got
 * the page, how often an assistant named the store, and visits that came from one.
 *
 * Every number is read by the backend from a real source, and a tile with nothing to read says why and
 * where to fix it — it never shows a 0 or a placeholder in place of a measurement. The tiles are read
 * together but fail apart.
 */
export default function Outcomes({ state, onRetry }: { state: SignalsState; onRetry: () => void }) {
  return (
    <Panel title="Outcomes">
      <div className="px-4 pb-4 pt-3">
        {state.phase === 'error' && (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-[12px] text-surface-600">Figures could not be loaded.</p>
            <Button variant="secondary" onClick={onRetry}>Try again</Button>
          </div>
        )}

        {state.phase === 'loading' && (
          <div className="grid grid-cols-1 gap-2.5 @md:grid-cols-2 @4xl:grid-cols-4" aria-busy="true" aria-label="Loading outcomes">
            {Array.from({ length: 4 }).map((_, index) => (
              <div key={index} className="space-y-2 rounded-lg border border-surface-200 p-3">
                <div className="skeleton h-3.5 w-28" />
                <div className="skeleton h-6 w-14" />
                <div className="skeleton h-7 w-full" />
              </div>
            ))}
          </div>
        )}

        {state.phase === 'ready' && (
          <div className="grid grid-cols-1 gap-2.5 @md:grid-cols-2 @4xl:grid-cols-4">
            <SearchTraffic signal={state.signals.searchTraffic} />
            <MobileSpeed signal={state.signals.mobileSpeed} />
            <AiMentions signal={state.signals.aiMentions} />
            {state.signals.aiReferrals && <AiReferrals signal={state.signals.aiReferrals} />}
          </div>
        )}
      </div>
    </Panel>
  );
}

// ─── The shell every tile shares ─────────────────────────────────────

function Tile({
  icon: Icon,
  iconClass,
  label,
  badge,
  value,
  caption,
  chart,
  title,
}: {
  icon: LucideIcon;
  iconClass: string;
  label: string;
  badge?: ReactNode;
  value: ReactNode;
  caption: ReactNode;
  chart?: ReactNode;
  title?: string;
}) {
  return (
    <div className="flex min-w-0 flex-col rounded-lg border border-surface-200 p-3" title={title}>
      <div className="flex min-h-[20px] items-center justify-between gap-2">
        <span className="flex min-w-0 items-center gap-1.5">
          <span className={`flex h-5 w-5 flex-shrink-0 items-center justify-center rounded-md ${iconClass}`} aria-hidden="true">
            <Icon size={12} />
          </span>
          <span className="truncate text-[11.5px] font-medium text-surface-600">{label}</span>
        </span>
        {badge}
      </div>
      <div className="mt-2 flex items-baseline gap-1">{value}</div>
      <div className="mt-1 text-[10.5px] leading-snug text-surface-500">{caption}</div>
      {chart && <div className="mt-auto pt-2">{chart}</div>}
    </div>
  );
}

const Figure = ({ children, className = 'text-surface-950' }: { children: ReactNode; className?: string }) => (
  <span className={`text-[22px] font-semibold leading-none tracking-[-0.02em] tabular-nums ${className}`}>{children}</span>
);
const Unit = ({ children }: { children: ReactNode }) => <span className="text-[11px] font-medium text-surface-500">{children}</span>;

/** Where the merchant can fix a tile that has nothing to read — nowhere for what only the operator can. */
function actionFor(tile: 'search' | 'speed' | 'ai' | 'referrals', reason: SignalReason): { label: string; to: string } | null {
  if (tile === 'search' || tile === 'referrals') {
    if (reason === 'not_connected') return { label: 'Connect', to: '/integrations' };
    if (reason === 'no_property' || reason === 'error') return { label: 'Open Integrations', to: '/integrations' };
  }
  if (tile === 'speed' && reason === 'not_measured') return { label: 'Open Integrations', to: '/integrations' };
  if (tile === 'ai' && (reason === 'no_queries' || reason === 'no_data')) return { label: 'Open AI Discovery', to: '/ai-discovery' };
  return null;
}

/** An em dash where the number would be — a zero would claim a measurement never taken — and why. */
function Unavailable({
  icon,
  iconClass,
  label,
  reason,
  message,
  action,
}: {
  icon: LucideIcon;
  iconClass: string;
  label: string;
  reason: SignalReason;
  message: string;
  action: { label: string; to: string } | null;
}) {
  return (
    <Tile
      icon={icon}
      iconClass={iconClass}
      label={label}
      value={<Figure className="text-surface-300">—</Figure>}
      caption={
        <>
          <span data-reason={reason}>{message}</span>
          {action && (
            <>
              {' '}
              <Link to={action.to} className="font-semibold text-brand-700 hover:underline">{action.label}</Link>
            </>
          )}
        </>
      }
    />
  );
}

// ─── Organic search clicks ───────────────────────────────────────────

function SearchTraffic({ signal }: { signal: Signal<SearchTrafficSignal> }) {
  const shell = { icon: MousePointerClick, iconClass: 'bg-viz-low/10 text-viz-low-ink' };
  if (signal.status === 'unavailable') {
    return <Unavailable {...shell} label="Organic search clicks" reason={signal.reason} message={signal.message} action={actionFor('search', signal.reason)} />;
  }
  const { clicks, changePercent, days, startDate, endDate, previousClicks, daily } = signal.data;
  return (
    <Tile
      {...shell}
      label={`Organic clicks (${days} d)`}
      title={`${startDate} to ${endDate} · ${previousClicks.toLocaleString('en-US')} clicks in the ${days} days before`}
      badge={changePercent !== null
        ? <DeltaChip delta={changePercent} text={`${Math.abs(changePercent).toLocaleString('en-US', { maximumFractionDigits: 1 })}%`} />
        : undefined}
      value={<Figure>{clicks.toLocaleString('en-US')}</Figure>}
      caption="Google Search Console"
      chart={daily && daily.length > 1
        ? <Sparkline values={daily.map((day) => day.clicks)} color="var(--c-viz-low)" label={`Clicks per day over ${daily.length} days`} width={180} height={32} />
        : undefined}
    />
  );
}

// ─── Mobile LCP ──────────────────────────────────────────────────────

const rating: Record<VitalRating, { text: string; tone: BadgeTone; ink: string }> = {
  good: { text: 'Good', tone: 'success', ink: 'text-viz-good-ink' },
  'needs-improvement': { text: 'Needs work', tone: 'warning', ink: 'text-viz-high-ink' },
  poor: { text: 'Poor', tone: 'critical', ink: 'text-viz-critical-ink' },
};

function MobileSpeed({ signal }: { signal: Signal<MobileSpeedSignal> }) {
  const shell = { icon: Gauge, iconClass: 'bg-viz-high/10 text-viz-high-ink' };
  if (signal.status === 'unavailable') {
    return <Unavailable {...shell} label="Mobile LCP" reason={signal.reason} message={signal.message} action={actionFor('speed', signal.reason)} />;
  }
  const { source, lcpMs, scope, measuredAt } = signal.data;
  const verdict = rating[signal.data.rating];
  return (
    <Tile
      {...shell}
      label="Mobile LCP"
      title={
        source === 'lab'
          ? `PageSpeed lab test · measured ${formatLastUpdated(measuredAt)}`
          : `Real visitors (p75${scope === 'origin' ? ', whole site' : ''}) · measured ${formatLastUpdated(measuredAt)}`
      }
      badge={<Badge tone={verdict.tone}>{verdict.text}</Badge>}
      value={<><Figure className={verdict.ink}>{(lcpMs / 1000).toFixed(1)}</Figure><Unit>s</Unit></>}
      caption={
        source === 'lab'
          ? 'PageSpeed lab · target ≤ 2.5 s'
          : 'Real visitors · target ≤ 2.5 s'
      }
    />
  );
}

// ─── AI mention rate ─────────────────────────────────────────────────

function AiMentions({ signal }: { signal: Signal<AiMentionSignal> }) {
  const shell = { icon: Sparkles, iconClass: 'bg-brand-50 text-brand-700' };
  if (signal.status === 'unavailable') {
    return <Unavailable {...shell} label="AI mention rate" reason={signal.reason} message={signal.message} action={actionFor('ai', signal.reason)} />;
  }
  const { rate, mentions, samples, provisional, minSamples, changePoints, series } = signal.data;
  return (
    <Tile
      {...shell}
      label="AI mention rate"
      title={provisional ? `Fewer than ${minSamples} answers sampled — treat this as an early read` : undefined}
      badge={
        provisional
          ? <Badge tone="neutral">Early read</Badge>
          : changePoints !== null
            ? <DeltaChip delta={changePoints} text={`${Math.abs(changePoints)} pp`} />
            : undefined
      }
      value={<><Figure>{Math.round(rate * 100)}</Figure><Unit>%</Unit></>}
      caption={`${mentions.toLocaleString('en-US')} ${plural(mentions, 'mention')} / ${samples.toLocaleString('en-US')} sampled ${plural(samples, 'answer')}`}
      chart={series && series.length > 1
        ? <Sparkline values={series.map((day) => day.rate)} color="var(--c-chart-line)" label={`Mention rate over ${series.length} days`} width={180} height={32} />
        : undefined}
    />
  );
}

// ─── AI referral visits ──────────────────────────────────────────────

function AiReferrals({ signal }: { signal: Signal<AiReferralSignal> }) {
  const shell = { icon: Bot, iconClass: 'bg-viz-excellent/10 text-viz-excellent-ink' };
  if (signal.status === 'unavailable') {
    return <Unavailable {...shell} label="AI referral visits" reason={signal.reason} message={signal.message} action={actionFor('referrals', signal.reason)} />;
  }
  const { sessions, days, startDate, endDate, platforms, platformsChecked } = signal.data;
  return (
    <Tile
      {...shell}
      label={`AI referral visits (${days} d)`}
      title={`${startDate} to ${endDate} · ${platforms} of ${platformsChecked} AI platforms sent a visit (excludes visits without a referrer)`}
      value={<Figure>{sessions.toLocaleString('en-US')}</Figure>}
      // A floor: an assistant that sends no referrer is not counted.
      caption="Google Analytics 4"
    />
  );
}
