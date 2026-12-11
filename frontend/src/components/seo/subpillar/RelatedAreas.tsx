import { ArrowRight, Radar } from 'lucide-react';
import { Link } from 'react-router-dom';
import type { RelatedArea } from '../../../data/seo/subpillar.model';
import Panel from '../../dashboard/Panel';

/** The areas worth looking at next, as equal tiles. */
export default function RelatedAreas({ areas }: { areas: RelatedArea[] }) {
  if (areas.length === 0) return null;
  return (
    <Panel title="Related areas">
      <ul className="grid grid-cols-1 gap-2 px-4 pb-4 pt-3 @xl:grid-cols-3">
        {areas.map((area) => (
          <li key={area.href} className="grid min-w-0">
            <Link
              to={area.href}
              className="group flex min-w-0 items-center gap-2.5 rounded-lg border border-surface-200 px-2.5 py-2 transition-colors hover:border-surface-300 hover:bg-surface-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
            >
              <span className="flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-md bg-brand-50 text-brand-700" aria-hidden="true">
                <Radar size={14} />
              </span>
              <span className="min-w-0 flex-1 text-[12px] font-semibold text-surface-900 group-hover:text-brand-700">
                {area.label}
              </span>
              <ArrowRight
                size={13}
                className="flex-shrink-0 text-surface-400 transition-transform group-hover:translate-x-0.5 group-hover:text-brand-700 motion-reduce:transition-none"
                aria-hidden="true"
              />
            </Link>
          </li>
        ))}
      </ul>
    </Panel>
  );
}
