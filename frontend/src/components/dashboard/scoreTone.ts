import { AlertCircle, AlertTriangle, Info, Target, type LucideIcon } from 'lucide-react';
import type { ScoreStatus, Severity } from '../../data/dashboard/dashboard.types';
import type { BadgeTone } from '../polaris/Badge';

/** Score thresholds shared across the dashboard. */
export const SCORE_TARGET = 90; // "Excellent" threshold, shown as a target marker on bars

export function statusFromScore(score: number): ScoreStatus {
  if (score >= SCORE_TARGET) return 'excellent';
  if (score >= 75) return 'good';
  if (score >= 50) return 'needs-work';
  return 'critical';
}

/** What a score's status looks like as a Polaris badge. An unmeasured pillar is neutral on purpose. */
export const statusBadgeTone: Record<ScoreStatus, BadgeTone> = {
  excellent: 'success',
  good: 'success',
  'needs-work': 'attention',
  critical: 'critical',
  'not-measured': 'neutral',
};

export interface Tone {
  /** Small pill/badge styling. */
  badge: string;
  /** Filled bar / dot color. */
  bar: string;
  /** Plain text tint. */
  text: string;
  /** Hex used inside SVG rings. */
  hex: string;
}

// Full class strings so Tailwind can see them at build time.
export const statusTone: Record<ScoreStatus, Tone> = {
  excellent: {
    badge: 'bg-viz-excellent/10 text-viz-excellent-ink ring-1 ring-inset ring-viz-excellent/25',
    bar: 'bg-viz-excellent',
    text: 'text-viz-excellent-ink',
    hex: 'var(--c-viz-excellent)',
  },
  good: {
    badge: 'bg-viz-good/10 text-viz-good-ink ring-1 ring-inset ring-viz-good/25',
    bar: 'bg-viz-good',
    text: 'text-viz-good-ink',
    hex: 'var(--c-viz-good)',
  },
  'needs-work': {
    badge: 'bg-viz-high/10 text-viz-high-ink ring-1 ring-inset ring-viz-high/25',
    bar: 'bg-viz-high',
    text: 'text-viz-high-ink',
    hex: 'var(--c-viz-high)',
  },
  critical: {
    badge: 'bg-viz-critical/10 text-viz-critical-ink ring-1 ring-inset ring-viz-critical/25',
    bar: 'bg-viz-critical',
    text: 'text-viz-critical-ink',
    hex: 'var(--c-viz-critical)',
  },
  // Neutral on purpose: an unmeasured store is not failing, so it must not borrow the
  // critical/warning palette that would read as a bad result.
  'not-measured': {
    badge: 'bg-surface-100 text-surface-600 ring-1 ring-inset ring-surface-200',
    bar: 'bg-surface-300',
    text: 'text-surface-600',
    hex: 'var(--c-surface-300)',
  },
};

/**
 * Shared card shell used by every dashboard section.
 *
 * `bg-surface-0` rather than `bg-white`, for the same reason tone.ts's `card` changed: the sheet
 * has to invert with the theme or it ends up holding near-white text on white. The shadow moves
 * to the `--c-shadow-*` tokens, which exist because — as index.css puts it — shadows "read as
 * depth on light and as noise on dark"; the old literals were tuned for a white ground only.
 */
export const cardClass =
  'rounded-xl border border-surface-200 bg-surface-0 shadow-[0_1px_2px_var(--c-shadow-sm)]';

/**
 * Hairline for rules INSIDE a card. `surface-100` is the obvious choice and is nearly invisible in
 * dark mode, where it sits two shades off the card itself (#191a1d on #17171a); 200 at reduced
 * opacity reads as a quiet rule in both themes.
 */
export const hairline = 'border-surface-200/70';

export const severityOrder: Severity[] = ['critical', 'high', 'medium', 'low'];

/** How many of `items` carry each severity — every severity is present in the result, zero included.
 * The one count the Winning moves list and the Products moves panel share. */
export function countBySeverity(items: { severity: Severity }[]): Record<Severity, number> {
  const counts: Record<Severity, number> = { critical: 0, high: 0, medium: 0, low: 0 };
  for (const item of items) counts[item.severity] += 1;
  return counts;
}

export interface SeverityTone {
  label: string;
  icon: LucideIcon;
  /** Small pill carrying the severity word. */
  chip: string;
  /** Icon tile beside an issue row. */
  tile: string;
  /** Solid fill for dots and the row's accent edge. */
  dot: string;
  /** The same fill as a CSS value, for SVG marks. */
  color: string;
}

/** One severity palette for the issue list and the action list, so the two cannot disagree. */
export const severityTone: Record<Severity, SeverityTone> = {
  critical: {
    label: 'Critical',
    icon: AlertCircle,
    chip: 'bg-viz-critical/10 text-viz-critical-ink ring-1 ring-inset ring-viz-critical/25',
    tile: 'bg-viz-critical/10 text-viz-critical-ink ring-1 ring-inset ring-viz-critical/20',
    dot: 'bg-viz-critical',
    color: 'var(--c-viz-critical)',
  },
  high: {
    label: 'High',
    icon: AlertTriangle,
    chip: 'bg-viz-high/10 text-viz-high-ink ring-1 ring-inset ring-viz-high/25',
    tile: 'bg-viz-high/10 text-viz-high-ink ring-1 ring-inset ring-viz-high/20',
    dot: 'bg-viz-high',
    color: 'var(--c-viz-high)',
  },
  medium: {
    label: 'Medium',
    icon: Target,
    chip: 'bg-viz-medium/15 text-viz-medium-ink ring-1 ring-inset ring-viz-medium/30',
    tile: 'bg-viz-medium/15 text-viz-medium-ink ring-1 ring-inset ring-viz-medium/25',
    dot: 'bg-viz-medium',
    color: 'var(--c-viz-medium)',
  },
  low: {
    label: 'Low',
    icon: Info,
    chip: 'bg-viz-low/10 text-viz-low-ink ring-1 ring-inset ring-viz-low/25',
    tile: 'bg-viz-low/10 text-viz-low-ink ring-1 ring-inset ring-viz-low/20',
    dot: 'bg-viz-low',
    color: 'var(--c-viz-low)',
  },
};

/** Re-exported from the canonical definition in data/pillarMeta.ts so this module's existing
 * importers keep working while there is only one map to maintain. */
export { pillarRoutes } from '../../data/pillarMeta';
