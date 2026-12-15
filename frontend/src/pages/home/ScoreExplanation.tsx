import { useStore } from '../../state/store';
import { Page, Section } from '../../components/viz';
import { overallScore, TARGET } from '../../state/scoring';
import { PILLARS } from '../../fixtures/pillars';
import { Crumb } from '../../components/nav';
import { BarChart } from '../../components/charts';
import { PageSub } from '../../components/ui';

export function ScoreExplanation() {
  const { state, isLive } = useStore();
  const o = overallScore(state);
  return (
    <Page heading="How scores work">
      <Crumb href="/dashboard">Dashboard</Crumb>
      <PageSub>Weights, coverage, severity and why a score can rise or fall</PageSub>
      <Section heading="Overall health and pillar weights">
        {isLive
          ? <s-paragraph>Overall health is the score your last audit saved: the average of its measured pillars. Each pillar is the average of its measured areas, and each area is the share of analyzed items that are healthy, held down by its worst finding (critical caps it at 60, high at 80, medium at 95).</s-paragraph>
          : <s-paragraph>Overall health is a weighted average of the four pillars. Each pillar is the average of its measured sub-areas, and each sub-area is the share of analyzed items with no open issue.</s-paragraph>}
        {!isLive && <BarChart title="Pillar weights" unit="%" valueLabel="Weight" items={PILLARS.map((p, i) => ({ label: p.label, value: p.weight, tone: i }))} summary="SEO 30%, Content 30%, Speed 20%, AI Discovery 20%." />}
        <s-box paddingBlockStart="base"><s-table variant="auto">
          <s-table-header-row><s-table-header listSlot="primary">Pillar</s-table-header><s-table-header format="numeric">Weight</s-table-header><s-table-header format="numeric">Score</s-table-header><s-table-header format="numeric">Areas measured</s-table-header><s-table-header format="numeric">Healthy / analyzed</s-table-header><s-table-header>Status</s-table-header></s-table-header-row>
          <s-table-body>{PILLARS.map((p) => { const ps = o.pillars[p.id]; return <s-table-row key={p.id}><s-table-cell>{p.label}</s-table-cell><s-table-cell>{isLive ? 'Equal' : `${p.weight}%`}</s-table-cell><s-table-cell>{ps.score ?? 'Not measured'}</s-table-cell><s-table-cell>{ps.measured} of {ps.total}</s-table-cell><s-table-cell>{ps.healthy} / {ps.analyzed}</s-table-cell><s-table-cell><s-badge tone={ps.tone}>{ps.label}</s-badge></s-table-cell></s-table-row>; })}</s-table-body>
        </s-table></s-box>
        <s-box paddingBlockStart="base"><s-text>Overall today: <s-text type="strong">{o.score ?? 'Not measured'}</s-text>{o.provisional ? ' (provisional)' : ''}{isLive ? `. ${o.measured} of ${o.total} measurable areas were measured${o.unsupported ? `; ${o.unsupported} more have no check yet and are not counted` : ''}.` : ` = ${PILLARS.map((p) => `${o.pillars[p.id].score ?? '?'} × ${p.weight}%`).join(' + ')}.`} Target {TARGET}.</s-text></s-box>
      </Section>
      <Section heading="Rules">
        <s-unordered-list>
          <s-list-item>{isLive ? 'An area scores the share of the items its check analyzed that are healthy, then is held down by its worst finding: critical caps it at 60, high at 80, medium at 95. A check that could not run is Not measured and has no score.' : 'A sub-area scores the share of analyzed items that are healthy. Each affected item counts once, weighted by the worst severity among its issues: critical 2×, high 1.5×, medium 1×, low 0.5×, capped at the number of analyzed items.'}</s-list-item>
          <s-list-item>One defect is one finding. An issue that matters to two pillars (for example a missing description, which is Content and AI Discovery) is listed in both but counted once in totals.</s-list-item>
          <s-list-item>A sub-area that could not be measured (no connection, a rate-limited fetch, an audit that stopped) is Not measured and excluded from every average. It never counts as a failure and never defaults to 100.</s-list-item>
          <s-list-item>{isLive ? 'Below 50% of the areas Rankvora can measure a pillar shows Not scored; between 50% and 80% it is marked provisional. An area with no check yet is listed as Not supported yet and is left out of that count.' : 'Below 50% of areas measured a pillar shows Not scored; between 50% and 80% it is marked provisional.'}</s-list-item>
          <s-list-item>The status label follows open critical issues first, then the score band (Excellent 90+, Good 75+, Needs work 50+, Poor below 50).</s-list-item>
          <s-list-item>Applying a change earns nothing. A separate verification re-fetches the affected resources; only then is the finding updated and the score recalculated.</s-list-item>
          <s-list-item>Undo restores the previous values and the previous finding, so the score returns to where it was.</s-list-item>
          <s-list-item>Search clicks, AI mentions and traffic are outcomes shown beside the score; they never feed it.</s-list-item>
        </s-unordered-list>
      </Section>
      <Section heading="Why a score can rise or fall"><s-paragraph>Scores change only when evidence changes: an audit measures more or fewer areas, a verified change closes a finding, an undo reopens it, or the store itself changed between audits. Coverage is shown next to every score so a jump caused by newly measured areas is visible.</s-paragraph></Section>
    </Page>
  );
}
