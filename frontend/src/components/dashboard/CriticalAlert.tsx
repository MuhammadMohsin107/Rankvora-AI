import { OctagonAlert } from 'lucide-react';
import type { PriorityIssue } from '../../data/dashboard/dashboard.types';
import Button from '../polaris/Button';
import { plural } from './format';

/** Said once, at the top, only when something is critical. */
export default function CriticalAlert({ issues, onReview }: { issues: PriorityIssue[]; onReview: () => void }) {
  const critical = issues.filter((issue) => issue.severity === 'critical');
  const first = critical[0];
  if (!first) return null;

  return (
    <section
      aria-label="Critical issues"
      className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-viz-critical/25 bg-viz-critical/5 px-4 py-2.5"
    >
      <OctagonAlert size={18} className="flex-shrink-0 text-viz-critical" aria-hidden="true" />
      <div className="min-w-0 flex-1 basis-56">
        <p className="text-[12.5px] font-semibold text-viz-critical-ink">
          {critical.length.toLocaleString()} critical {plural(critical.length, 'issue')} open
        </p>
        <p className="text-[12px] leading-snug text-surface-700">
          {first.title}
          {first.description && `: ${first.description}`}
        </p>
      </div>
      <Button variant="secondary" onClick={onReview} accessibilityLabel="Review the critical issues">
        Review
      </Button>
    </section>
  );
}
