import { useCallback, useEffect, useState } from 'react';
import { AlertCircle, Bot, ExternalLink, Loader2 } from 'lucide-react';
import { fetchAiReferrals, type AiReferralPerformance } from '../../data/aiDiscovery.repository';
import { useReportDays } from '../../data/reportWindow';
import { ApiError } from '../../lib/api';
import Panel from '../dashboard/Panel';
import { ReportWindowPicker } from '../workflows/ReportWindowPicker';
import { Button, MetricTile, StatusBadge } from '../workflows/WorkflowPrimitives';

/**
 * ─── AI referral traffic ─────────────────────────────────────────────
 *
 * The only OUTCOME measure in the AI Discovery pillar. Every other panel reports readiness — is the
 * file published, is the crawler admitted. This reports a person who read an assistant's answer and
 * arrived.
 *
 * EVERY NUMBER IS READ FROM THE STORE'S OWN GA4 PROPERTY in the request that renders it. There is no
 * sample platform, no placeholder session count, and nothing at all is displayed for a store that
 * has not connected Analytics — the panel says what is missing and what to do about it.
 *
 * ─── The floor disclaimer is not decoration ──────────────────────────
 * GA4 cannot see an assistant that answered without linking, an in-app browser that arrives as
 * direct, or a shopper who read an answer and then searched the brand name. So this is a FLOOR on
 * AI-driven traffic and the panel says so on screen, permanently, not in a tooltip. A merchant
 * reading zero here must not conclude AI discovery failed — it may simply be uncredited.
 */

function formatPercent(fraction: number): string {
  return `${(fraction * 100).toFixed(fraction > 0 && fraction < 0.001 ? 3 : 2)}%`;
}

function formatDate(iso: string): string {
  return new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
}

/**
 * What the merchant should do about a failure, in words that point at the fix.
 *
 * The three 409s are the interesting ones: they are not errors so much as unfinished setup, and
 * each needs a different action. Collapsing them into "could not load" would leave a merchant
 * clicking Retry on a panel that will never load until they choose a property.
 */
function describeFailure(error: unknown): { message: string; actionable: boolean } {
  if (!(error instanceof ApiError)) {
    return { message: 'Could not reach the Rankvora AI API.', actionable: false };
  }
  switch (error.code) {
    case 'GOOGLE_NOT_CONNECTED':
      return { message: 'Connect Google on the Integrations page.', actionable: true };
    case 'GA4_SCOPE_MISSING':
      return { message: 'This connection lacks Analytics access. Reconnect Google on the Integrations page.', actionable: true };
    case 'GA4_PROPERTY_NOT_SELECTED':
      return { message: 'Choose an Analytics property on the Integrations page.', actionable: true };
    case 'GA4_ACCESS_DENIED':
      return { message: error.message, actionable: true };
    default:
      break;
  }
  if (error.status === 404) {
    return { message: 'This server has no AI referrals endpoint. Redeploy the API.', actionable: false };
  }
  if (error.status === 401) return { message: 'Session expired. Reopen Rankvora AI from your Shopify admin.', actionable: false };
  return { message: error.message, actionable: false };
}

export default function AiReferralsPanel() {
  const [data, setData] = useState<AiReferralPerformance | null>(null);
  const [loading, setLoading] = useState(true);
  const [failure, setFailure] = useState<{ message: string; actionable: boolean } | null>(null);
  /** Shared with the two Google cards on Integrations — see data/reportWindow.ts. */
  const days = useReportDays();

  // Re-created when the period changes, so the effect below re-reads Google for the new window.
  // Nothing on screen is relabelled: the tiles are replaced by what the next read returns.
  const load = useCallback(async () => {
    setLoading(true);
    setFailure(null);
    try {
      setData(await fetchAiReferrals(days));
    } catch (error) {
      setData(null);
      setFailure(describeFailure(error));
    } finally {
      setLoading(false);
    }
  }, [days]);

  useEffect(() => { void load(); }, [load]);

  return (
    <Panel
      title="AI referral traffic"
      subtitle="Visits sent by AI assistants, as your Google Analytics records them."
      // The picker survives a failed read that was not a setup problem, so a period the property
      // cannot answer for is never a dead end — otherwise a merchant who picked 90d and hit a
      // transient error would have no control left to pick 28d again. A missing connection or an
      // unchosen property hides it: the period is not what is wrong, and offering it would
      // suggest it is.
      actions={
        (data || (failure && !failure.actionable)) && (
          <div className="flex flex-shrink-0 flex-wrap items-center gap-1.5">
            <ReportWindowPicker value={days} disabled={loading} />
            {data && (
              // The dates Google actually answered for — not the ones the picker asked about.
              <StatusBadge
                label={`${formatDate(data.startDate)} – ${formatDate(data.endDate)}`}
                tone="neutral"
              />
            )}
          </div>
        )
      }
    >
      {loading && (
        <div className="flex items-center gap-2 px-4 pb-4 pt-3 text-[12px] text-surface-500">
          <Loader2 size={14} className="animate-spin motion-reduce:animate-none" />
          Reading Analytics…
        </div>
      )}

      {!loading && failure && (
        <div className="flex items-start gap-2 px-4 pb-4 pt-3">
          <AlertCircle size={15} className="mt-0.5 flex-shrink-0 text-warning-700" />
          <div className="min-w-0">
            <p className="text-[12px] leading-relaxed text-surface-700">{failure.message}</p>
            <div className="mt-2 flex flex-wrap items-center gap-3">
              <Button variant="secondary" onClick={() => void load()}>Retry</Button>
              {failure.actionable && (
                <a
                  href="/integrations"
                  className="inline-flex items-center gap-1 text-[12px] font-semibold text-brand-700 hover:underline"
                >
                  Open Integrations <ExternalLink size={12} />
                </a>
              )}
            </div>
          </div>
        </div>
      )}

      {!loading && !failure && data && (
        <div className="space-y-3 px-4 pb-4 pt-3">
          <div className="grid grid-cols-2 gap-2 @2xl:grid-cols-4">
            <MetricTile label="AI sessions" value={data.totals.sessions.toLocaleString()} detail={`of ${data.allSessions.toLocaleString()} total`} tone={data.totals.sessions > 0 ? 'info' : 'neutral'} />
            {/* No sessions at all is not a 0% share — there was nothing to take a share of. */}
            <MetricTile
              label="Share of traffic"
              value={data.totals.shareOfAllSessions === null ? '—' : formatPercent(data.totals.shareOfAllSessions)}
              detail={data.totals.shareOfAllSessions === null ? 'no sessions' : `${days}-day window`}
            />
            <MetricTile label="Engaged sessions" value={data.totals.engagedSessions.toLocaleString()} />
            <MetricTile label="Conversions" value={data.totals.conversions.toLocaleString()} tone={data.totals.conversions > 0 ? 'success' : 'neutral'} />
          </div>

          {data.platforms.length > 0 ? (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-[12px]">
                <thead>
                  <tr className="whitespace-nowrap border-b border-surface-200 text-[11px] text-surface-500">
                    <th scope="col" className="py-1.5 pr-2 font-medium">Assistant</th>
                    <th scope="col" className="py-1.5 pr-2 text-right font-medium">Sessions</th>
                    <th scope="col" className="py-1.5 pr-2 text-right font-medium">Engaged</th>
                    <th scope="col" className="py-1.5 text-right font-medium">Conversions</th>
                  </tr>
                </thead>
                <tbody>
                  {data.platforms.map((platform) => (
                    <tr key={platform.id} className="border-b border-surface-200/60 last:border-0">
                      <td className="py-1.5 pr-2">
                        <span className="font-medium text-surface-900">{platform.label}</span>
                        <span className="ml-1.5 text-[11px] text-surface-500">{platform.vendor}</span>
                      </td>
                      <td className="py-1.5 pr-2 text-right tabular-nums text-surface-900">{platform.sessions.toLocaleString()}</td>
                      <td className="py-1.5 pr-2 text-right tabular-nums text-surface-600">{platform.engagedSessions.toLocaleString()}</td>
                      <td className="py-1.5 text-right tabular-nums text-surface-600">{platform.conversions.toLocaleString()}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            // NOT an error, and never dressed as one. Zero AI referrals in the window is a real
            // measurement of a real property — and the commonest honest result for a store that has
            // only just started publishing for assistants.
            <div className="flex items-start gap-2 rounded-lg border border-surface-200 px-2.5 py-2">
              <Bot size={15} className="mt-0.5 flex-shrink-0 text-surface-400" />
              <p className="text-[12px] leading-relaxed text-surface-600">
                No AI referral sessions in this window.
              </p>
            </div>
          )}

          {/* Permanent, not a tooltip. See the header. */}
          <p className="text-[11px] leading-relaxed text-surface-500">
            A <span className="font-medium text-surface-700">floor</span>, not a total — answers without a link send no referral.
          </p>
        </div>
      )}
    </Panel>
  );
}
