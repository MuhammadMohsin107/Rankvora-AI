import { useState } from 'react';
import type { Severity } from '../../data/dashboard/dashboard.types';
import { scoreToStatus } from '../../data/pillarMeta';
import { fetchAnalysis, type AnalysisListItem, type AnalysisSummary } from '../../data/reports.repository';
import Panel, { DeltaChip } from '../dashboard/Panel';
import ScoreGauge, { ScoreBandLegend } from '../dashboard/ScoreGauge';
import { countBySeverity, severityOrder, severityTone, statusBadgeTone } from '../dashboard/scoreTone';
import Badge from '../polaris/Badge';
import Button from '../polaris/Button';
import { SelectField } from '../polaris/fields';
import Donut from '../ui/Donut';
import Tabs from '../ui/Tabs';
import ExportCsvButton from './ExportCsvButton';
import { analysisLabel, areaName, formatReportDate, pillarName, scoreText } from './format';
import { SummaryDocument } from './PrintDocuments';
import PrintReport from './PrintReport';
import { IssueList, ReportError, ReportSkeleton, TableScroll } from './ReportParts';
import { useLoad } from './useLoad';

function StatusBadge({ score }: { score: number | null }) {
  if (score === null) return <Badge tone={statusBadgeTone['not-measured']}>Not measured</Badge>;
  const { status, statusLabel } = scoreToStatus(score);
  return <Badge tone={statusBadgeTone[status]}>{statusLabel}</Badge>;
}

function ScoreTable({ summary }: { summary: AnalysisSummary }) {
  return (
    // Beside the score the card sets the height; stacked under it, the table sets its own.
    <TableScroll label="Scores by pillar and area" className="mb-3 mt-2 max-h-[22rem] min-h-0 flex-1 @4xl:max-h-none">
      <table className="w-full text-left text-[12px]">
        <thead>
          <tr className="whitespace-nowrap border-b border-surface-200 text-[11px] text-surface-500">
            <th scope="col" className="py-1.5 pr-2 font-medium">Pillar or area</th>
            <th scope="col" className="py-1.5 pr-2 text-right font-medium">Score</th>
            <th scope="col" className="py-1.5 pr-2 text-right font-medium">Healthy</th>
            <th scope="col" className="py-1.5 font-medium">Status</th>
          </tr>
        </thead>
        <tbody className="tabular-nums">
          {summary.pillars.flatMap((pillar) => [
            <tr key={pillar.pillar} className="border-b border-surface-200/60 bg-surface-50 font-semibold text-surface-950">
              <th scope="row" className="py-1.5 pr-2 pl-1.5 text-left font-semibold">{pillarName(pillar.pillar)}</th>
              <td className="py-1.5 pr-2 text-right">{pillar.score ?? '—'}</td>
              <td className="whitespace-nowrap py-1.5 pr-2 text-right font-normal text-surface-600">
                {pillar.checksTotal === null ? '—' : `${(pillar.checksPassed ?? 0).toLocaleString()} of ${pillar.checksTotal.toLocaleString()}`}
              </td>
              <td className="py-1.5"><StatusBadge score={pillar.score} /></td>
            </tr>,
            ...pillar.areas.map((area) => (
              <tr key={`${pillar.pillar}/${area.subPillar}`} className="border-b border-surface-200/60 text-surface-800">
                <th scope="row" className="py-1.5 pr-2 pl-4 text-left font-normal">
                  {areaName(pillar.pillar, area.subPillar)}
                  {area.unavailableReason && <span className="block text-[10.5px] text-surface-500">{area.unavailableReason}</span>}
                </th>
                <td className="py-1.5 pr-2 text-right">{area.score ?? '—'}</td>
                <td className="whitespace-nowrap py-1.5 pr-2 text-right text-surface-600">
                  {area.analyzed === null ? '—' : `${(area.healthy ?? 0).toLocaleString()} of ${area.analyzed.toLocaleString()}`}
                </td>
                <td className="py-1.5"><StatusBadge score={area.score} /></td>
              </tr>
            )),
          ])}
          {summary.pillars.length === 0 && (
            <tr><td colSpan={4} className="py-6 text-center text-surface-500">This analysis recorded no scores.</td></tr>
          )}
        </tbody>
      </table>
    </TableScroll>
  );
}

function Issues({ summary }: { summary: AnalysisSummary }) {
  const [severity, setSeverity] = useState<'all' | Severity>('all');
  const counts = countBySeverity(summary.issues);
  const shown = severity === 'all' ? summary.issues : summary.issues.filter((issue) => issue.severity === severity);

  return (
    <Panel title="Issues found" subtitle="What this analysis recorded. Area links open the area as it is now.">
      <div className="flex flex-col gap-3 px-4 pb-3 pt-3">
        <Donut
          label="Issues by severity"
          size={96}
          stroke={12}
          center={summary.issues.length.toLocaleString()}
          sub="found"
          segments={severityOrder.map((key) => ({ label: severityTone[key].label, value: counts[key], color: severityTone[key].color }))}
          onSelect={(segment) => setSeverity(severityOrder.find((key) => severityTone[key].label === segment.label) ?? 'all')}
        />
        <div>
          <Tabs<'all' | Severity>
            label="Filter issues by severity"
            tabs={[
              { id: 'all', label: 'All', count: summary.issues.length },
              ...severityOrder.map((key) => ({ id: key, label: severityTone[key].label, count: counts[key] })),
            ]}
            active={severity}
            onChange={setSeverity}
          />
        </div>
        <IssueList
          key={severity}
          issues={shown}
          empty={summary.issues.length === 0 ? 'This analysis found no issues.' : 'No issues of this severity.'}
        />
      </div>
    </Panel>
  );
}

/** One past analysis: its score, its pillars and areas, and what it found. */
export default function AnalysisSummaryView({
  analyses,
  selectedId,
  storeName,
  onSelect,
  onShowLatest,
}: {
  analyses: AnalysisListItem[];
  selectedId: number;
  storeName: string;
  onSelect: (id: number) => void;
  onShowLatest: () => void;
}) {
  const { data, error, loading, reload } = useLoad(String(selectedId), () => fetchAnalysis(selectedId));

  // The one being read may be older than the newest the list offers; it is still named here.
  const options = analyses.map((analysis) => String(analysis.id));
  const labelOf = (id: string) => {
    const known = analyses.find((analysis) => String(analysis.id) === id) ?? (data && String(data.id) === id ? data : null);
    return known ? analysisLabel(known) : 'The analysis in this link';
  };

  const status = data && data.overallScore !== null ? scoreToStatus(data.overallScore).status : 'not-measured';
  const delta = data && data.overallScore !== null && data.previous?.overallScore != null
    ? data.overallScore - data.previous.overallScore
    : null;

  return (
    <div className="space-y-3">
      <Panel title="Analysis summary" subtitle="Open any past analysis of your store.">
        <div className="flex flex-col gap-2.5 px-4 pb-3.5 pt-3 @2xl:flex-row @2xl:items-end @2xl:justify-between">
          <div className="min-w-0 @2xl:w-80">
            <SelectField
              label="Analysis"
              value={String(selectedId)}
              options={options}
              optionLabel={labelOf}
              onChange={(value) => onSelect(Number(value))}
            />
          </div>
          {data && (
            <div className="flex flex-wrap items-center gap-2">
              <ExportCsvButton auditId={data.id} />
              <PrintReport
                key={data.id}
                title={`Rankvora AI report, ${formatReportDate(data.runAt)}`}
                filename={`rankvora-ai-report-${data.runAt.slice(0, 10)}.html`}
              >
                <SummaryDocument store={storeName} summary={data} />
              </PrintReport>
            </div>
          )}
        </div>
      </Panel>

      {loading && !data && <ReportSkeleton label="Loading the analysis" />}
      {error && (
        <ReportError heading="This analysis could not be opened" error={error} onRetry={reload}>
          {analyses.length > 0 && analyses[0].id !== selectedId && (
            <Button variant="secondary" onClick={onShowLatest}>Open the latest analysis</Button>
          )}
        </ReportError>
      )}

      {data && (
        <>
          {/* One height for both: the long table scrolls inside its card beside the score. */}
          <div className="grid grid-cols-1 gap-3 @4xl:min-h-[28rem] @4xl:grid-cols-3">
            <Panel title="Overall score" subtitle={formatReportDate(data.runAt)}>
              <div className="flex flex-1 flex-col items-center justify-center gap-2 px-4 pb-4 pt-3">
                <ScoreGauge score={data.overallScore ?? 0} status={status} measured={data.overallScore !== null} />
                <ScoreBandLegend />
                <p className="text-center text-[11.5px] text-surface-600">
                  {data.previous
                    ? `Previous analysis, ${formatReportDate(data.previous.runAt)}: ${scoreText(data.previous.overallScore)}`
                    : 'No earlier analysis to compare with.'}
                </p>
                {delta !== null && <DeltaChip delta={delta} text={`${Math.abs(delta)} points`} />}
              </div>
            </Panel>
            <div className="relative min-w-0 @4xl:col-span-2">
              <Panel title="Pillars and areas" subtitle="Each score as this analysis measured it." className="@4xl:absolute @4xl:inset-0">
                <ScoreTable summary={data} />
              </Panel>
            </div>
          </div>
          <Issues key={data.id} summary={data} />
        </>
      )}
    </div>
  );
}
