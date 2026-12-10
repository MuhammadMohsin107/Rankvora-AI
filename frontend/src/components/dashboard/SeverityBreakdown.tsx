import { useNavigate } from 'react-router-dom';
import type { PillarScore, PriorityIssue, Severity } from '../../data/dashboard/dashboard.types';
import { pillarRoutes } from '../../data/pillarMeta';
import Donut from '../ui/Donut';
import Panel from './Panel';
import { countBySeverity, severityOrder, severityTone } from './scoreTone';

/**
 * The open issues two ways: how serious they are (the ring) and which pillar holds them (the bars).
 * A pillar's bar takes the colour of the worst issue in it, and says that severity in words as well.
 */
export default function SeverityBreakdown({
  issues,
  pillars,
  onSelectSeverity,
  className,
}: {
  issues: PriorityIssue[];
  pillars: PillarScore[];
  /** Show only this severity in the issue list. */
  onSelectSeverity: (severity: Severity) => void;
  className?: string;
}) {
  const navigate = useNavigate();
  const counts = countBySeverity(issues);
  const largest = Math.max(1, ...pillars.map((pillar) => pillar.openIssues));

  return (
    <Panel
      title="Open issues by severity"
      subtitle="Counted from the latest audit. Pick a severity to see its issues."
      className={className}
    >
      <div className="flex flex-1 flex-col gap-3 px-4 pb-3.5 pt-3">
        <Donut
          label="Open issues by severity"
          size={120}
          stroke={16}
          center={issues.length.toLocaleString()}
          sub="open"
          segments={severityOrder.map((severity) => ({
            label: severityTone[severity].label,
            value: counts[severity],
            color: severityTone[severity].color,
          }))}
          onSelect={(segment) => {
            const severity = severityOrder.find((entry) => severityTone[entry].label === segment.label);
            if (severity) onSelectSeverity(severity);
          }}
        />

        <ul className="space-y-1 border-t border-surface-200/70 pt-2.5">
          {pillars.map((pillar) => {
            const worst = severityOrder.find((severity) =>
              issues.some((issue) => issue.pillar === pillar.key && issue.severity === severity));
            return (
              <li key={pillar.key}>
                <button
                  type="button"
                  onClick={() => navigate(pillarRoutes[pillar.key] ?? '/')}
                  className="-mx-1.5 block w-[calc(100%+0.75rem)] cursor-pointer rounded-md px-1.5 py-1 text-left hover:bg-surface-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
                >
                  <span className="flex items-center justify-between gap-2 text-[11.5px]">
                    <span className="font-medium text-surface-800">{pillar.label}</span>
                    <span className="tabular-nums text-surface-500">
                      {pillar.score === null ? 'Not analyzed' : `${pillar.openIssues.toLocaleString()} open`}
                      {worst && <span className="sr-only">, worst is {severityTone[worst].label.toLowerCase()}</span>}
                    </span>
                  </span>
                  <span className="mt-1 block h-1.5 w-full rounded-full bg-surface-100" aria-hidden="true">
                    {worst && (
                      <span
                        className={`block h-full rounded-full ${severityTone[worst].dot}`}
                        style={{ width: `${(pillar.openIssues / largest) * 100}%` }}
                      />
                    )}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      </div>
    </Panel>
  );
}
