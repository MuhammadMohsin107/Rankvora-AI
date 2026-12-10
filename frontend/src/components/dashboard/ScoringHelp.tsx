import type { Ref } from 'react';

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
        <li><strong>Bands:</strong> Excellent 90 and above, Good 75 to 89, Needs Work 50 to 74, Critical below 50.</li>
      </ul>
    </s-modal>
  );
}
