import { useEffect, useState } from 'react';
import { Check } from 'lucide-react';
import { searchResources, type ResourceHit, type ResourceType } from '../../data/contentStudio.repository';
import { SearchField } from '../polaris/fields';
import { useLoad } from '../reports/useLoad';

/** Finds a product or collection in the store by name. */
export default function ResourcePicker({
  type,
  label,
  selected = [],
  onPick,
}: {
  type: ResourceType;
  label: string;
  /** Ids already chosen, ticked in the list. */
  selected?: string[];
  onPick: (hit: ResourceHit) => void;
}) {
  const [text, setText] = useState('');
  const [search, setSearch] = useState('');

  // One request when the typing pauses, not one per letter.
  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(text.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [text]);

  const results = useLoad(`resources:${type}:${search}`, () => searchResources(type, search));

  return (
    <div className="flex flex-col gap-1.5">
      <SearchField label={label} placeholder={label} value={text} onChange={setText} />
      {results.error ? (
        <p role="alert" className="text-[12px] text-critical-700">{results.error.message}</p>
      ) : results.loading && !results.data ? (
        <p className="text-[12px] text-surface-500" role="status">Searching your store…</p>
      ) : (results.data?.length ?? 0) === 0 ? (
        <p className="text-[12px] text-surface-500">No {type} found.</p>
      ) : (
        <ul className="max-h-48 overflow-y-auto rounded-lg border border-surface-200">
          {results.data!.map((hit) => {
            const chosen = selected.includes(hit.id);
            return (
              <li key={hit.id} className="border-b border-surface-100 last:border-0">
                <button
                  type="button"
                  aria-pressed={chosen}
                  onClick={() => onPick(hit)}
                  className="flex w-full cursor-pointer items-center gap-2 px-2.5 py-1.5 text-left text-[12px] text-surface-800 hover:bg-surface-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-500"
                >
                  <span className="min-w-0 flex-1 truncate">{hit.title}</span>
                  {hit.status && hit.status !== 'ACTIVE' && <span className="text-[10.5px] text-surface-500">{hit.status.toLowerCase()}</span>}
                  {chosen && <Check size={13} className="flex-shrink-0 text-success-700" aria-hidden="true" />}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
