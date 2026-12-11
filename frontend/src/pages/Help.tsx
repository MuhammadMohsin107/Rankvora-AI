import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ChevronRight, SearchX } from 'lucide-react';
import Panel from '../components/dashboard/Panel';
import EmptyState from '../components/layout/EmptyState';
import AppPage from '../components/polaris/AppPage';
import Button from '../components/polaris/Button';
import { SearchField } from '../components/polaris/fields';
import Tabs from '../components/ui/Tabs';
import { searchHelp, type HelpGuide } from '../data/help';

const label = 'text-[11px] font-semibold text-surface-500';
const list = 'mt-1 space-y-1 pl-5 text-[12px] leading-[1.55] text-surface-700';

function Guide({ guide, open }: { guide: HelpGuide; open: boolean }) {
  return (
    <details id={`guide-${guide.id}`} open={open} className="group border-t border-surface-200/60 first:border-t-0">
      <summary className="flex cursor-pointer list-none items-start gap-2 px-4 py-2.5 hover:bg-surface-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-500 [&::-webkit-details-marker]:hidden">
        <ChevronRight size={14} className="mt-0.5 flex-shrink-0 text-surface-400 transition-transform group-open:rotate-90" aria-hidden="true" />
        <span className="min-w-0">
          <span className="block text-[12px] font-semibold text-surface-950">{guide.title}</span>
          <span className="block text-[11.5px] leading-snug text-surface-500">{guide.summary}</span>
        </span>
      </summary>
      <div className="space-y-3 px-4 pb-4 pl-10 pt-1">
        {guide.needs.length > 0 && (
          <div>
            <h3 className={label}>Before you start</h3>
            <ul className={`${list} list-disc`}>{guide.needs.map((need) => <li key={need}>{need}</li>)}</ul>
          </div>
        )}
        <div>
          <h3 className={label}>Steps</h3>
          <ol className={`${list} list-decimal`}>{guide.steps.map((step) => <li key={step}>{step}</li>)}</ol>
        </div>
        {guide.notes && (
          <div>
            <h3 className={label}>Good to know</h3>
            <ul className={`${list} list-disc`}>{guide.notes.map((note) => <li key={note}>{note}</li>)}</ul>
          </div>
        )}
        {guide.link && <Button variant="secondary" to={guide.link.to}>{guide.link.label}</Button>}
      </div>
    </details>
  );
}

/** How-to guides for the app's tools. `/help?guide=<id>` opens one of them. */
export default function Help() {
  const [params] = useSearchParams();
  const target = params.get('guide');
  const [query, setQuery] = useState('');
  const [chosen, setChosen] = useState('all');

  const found = searchHelp(query);
  const section = found.some((entry) => entry.id === chosen) ? chosen : 'all';
  const shown = section === 'all' ? found : found.filter((entry) => entry.id === section);
  const total = found.reduce((sum, entry) => sum + entry.guides.length, 0);

  useEffect(() => {
    if (target) document.getElementById(`guide-${target}`)?.scrollIntoView?.({ block: 'start' });
  }, [target]);

  return (
    <AppPage heading="Help" description="Short guides for each part of Rankvora AI.">
      <div><SearchField label="Search the guides" placeholder="Search the guides" value={query} onChange={setQuery} /></div>
      {total > 0 && (
        <div>
          <Tabs
            label="Filter guides by topic"
            active={section}
            onChange={setChosen}
            tabs={[{ id: 'all', label: 'All', count: total }, ...found.map((entry) => ({ id: entry.id, label: entry.title, count: entry.guides.length }))]}
          />
        </div>
      )}
      <p className="sr-only" role="status">{query.trim() ? `${total} ${total === 1 ? 'guide matches' : 'guides match'}` : ''}</p>
      {total === 0 && (
        <EmptyState
          icon={SearchX}
          title="No guide matches"
          action={<Button variant="secondary" onClick={() => { setQuery(''); setChosen('all'); }}>Show all guides</Button>}
        >
          {`Nothing mentions “${query.trim()}”. Try fewer or different words.`}
        </EmptyState>
      )}
      {/* Two topics to a row where there is room; a topic left on its own takes the whole row. */}
      <div className="grid gap-3 @4xl:grid-cols-2">
        {shown.map((entry) => (
          <Panel key={entry.id} title={entry.title} className="@4xl:last:odd:col-span-2">
            <div className="mt-2.5 border-t border-surface-200/70">
              {entry.guides.map((guide) => <Guide key={guide.id} guide={guide} open={guide.id === target || total === 1} />)}
            </div>
          </Panel>
        ))}
      </div>
      {total > 0 && <p className="text-[11.5px] leading-snug text-surface-500">Names in quotation marks are the buttons and headings as they appear on screen.</p>}
    </AppPage>
  );
}
