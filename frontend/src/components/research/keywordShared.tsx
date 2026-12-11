/** The pieces the keyword views share: how figures read, and the two things one does with a phrase. */
import { Link } from 'react-router-dom';
import { Check, PenLine, Plus } from 'lucide-react';
import { DeltaChip } from '../dashboard/Panel';

export const formatPosition = (position: number) => position.toFixed(1);
export const formatCtr = (ctr: number) => `${(ctr * 100).toFixed(1)}%`;

/** "2026-11-01" as the day it names, in the reader's own format. */
export function formatDate(date: string): string {
  const parsed = new Date(`${date}T00:00:00`);
  return Number.isNaN(parsed.getTime()) ? date : parsed.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

/** A change in position. A smaller number is higher up, so going down in number reads as "Up". */
export function PositionChange({ now, before }: { now: number; before: number | null }) {
  if (before === null) return null;
  const places = Math.round((before - now) * 10) / 10;
  return <DeltaChip delta={places} text={Math.abs(places).toFixed(1)} />;
}

const action =
  'inline-flex h-7 cursor-pointer items-center gap-1 whitespace-nowrap rounded-md border border-surface-200 bg-surface-0 px-2 text-[11.5px] font-semibold text-surface-800 hover:bg-surface-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 disabled:cursor-default disabled:text-surface-400 disabled:hover:bg-surface-0';
export const actionClass = action;

/** Opens the content studio on a new blog post with the phrase filled in. */
export function WriteLink({ keyword }: { keyword: string }) {
  return (
    <Link to={`/content-studio?new=blog&keyword=${encodeURIComponent(keyword)}`} className={action} aria-label={`Write about ${keyword}`}>
      <PenLine size={12} aria-hidden="true" />
      Write
    </Link>
  );
}

export function TrackButton({ keyword, tracked, onTrack }: { keyword: string; tracked: boolean; onTrack: () => void }) {
  const Icon = tracked ? Check : Plus;
  return (
    <button type="button" className={action} disabled={tracked} onClick={onTrack} aria-label={tracked ? `${keyword} is tracked` : `Track ${keyword}`}>
      <Icon size={12} aria-hidden="true" />
      {tracked ? 'Tracked' : 'Track'}
    </button>
  );
}
