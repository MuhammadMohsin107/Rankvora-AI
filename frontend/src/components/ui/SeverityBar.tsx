import type { Severity } from '../../data/dashboard/dashboard.types';
import { severityOrder, severityTone } from '../dashboard/scoreTone';

/**
 * ─── Issues by severity, as one proportional bar ─────────────────────
 *
 * Each severity is a segment as wide as its share of the open issues, in the same colours the issue
 * lists use (`severityTone`), so the bar and the rows under it cannot disagree. A severity with no
 * issues takes no width. With nothing open the track is left empty rather than drawn as a full bar.
 *
 * Ported from the Replica mockup's `SeverityBar`.
 */
export default function SeverityBar({ counts, showLegend = true, className = '' }: { counts: Record<Severity, number>; showLegend?: boolean; className?: string }) {
  const total = severityOrder.reduce((sum, severity) => sum + counts[severity], 0);
  const summary = severityOrder.map((severity) => `${counts[severity]} ${severityTone[severity].label.toLowerCase()}`).join(', ');

  const SEV_COLOR: Record<Severity, string> = {
    critical: '#d72c0d',
    high: '#ee8a0e',
    medium: '#e2b300',
    low: '#5a9be6',
  };

  return (
    <div className={`rv-col ${className}`.trim()} style={{ gap: 8 }}>
      <div
        className="rv-sevbar"
        role="img"
        aria-label={total === 0 ? 'No open issues' : `Open issues by severity: ${summary}`}
      >
        {total > 0 && severityOrder.map((severity) => (
          counts[severity] > 0
            ? <span key={severity} className="block h-full" style={{ width: `${(counts[severity] / total) * 100}%`, background: SEV_COLOR[severity] }} />
            : null
        ))}
      </div>
      {showLegend && (
        <ul className="rv-legend">
          {severityOrder.map((severity) => (
            <li key={severity}>
              <i style={{ background: SEV_COLOR[severity] }} aria-hidden="true" />
              {severityTone[severity].label}
              <b>{counts[severity].toLocaleString()}</b>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
