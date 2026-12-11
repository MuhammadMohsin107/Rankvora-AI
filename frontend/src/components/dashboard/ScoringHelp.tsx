import type { Ref } from 'react';
import { SCORE_BANDS } from '../../data/pillarMeta';

/**
 * "How scoring works", in the words of the rules the audit engine applies
 * (backend audit-engine/scoring.ts). Change one, change the other.
 */
export default function ScoringHelp({ ref }: { ref: Ref<HTMLElementTagNameMap['s-modal']> }) {
  return (
    <s-modal ref={ref} heading="How scoring works">
      <ul className="space-y-2.5 text-[13px] leading-relaxed text-surface-800">
        <li><strong>Area score:</strong> the share of analyzed items that are healthy. The worst issue in an area caps it: 60 with a critical issue, 80 with a high one, 95 with a medium one.</li>
        <li><strong>Pillar score:</strong> the average of that pillar's measured areas.</li>
        <li><strong>Store health:</strong> the average of every pillar that could be measured.</li>
        <li><strong>Not measured</strong> is never counted as zero. It is left out of the averages.</li>
        <li><strong>Bands:</strong> Excellent {SCORE_BANDS.excellent} and above, Good {SCORE_BANDS.good} to {SCORE_BANDS.excellent - 1}, Needs Work {SCORE_BANDS.needsWork} to {SCORE_BANDS.good - 1}, Critical below {SCORE_BANDS.needsWork}.</li>
      </ul>
    </s-modal>
  );
}
