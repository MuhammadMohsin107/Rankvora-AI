import { LiveFixDialog } from './LiveFixDialog';

export interface FixItem { issueId: string; resourceIds?: string[] }

/**
 * The one confirmation step before a fix is saved. Drafts, saving and undo all go to the server; see LiveFixDialog.
 */
export function FixDialog({ items, onClose }: { items: FixItem[] | null; onClose: () => void }) {
  if (!items) return null;
  const key = items.map((i) => i.issueId + (i.resourceIds?.join(',') ?? 'all')).join('|');
  return <LiveFixDialog key={key} items={items} onClose={onClose} />;
}
