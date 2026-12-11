import { severityLabel, type Severity } from '../../../data/seo/subpillar.model';
import { severityTone } from '../../dashboard/scoreTone';

interface Props {
  severity: Severity | 'healthy';
}

const healthy = 'bg-viz-good/10 text-viz-good-ink ring-1 ring-inset ring-viz-good/25';

/**
 * Severity label in the Dashboard's severity colours (critical, high, medium, low, healthy).
 * The label always says it in words as well, so severity is never communicated by colour alone.
 */
export default function SeverityBadge({ severity }: Props) {
  const label = severity === 'healthy' ? 'Healthy' : severityLabel[severity];
  const chip = severity === 'healthy' ? healthy : severityTone[severity].chip;
  return <span className={`inline-flex items-center whitespace-nowrap rounded-md px-1.5 py-0.5 text-[10.5px] font-semibold ${chip}`}>{label}</span>;
}
