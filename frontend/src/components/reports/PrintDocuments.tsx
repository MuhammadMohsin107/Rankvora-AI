import type { AnalysisComparison, AnalysisSummary, ReportIssue } from '../../data/reports.repository';
import { severityTone } from '../dashboard/scoreTone';
import { STATUS_LABEL } from '../fix-center/model';
import { affectedText, areaName, changeText, formatReportDate, pillarName, scoreText } from './format';

// The bodies of the printed reports: every row, no paging, no colour that the paper has to carry.

function IssueTable({ issues, empty }: { issues: ReportIssue[]; empty: string }) {
  if (issues.length === 0) return <p className="muted">{empty}</p>;
  return (
    <table>
      <thead>
        <tr><th>Severity</th><th>Issue</th><th>Area</th><th>Affected</th><th>Status</th></tr>
      </thead>
      <tbody>
        {issues.map((issue) => (
          <tr key={issue.id}>
            <td>{severityTone[issue.severity]?.label ?? issue.severity}</td>
            <td>{issue.title}</td>
            <td>{pillarName(issue.pillar)}: {areaName(issue.pillar, issue.subPillar)}</td>
            <td>{affectedText(issue)}</td>
            <td>{STATUS_LABEL[issue.status]}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function SummaryDocument({ store, summary }: { store: string; summary: AnalysisSummary }) {
  return (
    <>
      {store && <p>{store}</p>}
      <p>Analysis of {formatReportDate(summary.runAt)}. Overall score: {scoreText(summary.overallScore)}.</p>
      <h2>Scores by pillar and area</h2>
      <table>
        <thead>
          <tr><th>Pillar or area</th><th className="num">Score</th></tr>
        </thead>
        <tbody>
          {summary.pillars.flatMap((pillar) => [
            <tr key={pillar.pillar} className="group">
              <td>{pillarName(pillar.pillar)}</td>
              <td className="num">{scoreText(pillar.score)}</td>
            </tr>,
            ...pillar.areas.map((area) => (
              <tr key={`${pillar.pillar}/${area.subPillar}`} className="area">
                <td>{areaName(pillar.pillar, area.subPillar)}</td>
                <td className="num">{scoreText(area.score)}</td>
              </tr>
            )),
          ])}
        </tbody>
      </table>
      <h2>Issues found ({summary.issues.length})</h2>
      <IssueTable issues={summary.issues} empty="This analysis found no issues." />
    </>
  );
}

export function ComparisonDocument({ store, comparison }: { store: string; comparison: AnalysisComparison }) {
  const { current, previous, overall, pillars, issues } = comparison;
  if (!previous) return null;
  return (
    <>
      {store && <p>{store}</p>}
      <p>Earlier analysis: {formatReportDate(previous.runAt)}. Later analysis: {formatReportDate(current.runAt)}.</p>
      <p>
        Overall score: {scoreText(overall.previous)} to {scoreText(overall.current)}
        {overall.delta === null ? '' : ` (${changeText(overall.delta)})`}.
      </p>
      <h2>Scores by pillar and area</h2>
      <table>
        <thead>
          <tr><th>Pillar or area</th><th className="num">Earlier</th><th className="num">Later</th><th className="num">Change</th></tr>
        </thead>
        <tbody>
          {pillars.flatMap((pillar) => [
            <tr key={pillar.pillar} className="group">
              <td>{pillarName(pillar.pillar)}</td>
              <td className="num">{scoreText(pillar.previous)}</td>
              <td className="num">{scoreText(pillar.current)}</td>
              <td className="num">{changeText(pillar.delta)}</td>
            </tr>,
            ...pillar.areas.map((area) => (
              <tr key={`${pillar.pillar}/${area.subPillar}`} className="area">
                <td>{areaName(pillar.pillar, area.subPillar)}</td>
                <td className="num">{scoreText(area.previous)}</td>
                <td className="num">{scoreText(area.current)}</td>
                <td className="num">{changeText(area.delta)}</td>
              </tr>
            )),
          ])}
        </tbody>
      </table>
      <h2>New issues ({issues.appeared.length})</h2>
      <IssueTable issues={issues.appeared} empty="No new issues." />
      <h2>Issues gone ({issues.gone.length})</h2>
      {issues.gone.length > 0 && <p className="muted">Their status is the one recorded on the earlier analysis.</p>}
      <IssueTable issues={issues.gone} empty="No issues went away." />
      {issues.notRechecked.length > 0 && (
        <>
          <h2>Not rechecked ({issues.notRechecked.length})</h2>
          <p className="muted">
            The later analysis could not read these areas, so whether these are fixed is not known. Their status is the one recorded on the earlier analysis.
          </p>
          <IssueTable issues={issues.notRechecked} empty="" />
        </>
      )}
      <p className="muted">{issues.continuing} {issues.continuing === 1 ? 'issue is' : 'issues are'} in both analyses.</p>
    </>
  );
}
