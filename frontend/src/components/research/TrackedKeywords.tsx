import { useState, type KeyboardEvent } from 'react';
import { LineChart, Plus, Trash2 } from 'lucide-react';
import type { TrackedKeyword, TrackedReport } from '../../data/keywords.repository';
import Panel from '../dashboard/Panel';
import Sparkline from '../dashboard/Sparkline';
import Button from '../polaris/Button';
import { TextField } from '../polaris/fields';
import PositionChart from './PositionChart';
import { PositionChange, WriteLink, actionClass, formatCtr, formatPosition } from './keywordShared';

const SOURCE: Record<TrackedKeyword['source'], string> = {
  manual: 'Added by you',
  setup: 'From your setup',
  'search-console': 'From search queries',
  idea: 'From an AI idea',
};

/** The merchant's own list, with each phrase's measured position. */
export default function TrackedKeywords({
  report,
  busy,
  onAdd,
  onRemove,
}: {
  report: TrackedReport;
  busy: boolean;
  /** Resolves true when the phrase was added. */
  onAdd: (keyword: string, source: TrackedKeyword['source']) => Promise<boolean>;
  onRemove: (item: TrackedKeyword) => void;
}) {
  const [text, setText] = useState('');
  const [selected, setSelected] = useState<string | null>(null);
  const ready = report.console.state === 'ready';
  const full = report.keywords.length >= report.limit;
  const chosen = report.keywords.find((item) => item.keyword === selected) ?? null;

  const add = async () => {
    const keyword = text.trim();
    if (!keyword || busy) return;
    if (await onAdd(keyword, 'manual')) setText('');
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      void add();
    }
  };

  return (
    <div className="flex flex-col gap-3">
      <Panel title="Tracked keywords" subtitle={`${report.keywords.length} of ${report.limit}. Positions come from your Search Console, for the period chosen above.`}>
        <div className="flex flex-wrap items-end gap-2 px-4 pt-3">
          <div role="presentation" className="min-w-0 flex-1 basis-56" onKeyDown={onKeyDown}>
            <TextField
              label="Add a keyword"
              value={text}
              onChange={(value) => setText(value.slice(0, 80))}
              disabled={full}
              details={full ? 'The list is full. Remove a keyword to add another.' : undefined}
            />
          </div>
          <Button variant="secondary" loading={busy} disabled={full || !text.trim()} onClick={() => void add()}>Track keyword</Button>
        </div>

        {report.suggestions.length > 0 && !full && (
          <div className="flex flex-wrap items-center gap-1.5 px-4 pt-2 text-[11.5px] text-surface-500">
            From your setup:
            {report.suggestions.map((keyword) => (
              <button key={keyword} type="button" className={actionClass} onClick={() => void onAdd(keyword, 'setup')} aria-label={`Track ${keyword}`}>
                <Plus size={12} aria-hidden="true" />
                {keyword}
              </button>
            ))}
          </div>
        )}

        <div className="overflow-x-auto px-4 pb-3 pt-2">
          <table className="w-full text-left text-[12px]">
            <thead>
              <tr className="whitespace-nowrap border-b border-surface-200 text-[11px] text-surface-500">
                <th scope="col" className="py-1.5 pr-3 font-medium">Keyword</th>
                <th scope="col" className="py-1.5 pr-3 text-right font-medium">Position</th>
                <th scope="col" className="py-1.5 pr-3 text-right font-medium">Clicks</th>
                <th scope="col" className="py-1.5 pr-3 text-right font-medium">Impressions</th>
                <th scope="col" className="py-1.5 pr-3 text-right font-medium">CTR</th>
                <th scope="col" className="py-1.5 pr-3 font-medium">Trend</th>
                <th scope="col" className="py-1.5 font-medium"><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody>
              {report.keywords.map((item) => (
                <tr key={item.keyword} className="border-b border-surface-200/60 last:border-0">
                  <th scope="row" className="min-w-[10rem] py-2 pr-3 font-medium text-surface-950">
                    {item.keyword}
                    <span className="block text-[10.5px] font-normal text-surface-500">{SOURCE[item.source]}</span>
                  </th>
                  {item.current ? (
                    <>
                      <td className="whitespace-nowrap py-2 pr-3 text-right tabular-nums text-surface-900">
                        <span className="mr-1.5">{formatPosition(item.current.position)}</span>
                        <PositionChange now={item.current.position} before={item.previousPosition} />
                      </td>
                      <td className="py-2 pr-3 text-right tabular-nums text-surface-900">{item.current.clicks.toLocaleString()}</td>
                      <td className="py-2 pr-3 text-right tabular-nums text-surface-900">{item.current.impressions.toLocaleString()}</td>
                      <td className="py-2 pr-3 text-right tabular-nums text-surface-900">{formatCtr(item.current.ctr)}</td>
                      <td className="py-2 pr-3">
                        {/* Turned over, so that a line going up means a better position. */}
                        <Sparkline values={item.history.map((point) => -point.position)} color="var(--c-chart-line)" label={`Position trend of ${item.keyword}`} width={72} height={22} />
                      </td>
                    </>
                  ) : (
                    <td colSpan={5} className="py-2 pr-3 text-surface-500">{ready ? 'Not shown in this period' : 'No search data yet'}</td>
                  )}
                  <td className="py-1.5">
                    <div className="flex justify-end gap-1">
                      {ready && (
                        <button type="button" className={actionClass} aria-pressed={selected === item.keyword} onClick={() => setSelected((now) => (now === item.keyword ? null : item.keyword))} aria-label={`Position over time for ${item.keyword}`}>
                          <LineChart size={12} aria-hidden="true" />
                          History
                        </button>
                      )}
                      <WriteLink keyword={item.keyword} />
                      <button type="button" className={actionClass} disabled={busy} onClick={() => onRemove(item)} aria-label={`Stop tracking ${item.keyword}`}>
                        <Trash2 size={12} aria-hidden="true" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
              {report.keywords.length === 0 && (
                <tr><td colSpan={7} className="py-8 text-center text-surface-500">Nothing is tracked yet. Add a phrase you want to be found for.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </Panel>

      {chosen && report.console.startDate && report.console.endDate && (
        <Panel title={`Position over time: ${chosen.keyword}`}>
          <div className="px-4 pb-3.5 pt-2">
            <PositionChart key={chosen.keyword} keyword={chosen.keyword} history={chosen.history} startDate={report.console.startDate} endDate={report.console.endDate} />
          </div>
        </Panel>
      )}
    </div>
  );
}
