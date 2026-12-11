import { CheckCircle2 } from 'lucide-react';
import { affectedPhrase, describeIssueUnits, type SubPillarFinding, type SubPillarTotals } from '../../../data/seo/subpillar.model';
import Panel from '../../dashboard/Panel';
import { severityTone } from '../../dashboard/scoreTone';

interface Props {
  totals: SubPillarTotals;
  findings: SubPillarFinding[];
  /** Filter the evidence table to one issue type. */
  onSelectIssue: (issueType: string) => void;
}

/**
 * What the remaining problem is actually made of, ranked by severity.
 * No decorative chart — the bars are the comparison.
 */
export default function HealthCard({ totals, findings, onSelectIssue }: Props) {
  const open = findings.filter((finding) => finding.affected > 0);
  const maxAffected = Math.max(...open.map((finding) => finding.affected), 1);
  // A check that counts products AND pages says so; its header then states each population
  // instead of one total that adds pages to products.
  const units = totals.issueUnits && totals.issueUnits.length > 0 ? totals.issueUnits : null;
  /**
   * A finding's share of ITS OWN population when the check recorded one ("3 of 20 pages" is 15%),
   * otherwise of the issue total — which is right only when every finding counts the same thing,
   * the case for every check that does not record a population.
   */
  const shareOf = (finding: SubPillarFinding) =>
    typeof finding.population === 'number' && finding.population > 0
      ? (finding.affected / finding.population) * 100
      : totals.issues > 0 ? (finding.affected / totals.issues) * 100 : 0;

  return (
    <Panel
      title="Issue breakdown"
      subtitle={open.length > 0
        ? `${units ? `${describeIssueUnits(units)} flagged` : `${totals.issues.toLocaleString()} ${totals.issues === 1 ? 'issue' : 'issues'}`} · by severity`
        : undefined}
      className="h-full"
    >
      <div className="flex-1 px-4 pb-4 pt-3">
        {open.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 py-4 text-center">
            <span className="flex h-10 w-10 items-center justify-center rounded-full bg-viz-good/10 text-viz-good-ink">
              <CheckCircle2 size={20} aria-hidden="true" />
            </span>
            <p className="text-[12.5px] font-semibold text-surface-900">Nothing flagged</p>
          </div>
        ) : (
          <ul className="space-y-2">
            {open.map((finding) => {
              const tone = severityTone[finding.severity];
              const share = shareOf(finding);
              return (
                <li key={finding.id}>
                  <button
                    type="button"
                    onClick={() => onSelectIssue(finding.issueType)}
                    className="group block w-full cursor-pointer rounded-lg border border-surface-200 px-2.5 py-2 text-left transition-colors hover:border-surface-300 hover:bg-surface-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
                    aria-label={`Filter evidence to ${finding.issueType}: ${finding.affected} affected`}
                  >
                    <span className="flex items-baseline justify-between gap-2">
                      <span className="inline-flex min-w-0 items-center gap-1.5 text-[12px] font-medium text-surface-800 group-hover:text-surface-950">
                        <span className={`h-1.5 w-1.5 flex-shrink-0 rounded-full ${tone.dot}`} aria-hidden="true" />
                        {/* The finding's own title when the check counts more than one kind of
                            thing: its issue types are the row statuses ("Critical", "Needs Work"),
                            and two findings both labelled "Needs Work" said nothing. */}
                        <span className="min-w-0 break-words">{units ? finding.title : finding.issueType}</span>
                      </span>
                      <span className="flex-shrink-0 text-[11.5px] tabular-nums text-surface-500">
                        <span className="font-semibold text-surface-950">{units ? affectedPhrase(finding) : finding.affected.toLocaleString()}</span>
                        <span className="ml-1.5">{share.toFixed(0)}%</span>
                      </span>
                    </span>
                    <span className="mt-1.5 block h-1.5 w-full overflow-hidden rounded-full bg-surface-100">
                      <span
                        className={`block h-full rounded-full ${tone.dot} transition-[width] duration-700 ease-out motion-reduce:transition-none`}
                        style={{ width: `${(finding.affected / maxAffected) * 100}%` }}
                      />
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </Panel>
  );
}
