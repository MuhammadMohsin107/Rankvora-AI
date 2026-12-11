import { useState } from 'react';
import { GitCompareArrows } from 'lucide-react';
import { fetchComparison, type AnalysisComparison, type AnalysisListItem, type ScoreChange } from '../../data/reports.repository';
import Panel, { DeltaChip } from '../dashboard/Panel';
import { cardClass } from '../dashboard/scoreTone';
import EmptyState from '../layout/EmptyState';
import { SelectField } from '../polaris/fields';
import Tabs from '../ui/Tabs';
import ExportCsvButton from './ExportCsvButton';
import { analysisLabel, areaName, formatReportDate, pillarName, scoreText } from './format';
import { ComparisonDocument } from './PrintDocuments';
import PrintReport from './PrintReport';
import { IssueList, ReportError, ReportSkeleton, TableScroll } from './ReportParts';
import { useLoad } from './useLoad';

function Change({ change }: { change: ScoreChange }) {
  if (change.delta === null) return <span className="text-surface-400" aria-label="No change to report">—</span>;
  return <DeltaChip delta={change.delta} text={String(Math.abs(change.delta))} />;
}

function Overall({ comparison }: { comparison: AnalysisComparison }) {
  const { previous, current, overall } = comparison;
  const cards = [
    { title: 'Earlier', date: previous ? formatReportDate(previous.runAt) : '', score: overall.previous },
    { title: 'Later', date: formatReportDate(current.runAt), score: overall.current },
  ];
  return (
    <div className="grid grid-cols-1 gap-3 @md:grid-cols-3">
      {cards.map((card) => (
        <div key={card.title} className={`${cardClass} p-3.5`}>
          <p className="text-[11.5px] font-medium text-surface-500">{card.title} · {card.date}</p>
          <p className={`mt-1.5 font-semibold tabular-nums tracking-[-0.02em] text-surface-950 ${card.score === null ? 'text-[14px]' : 'text-[22px] leading-none'}`}>
            {scoreText(card.score)}
          </p>
        </div>
      ))}
      <div className={`${cardClass} p-3.5`}>
        <p className="text-[11.5px] font-medium text-surface-500">Change in overall score</p>
        <div className="mt-2">
          {overall.delta === null
            ? <p className="text-[12px] text-surface-600">Not comparable: one of the two was not measured.</p>
            : <DeltaChip delta={overall.delta} text={`${Math.abs(overall.delta)} points`} />}
        </div>
      </div>
    </div>
  );
}

function AreaChanges({ comparison }: { comparison: AnalysisComparison }) {
  return (
    <Panel title="By pillar and area" subtitle="A dash means one of the two analyses did not measure it.">
      <TableScroll label="Scores by pillar and area" className="mb-3 mt-2 max-h-[22rem]">
        <table className="w-full text-left text-[12px]">
          <thead>
            <tr className="whitespace-nowrap border-b border-surface-200 text-[11px] text-surface-500">
              <th scope="col" className="py-1.5 pr-2 font-medium">Pillar or area</th>
              <th scope="col" className="py-1.5 pr-2 text-right font-medium">Earlier</th>
              <th scope="col" className="py-1.5 pr-2 text-right font-medium">Later</th>
              <th scope="col" className="py-1.5 text-right font-medium">Change</th>
            </tr>
          </thead>
          <tbody className="tabular-nums">
            {comparison.pillars.flatMap((pillar) => [
              <tr key={pillar.pillar} className="border-b border-surface-200/60 bg-surface-50 font-semibold text-surface-950">
                <th scope="row" className="py-1.5 pr-2 pl-1.5 text-left font-semibold">{pillarName(pillar.pillar)}</th>
                <td className="py-1.5 pr-2 text-right">{pillar.previous ?? '—'}</td>
                <td className="py-1.5 pr-2 text-right">{pillar.current ?? '—'}</td>
                <td className="whitespace-nowrap py-1.5 text-right"><Change change={pillar} /></td>
              </tr>,
              ...pillar.areas.map((area) => (
                <tr key={`${pillar.pillar}/${area.subPillar}`} className="border-b border-surface-200/60 text-surface-800">
                  <th scope="row" className="py-1.5 pr-2 pl-4 text-left font-normal">{areaName(pillar.pillar, area.subPillar)}</th>
                  <td className="py-1.5 pr-2 text-right">{area.previous ?? '—'}</td>
                  <td className="py-1.5 pr-2 text-right">{area.current ?? '—'}</td>
                  <td className="whitespace-nowrap py-1.5 text-right"><Change change={area} /></td>
                </tr>
              )),
            ])}
          </tbody>
        </table>
      </TableScroll>
    </Panel>
  );
}

type IssueView = 'appeared' | 'gone' | 'notRechecked';

function IssueChanges({ comparison }: { comparison: AnalysisComparison }) {
  const [view, setView] = useState<IssueView>('appeared');
  const { appeared, gone, notRechecked, continuing } = comparison.issues;

  return (
    <Panel
      title="Issues"
      subtitle={`${continuing.toLocaleString()} ${continuing === 1 ? 'issue is' : 'issues are'} in both analyses.`}
    >
      <div className="flex flex-col gap-2 px-4 pb-3 pt-3">
        <div>
          <Tabs<IssueView>
            label="Which issues changed"
            tabs={[
              { id: 'appeared', label: 'New', count: appeared.length },
              { id: 'gone', label: 'Gone', count: gone.length },
              { id: 'notRechecked', label: 'Not rechecked', count: notRechecked.length },
            ]}
            active={view}
            onChange={setView}
          />
        </div>
        {view === 'appeared' && (
          <IssueList
            key="appeared"
            issues={appeared}
            empty="No new issues in the later analysis."
            note={(issue) => (issue.firstCheck ? 'The earlier analysis did not check this area.' : null)}
          />
        )}
        {view === 'gone' && (
          <>
            {gone.length > 0 && <p className="text-[11.5px] text-surface-600">Their status is the one recorded on the earlier analysis.</p>}
            <IssueList key="gone" issues={gone} empty="No issues went away between the two." />
          </>
        )}
        {view === 'notRechecked' && (
          <>
            {notRechecked.length > 0 && (
              <p className="text-[11.5px] text-surface-600">
                The later analysis could not read these areas, so whether these are fixed is not known. Their status is the one recorded on the
                earlier analysis.
              </p>
            )}
            <IssueList key="notRechecked" issues={notRechecked} empty="The later analysis rechecked everything the earlier one found." />
          </>
        )}
      </div>
    </Panel>
  );
}

/** Two analyses side by side: overall, each pillar and area, and which issues came and went. */
export default function AnalysisComparisonView({
  analyses,
  fromId,
  toId,
  storeName,
  onChange,
}: {
  /** Newest first. At least two. */
  analyses: AnalysisListItem[];
  fromId: number;
  toId: number;
  storeName: string;
  onChange: (fromId: number, toId: number) => void;
}) {
  const same = fromId === toId;
  const { data, error, loading, reload } = useLoad(same ? null : `${fromId}:${toId}`, () => fetchComparison(toId, fromId));

  const options = analyses.map((analysis) => String(analysis.id));
  const labelOf = (id: string) => {
    const found = analyses.find((analysis) => String(analysis.id) === id);
    return found ? analysisLabel(found) : 'The analysis in this link';
  };

  /** Keeps "earlier" earlier, whichever way round the two are picked. */
  const pick = (from: number, to: number) => {
    const position = (id: number) => analyses.findIndex((analysis) => analysis.id === id);
    const reversed = position(from) !== -1 && position(to) !== -1 && position(from) < position(to);
    if (reversed) onChange(to, from);
    else onChange(from, to);
  };

  return (
    <div className="space-y-3">
      <Panel title="Compare two analyses" subtitle="What changed between them.">
        <div className="flex flex-col gap-2.5 px-4 pb-3.5 pt-3 @3xl:flex-row @3xl:items-end">
          <div className="grid min-w-0 flex-1 grid-cols-1 gap-2.5 @md:grid-cols-2">
            <SelectField label="Earlier analysis" value={String(fromId)} options={options} optionLabel={labelOf} onChange={(value) => pick(Number(value), toId)} />
            <SelectField label="Later analysis" value={String(toId)} options={options} optionLabel={labelOf} onChange={(value) => pick(fromId, Number(value))} />
          </div>
          {data?.previous && (
            <div className="flex flex-wrap items-center gap-2">
              <ExportCsvButton auditId={data.current.id} previousId={data.previous.id} />
              <PrintReport
                key={`${data.previous.id}:${data.current.id}`}
                title={`Rankvora AI comparison, ${formatReportDate(data.previous.runAt)} to ${formatReportDate(data.current.runAt)}`}
                filename={`rankvora-ai-comparison-${data.previous.runAt.slice(0, 10)}-to-${data.current.runAt.slice(0, 10)}.html`}
              >
                <ComparisonDocument store={storeName} comparison={data} />
              </PrintReport>
            </div>
          )}
        </div>
      </Panel>

      {same && <EmptyState icon={GitCompareArrows} title="Pick two different analyses to compare." />}
      {loading && !data && <ReportSkeleton label="Comparing the analyses" />}
      {error && <ReportError heading="These analyses could not be compared" error={error} onRetry={reload} />}

      {data && (
        <>
          <Overall comparison={data} />
          <AreaChanges comparison={data} />
          <IssueChanges key={`${data.previous?.id}:${data.current.id}`} comparison={data} />
        </>
      )}
    </div>
  );
}
