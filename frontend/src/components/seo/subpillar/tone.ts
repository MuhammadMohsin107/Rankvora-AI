// Shared class names for the area detail pages.
//
// The Dashboard is the design system: the card, the score colours and the severity colours are its own
// (components/dashboard/scoreTone.ts). What is here is only the type the pages repeat.

import { cardClass } from '../../dashboard/scoreTone';
import { scoreToStatus } from '../../../data/pillarMeta';

/** The Dashboard's card, for a card that is not drawn by Panel. */
export const card = cardClass;

/** Title of such a card — the same as Panel's own. */
export const cardTitle = 'text-[13px] font-semibold tracking-[-0.01em] text-surface-950';

/** A small heading inside a card or a side panel. */
export const sectionTitle = 'text-[12px] font-semibold text-surface-900';

/** The name of a value: "Current value", "Found on". */
export const fieldLabel = 'text-[11px] font-medium text-surface-500';

export const statusFromScore = (score: number) => scoreToStatus(score).statusLabel;
