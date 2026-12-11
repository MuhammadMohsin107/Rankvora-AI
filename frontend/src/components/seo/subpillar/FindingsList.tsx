import { ArrowRight, CheckCircle2 } from 'lucide-react';
import { affectedPhrase, type SubPillarFinding } from '../../../data/seo/subpillar.model';
import Panel from '../../dashboard/Panel';
import { severityTone } from '../../dashboard/scoreTone';
import SeverityBadge from './SeverityBadge';
import { card, cardTitle } from './tone';

interface Props {
  findings: SubPillarFinding[];
  onInvestigate: (finding: SubPillarFinding) => void;
  /** Sub-pillar-specific empty-state copy. */
  emptyTitle: string;
  /** No longer shown: the title alone says it. Kept so existing callers still type-check. */
  emptyBody?: string;
}

/**
 * Prioritized findings — severity first, each one stating what it costs
 * and opening the investigation drawer. Rows are drawn as the Dashboard draws its priority issues.
 */
export default function FindingsList({ findings, onInvestigate, emptyTitle }: Props) {
  const open = findings.filter((finding) => finding.affected > 0);

  if (open.length === 0) {
    return (
      // Good news takes one row: there is nothing to look at here.
      <section className={`${card} flex items-center gap-2.5 px-4 py-3`} aria-labelledby="sp-findings-title">
        <span className="flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-full bg-viz-good/10 text-viz-good-ink">
          <CheckCircle2 size={14} aria-hidden="true" />
        </span>
        <h2 id="sp-findings-title" className={cardTitle}>
          {emptyTitle}
        </h2>
      </section>
    );
  }

  return (
    <Panel title="Findings" subtitle={`${open.length} issue ${open.length === 1 ? 'type' : 'types'}`}>
      <ul className="@container/findings space-y-2 px-4 pb-4 pt-3">
        {open.map((finding) => {
          const tone = severityTone[finding.severity];
          const Icon = tone.icon;
          // The count and what it is out of — nothing else. "Impact" and "Effort" stood here: words
          // each check typed in by hand, the same for every store. The severity badge is the rating
          // the audit's rules actually set.
          const affected = `${affectedPhrase(finding)} affected`;
          return (
            <li key={finding.id} className="rounded-lg border border-surface-200">
              <button
                type="button"
                onClick={() => onInvestigate(finding)}
                className="group flex w-full cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-surface-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-500"
                aria-label={`Investigate ${finding.title}, ${finding.affected} affected`}
              >
                <span className={`flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-full ${tone.tile}`}>
                  <Icon size={14} aria-hidden="true" />
                </span>

                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                    <span className="text-[12.5px] font-semibold text-surface-900">{finding.title}</span>
                    <SeverityBadge severity={finding.severity} />
                  </span>
                  <span className="mt-0.5 block text-[11px] font-semibold tabular-nums text-surface-500 @md/findings:hidden">{affected}</span>
                </span>

                <span className="hidden flex-shrink-0 rounded-md bg-surface-100 px-1.5 py-0.5 text-[10.5px] font-semibold tabular-nums text-surface-700 @md/findings:inline">
                  {affected}
                </span>

                {/* On a narrow card the arrow alone says the row opens. */}
                <span className="inline-flex flex-shrink-0 items-center gap-1 text-[11.5px] font-semibold text-brand-700">
                  <span className="hidden @sm/findings:inline">Investigate</span>
                  <ArrowRight size={12} className="transition-transform group-hover:translate-x-0.5 motion-reduce:transition-none" aria-hidden="true" />
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </Panel>
  );
}
