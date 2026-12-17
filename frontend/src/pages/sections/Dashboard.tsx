import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import type { Signal } from '../../data/dashboard/signals.repository';
import { SRC } from '../../state/sources';
import { ListTable } from '../../components/table';
import { useStore } from '../../state/store';
import { overallScore, TARGET } from '../../state/scoring';
import { PILLARS } from '../../fixtures/pillars';
import { findings, waitingApprovals, runningWork, recentlyVerified, lastCompleteScan, nextScanAt } from '../../state/selectors';
import { Page, Card, StatTile, SemiGauge, Ring, Bar, SeverityBar, Pill, Steps, scoreTone, Notice } from '../../components/viz';
import { BatchBadge, Loading } from '../../components/ui';
import { LineChart } from '../../components/charts';
import { FindingsList, ReanalyzeButton, sevCounts, bandTone } from './shared';
import { areaHref, SECTION_TABS } from '../../routes';
import { fmtDateTime, fmtRelative, fmtNum } from '../../fixtures/util';
import { useToast } from '../../host/Toast';
import { hasFirstAudit } from '../../state/firstAudit';
import { useMatchHeight } from '../../lib/useMatchHeight';

/**
 * What an outcome tile says under its "—" when the server had no reading to give: the one action that
 * would fix it, the server's own sentence, or — when the server did not answer at all — that.
 */
function noReading(signal: Signal<unknown> | undefined, connect: { href: string; connect: string; property: string }): ReactNode {
  if (!signal) return 'Could not be read right now';
  if (signal.status === 'ready') return null;
  if (signal.reason === 'not_connected') return <s-link href={connect.href}>{connect.connect}</s-link>;
  if (signal.reason === 'no_property') return <s-link href={connect.href}>{connect.property}</s-link>;
  return signal.message;
}

export function Dashboard() {
  const { state, isLive } = useStore(); const toast = useToast(); const fit = useMatchHeight();
  if (state.flags.loadingDemo) return <Page heading="Dashboard"><Loading label="Loading store health" variant="dashboard" /></Page>;
  // A connected store with a finished audit shows it, whether or not the setup answers are complete: results are never held behind setup.
  if (!state.onboarding.completed && !(isLive && hasFirstAudit(state))) {
    return (
      <Page heading="Welcome to Rankvora AI" description={`${state.store.name} is connected. Finish onboarding to run the first audit. Nothing changes in the store unless you choose it.`}>
        <Card tint>
          <div className="rv-row rv-between" style={{ gap: 20 }}>
            <div className="rv-row" style={{ gap: 18, flexWrap: 'nowrap' }}>
              <Ring value={Math.round(((state.onboarding.step - 1) / SECTION_TABS.onboarding.length) * 100)} size={84} stroke={9} tone="info" label="Setup progress">{state.onboarding.step - 1}/{SECTION_TABS.onboarding.length}</Ring>
              <div className="rv-col" style={{ gap: 4, maxWidth: '62ch' }}><span className="rv-h3" style={{ fontSize: 18 }}>{state.onboarding.step > 1 ? 'Pick up where you left off' : 'Get set up in five short steps'}</span><span className="rv-muted">Rankvora syncs your store and suggests your industry, keywords and competitors. You confirm, and the first audit starts. It takes about two minutes.</span></div>
            </div>
            <s-button variant="primary" href={`/onboarding/${SECTION_TABS.onboarding[Math.min(SECTION_TABS.onboarding.length - 1, Math.max(0, state.onboarding.step - 1))].id}`}>{state.onboarding.step > 1 ? `Continue onboarding (step ${Math.min(state.onboarding.step, SECTION_TABS.onboarding.length)} of ${SECTION_TABS.onboarding.length})` : 'Start onboarding'}</s-button>
          </div>
        </Card>
        <Card title="How it works"><Steps items={[{ title: 'Rankvora syncs your store', text: 'Products, collections, pages and posts, then suggests keywords and competitors.', art: 'input' }, { title: 'Rankvora audits four pillars', text: 'SEO, content, speed and AI discovery across every public URL.', art: 'cluster' }, { title: 'Fix, confirm and save', text: 'Every fix shows before and after. You confirm, it is saved, and you can undo it.', art: 'verify' }]} /></Card>
      </Page>
    );
  }
  const o = overallScore(state); const all = findings(state); const open = all.filter((f) => f.result.status === 'open'); const passed = all.filter((f) => f.result.status === 'passed'); const counts = sevCounts(open);
  const scan = lastCompleteScan(state); const running = runningWork(state); const approvals = waitingApprovals(state); const verified = recentlyVerified(state); const next = nextScanAt(state, isLive);
  const history = state.scoreHistory; const prev = history.length > 1 ? history[history.length - 2] : null; const delta = o.score !== null && prev?.overall != null ? o.score - prev.overall : null;
  const gsc = state.connections.find((c) => c.id === 'gsc'); const ga4 = state.connections.find((c) => c.id === 'ga4'); const psi = state.connections.find((c) => c.id === 'psi');
  const last28 = state.traffic.slice(-28); const clicks = last28.reduce((a, d) => a + d.organicClicks, 0); const aiVisits = last28.reduce((a, d) => a + d.aiReferral, 0);
  // A connected store's two Google outcome tiles come from the server's own readings: a real number, or the reason there is none. Never a 0 for a source that was not read.
  const sigs = state.dashboardSignals; const searchSig = sigs?.searchTraffic; const referralSig = sigs?.aiReferrals;
  const search = searchSig?.status === 'ready' ? searchSig.data : null; const referrals = referralSig?.status === 'ready' ? referralSig.data : null;
  const lcp = state.speedTests.filter((t) => t.templateId === 'tpl-product' && t.device === 'mobile').sort((a, b) => b.runAt.localeCompare(a.runAt))[0];
  const promptArea = o.pillars.ai.areas.find((a) => a.area.id === 'prompt-tracking');
  const expired = state.connections.filter((c) => c.status === 'expired' || c.status === 'failed');
  const todo = [!state.prompts.length && { title: 'AI prompt monitoring', text: 'Add the questions customers ask, to see whether assistants name your store.', href: '/ai/visibility', cta: 'Add questions' }, !state.aiSettings.indexNowPublished && { title: 'IndexNow key', text: 'Publish a key file so page changes reach Bing and other engines at once.', href: areaHref('sitemap-indexability'), cta: 'Set up' }, !state.aiSettings.llmsPublished && { title: 'llms.txt and agents.md', text: 'Generate both files from the catalogue and publish them at the storefront root.', href: '/ai/crawlers', cta: 'Generate' }].filter(Boolean) as { title: string; text: string; href: string; cta: string }[];
  const healthy = PILLARS.reduce((a, p) => a + o.pillars[p.id].healthy, 0); const analyzed = PILLARS.reduce((a, p) => a + o.pillars[p.id].analyzed, 0);
  const exportCsv = () => {
    const rows = [['date', 'overall', 'seo', 'content', 'speed', 'ai', 'issuesOpen', 'note'], ...history.map((h) => [h.date, h.overall, h.seo, h.content, h.speed, h.ai, h.issuesOpen, h.note ?? ''])];
    const issues = [['issue', 'pillar', 'severity', 'affected', 'status', 'recommendation'], ...state.issueTypes.map((i) => { const r = state.results.find((x) => x.issueId === i.id)!; return [i.title, i.pillar, i.severity, r.affectedCount, r.status, i.recommendation]; })];
    const csv = [...rows, [], ...issues].map((r) => r.map((v) => `"${String(v ?? '').replace(/"/g, '""')}"`).join(',')).join('\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv' })); const a = document.createElement('a'); a.href = url; a.download = `rankvora-report-${history[history.length - 1]?.date ?? 'latest'}.csv`; a.click(); URL.revokeObjectURL(url); toast('Report exported as CSV');
  };
  const critical = open.filter((f) => f.severity === 'critical');
  // A connected store says what the server says: off, the date it gave, due now (the next check starts it), or not known yet. Only the demo works a date out itself.
  const scheduleLine = !isLive ? `Next scheduled audit: ${next ? fmtDateTime(next) : 'on demand'}.`
    : state.schedule.enabled === undefined ? 'Next scheduled audit: not known yet.'
    : !state.schedule.enabled ? 'Automatic audits are off.'
    : !next ? 'Next scheduled audit: on demand.'
    : new Date(next).getTime() <= Date.now() ? 'Next scheduled audit: due now, it starts at the next check.'
    : `Next scheduled audit: ${fmtDateTime(next)}.`;
  // A connected store counts areas, not the demo's list of sample checks, which a live audit never ran.
  const measuredAreas = PILLARS.flatMap((p) => o.pillars[p.id].areas).filter((a) => a.status === 'measured' && a.score !== null);
  const goodAreas = measuredAreas.filter((a) => (a.score ?? 0) >= 75).length;
  return (
    <Page heading="Dashboard" description={`What is healthy, what changed and what to fix next for ${state.store.name} (${state.store.domain}). ${scan ? `Analyzed ${fmtRelative(scan.startedAt)}.` : 'Not analyzed yet.'}`} actions={<s-button icon="settings" href="/onboarding">Setup and preferences</s-button>}>
      {isLive && !state.onboarding.completed && <Notice tone="info" heading="Finish setting up Rankvora"><s-paragraph>Your first audit is done. Answer a few questions about your business so the next audits and fixes fit your store.</s-paragraph><s-button slot="primary-action" href="/onboarding">Continue setup</s-button></Notice>}
      {critical.length > 0 && <Notice tone="critical" heading={`${critical.length} critical issue${critical.length === 1 ? '' : 's'} open`}><s-paragraph>{critical[0].issue.title}: {critical[0].result.observed}</s-paragraph><s-button slot="primary-action" href={`/issue/${critical[0].issue.id}`}>Review</s-button></Notice>}
      {expired.length > 0 && critical.length === 0 && <Notice tone="warning" heading={`${expired.map((c) => c.provider).join(', ')} need${expired.length === 1 ? 's' : ''} attention`}><s-paragraph>Measurements that depend on these sources are paused until they are reconnected.</s-paragraph><s-button slot="primary-action" href="/integrations">Open integrations</s-button></Notice>}
      {o.provisional && critical.length === 0 && expired.length === 0 && <Notice tone="warning" heading="Scores are provisional"><s-paragraph>Only {o.measured} of {o.total} sub-areas were measured in the last audit. Unmeasured areas earn no score and are left out, so numbers can move when they are measured.</s-paragraph>{scan && <s-button slot="primary-action" href={`/dashboard/audits/${scan.id}`}>See audit notes</s-button>}</Notice>}

      <Card source={SRC.score}>
        <div className="rv-grid rv-hero">
          <div className="rv-col rv-center" style={{ gap: 12 }}>
            <SemiGauge value={o.score} label="Store health" caption={`Target ${TARGET} · ${o.measured} of ${o.total} areas measured${o.provisional ? ' · provisional' : ''}`} />
            {delta !== null && delta !== 0 && <span className={`rv-delta ${delta > 0 ? 'up' : 'down'}`}>{delta > 0 ? '▲' : '▼'} {Math.abs(delta)} since the previous audit</span>}
            <div className="rv-row" style={{ justifyContent: 'center' }}><ReanalyzeButton label="Rescan" /><s-button href="/content/approvals">Review approvals{approvals.length ? ` (${approvals.length})` : ''}</s-button></div>
          </div>
          <div className="rv-col" style={{ gap: 14 }}>
            <div className="rv-tiles">
              <StatTile icon="search" tone="info" label="Pages scanned" value={scan?.urlsCrawled ?? 0} sub={scan ? <>{`of ${fmtNum(scan.urlsPlanned)} public URLs`}{isLive && scan.crawlNote ? <><br />{scan.crawlNote}</> : null}</> : 'No audit yet'} />
              <StatTile icon="alert-diamond" tone="critical" label="Critical issues" value={counts.critical} valueTone={counts.critical ? 'critical' : undefined} sub="override the status label" />
              <StatTile icon="alert-triangle" tone="warning" label="Need improvement" value={counts.high + counts.medium + counts.low} valueTone={counts.high ? 'warning' : undefined} sub={`${counts.high} high · ${counts.medium} medium · ${counts.low} low`} />
              {isLive
                ? <StatTile icon="check-circle" tone="success" label="Healthy areas" value={goodAreas} valueTone="success" sub={`scoring 75 or more, of ${measuredAreas.length} measured`} />
                : <StatTile icon="check-circle" tone="success" label="Good results" value={passed.length} valueTone="success" sub={`of ${all.length} checks`} />}
              <StatTile icon="heart" tone="success" label="Healthy items" value={healthy} sub={`of ${fmtNum(analyzed)} analyzed`} />
            </div>
            <SeverityBar counts={counts} />
            <div className="rv-muted" style={{ fontSize: 12.5 }}>{scheduleLine} <s-link href="/onboarding/finish">Change schedule</s-link></div>
          </div>
        </div>
      </Card>

      <div className="rv-grid rv-g4">
        {PILLARS.map((p) => { const ps = o.pillars[p.id]; const d = ps.score !== null && prev?.[p.id] != null ? ps.score - prev[p.id]! : null;
          return (
            <Link key={p.id} to={p.href} className="rv-tile-card">
              <div className="rv-tile-h"><b>{p.label}</b><Pill tone={bandTone(ps.tone)}>{ps.label}</Pill></div>
              <div className="rv-tile-m"><Ring value={ps.score} label={`${p.label} score`} /><div className="rv-col" style={{ flex: 1, alignItems: 'flex-start' }}>{d !== null && d !== 0 && <span className={`rv-delta ${d > 0 ? 'up' : 'down'}`}>{d > 0 ? '▲' : '▼'} {Math.abs(d)}</span>}</div></div>
              <Bar value={ps.score ?? 0} max={100} marker={TARGET} tone={scoreTone(ps.score)} label={`${p.label}: ${ps.score ?? 0} of 100, target ${TARGET}`} />
              <div className="rv-tile-foot"><span>{ps.score !== null ? `${Math.max(0, TARGET - ps.score)} to target${isLive ? '' : ` · weight ${p.weight}%`}` : ps.measured ? (isLive ? `Only ${ps.measured} of ${ps.total} areas measured` : 'Too few areas measured') : 'Not measured'}</span><span>{ps.open} open</span></div>
            </Link>
          ); })}
      </div>

      <div className="rv-grid rv-split">
        <Card source={SRC.score} title="Score over time" subtitle={history.length > 1 ? `Last ${history.length} audits · target ${TARGET}` : 'The trend appears after the second audit'}>
          {history.length > 1 ? <LineChart area title="Overall health over time" yMin={0} yMax={100} xLabel="Audit date" yLabel="Score (0–100)" series={[{ name: 'Overall', points: history.map((h) => ({ x: h.date, y: h.overall })) }, ...PILLARS.map((p) => ({ name: p.label, points: history.map((h) => ({ x: h.date, y: h[p.id] })) }))]} target={TARGET} summary={`Overall moved from ${history[0].overall ?? '—'} to ${history[history.length - 1].overall ?? '—'} across ${history.length} audits; target is ${TARGET}.`} /> : <div className="rv-empty">Run a second audit to see the trend.</div>}
        </Card>
        <Card source={'Google Search Console, Google Analytics, PageSpeed Insights and AI assistants'} title="Outcomes" subtitle="Read from your own connected sources. They never feed the health score.">
        <div className="rv-tiles">
          {isLive
            ? <StatTile icon="cursor" tone="info" label="Organic clicks (28 d)" value={search ? search.clicks : null} spark={search?.daily && search.daily.length > 1 ? search.daily.map((d) => d.clicks) : undefined} sub={search ? `Google Search Console${search.changePercent !== null ? ` · ${search.changePercent > 0 ? '+' : ''}${search.changePercent}% vs the 28 days before` : ''}` : noReading(searchSig, { href: '/integrations/gsc', connect: 'Connect Search Console', property: 'Choose a Search Console property' })} />
            : <StatTile icon="cursor" tone="info" label="Organic clicks (28 d)" value={gsc?.status === 'connected' ? clicks : null} spark={gsc?.status === 'connected' ? last28.map((d) => d.organicClicks) : undefined} sub={gsc?.status === 'connected' ? 'Google Search Console' : <s-link href="/integrations/gsc">Connect Search Console</s-link>} />}
          <StatTile icon="bolt" tone={lcp && lcp.lab.lcp > 2.5 ? 'warning' : 'success'} label="Mobile LCP (product)" value={psi?.status === 'connected' && lcp ? lcp.lab.lcp : null} unit={psi?.status === 'connected' && lcp ? 's' : undefined} valueTone={lcp && lcp.lab.lcp > 2.5 && psi?.status === 'connected' ? 'warning' : undefined} sub={psi?.status === 'connected' ? <s-link href="/speed">PageSpeed lab test · good is 2.5 s</s-link> : 'PageSpeed measurement unavailable'} />
          <StatTile icon="chat" tone="accent" label="AI mention rate" value={promptArea?.score ?? null} unit={promptArea?.score != null ? '%' : undefined} spark={state.prompts[0]?.trend.map((t) => t.mentionRate)} sub={promptArea?.score != null ? `${state.prompts.length} tracked questions` : <s-link href="/ai/visibility">Track shopper questions</s-link>} />
          {isLive
            ? <StatTile icon="wand" tone="success" label="AI referral visits (28 d)" value={referrals ? referrals.sessions : null} sub={referrals ? 'Google Analytics 4 · a minimum, not a full count' : noReading(referralSig, { href: '/integrations/ga4', connect: 'Connect Google Analytics', property: 'Choose a Google Analytics property' })} />
            : <StatTile icon="wand" tone="success" label="AI referral visits (28 d)" value={ga4?.status === 'connected' ? aiVisits : null} spark={ga4?.status === 'connected' ? last28.map((d) => d.aiReferral) : undefined} sub={ga4?.status === 'connected' ? 'Google Analytics 4' : <s-link href="/integrations/ga4">Connect Google Analytics</s-link>} />}
        </div>
      </Card>
      </div>

      <div className="rv-grid rv-split">
        <div ref={fit.cell} className="rv-fit-cell">
          <Card source={SRC.audit} title="Priority issues" subtitle={`${open.length} open across four pillars, worst first`}><div ref={fit.list} className="rv-fit-list" role="region" aria-label="Priority issues, scrollable"><FindingsList items={all} /></div></Card>
        </div>
        <div ref={fit.side} className="rv-stack rv-fit-side">
          <Card source={SRC.activity} title="Activity" subtitle="Running now and recently verified" actions={<s-link href="/content/history">History</s-link>}>
            <ul className="rv-list">{running.map((r) => <li key={r.id}><span className="rv-row" style={{ gap: 8 }}><s-spinner accessibilityLabel="Running" size="base" /><s-link href={r.href}>{r.title}</s-link></span><Pill tone="info">{r.status === 'running' ? 'Running' : r.status === 'applying' ? 'Applying' : 'Verifying'}</Pill></li>)}{verified.slice(0, 4).map((b) => <li key={b.id}><s-link href={`/content/history/${b.id}`}>{b.title}</s-link><BatchBadge status={b.status} /></li>)}{running.length === 0 && verified.length === 0 && <li><span className="rv-muted">Nothing running. Verified changes appear here.</span></li>}</ul>
          </Card>
          {todo.length > 0 && <Card title="Finish setting up" subtitle={`${todo.length} thing${todo.length === 1 ? '' : 's'} left`}><ul className="rv-list">{todo.map((x) => <li key={x.title}><span className="rv-col" style={{ gap: 2 }}><span className="rv-strong">{x.title}</span><span className="rv-muted" style={{ fontSize: 12 }}>{x.text}</span></span><s-button href={x.href}>{x.cta}</s-button></li>)}</ul></Card>}
        </div>
      </div>

      <details className="rv-more">
        <summary>Area breakdown, audit history and export<s-icon type="chevron-down" size="small" /></summary>
        <div className="rv-stack">
          <div className="rv-row"><s-button href="/dashboard/scores">How scores work</s-button><s-button icon="export" onClick={exportCsv}>Export report</s-button></div>
      <div className="rv-grid rv-split-even">
        <Card source={SRC.score} title="Sub-area breakdown" subtitle="Every measured area and its score" flush>
          <ListTable rows={PILLARS.flatMap((p) => o.pillars[p.id].areas.map((a) => ({ a, p })))} getId={(r) => r.a.area.id} noun="areas" exportName="sub-area-breakdown" pageSize={8} search={(r) => `${r.a.area.name} ${r.p.label}`} placeholder="Search areas"
            columns={[
              { key: 'area', title: 'Area', listSlot: 'primary', text: (r) => r.a.area.name, render: (r) => <s-link href={areaHref(r.a.area.id)}>{r.a.area.name}</s-link> },
              { key: 'pillar', title: 'Pillar', listSlot: 'kicker', render: (r) => r.p.label },
              { key: 'score', title: 'Score', format: 'numeric', render: (r) => r.a.score ?? '—' },
              { key: 'issues', title: 'With issues', format: 'numeric', render: (r) => (r.a.status === 'measured' ? r.a.issues : '—') },
              { key: 'status', title: 'Status', listSlot: 'inline', text: (r) => r.a.label, render: (r) => <s-badge tone={r.a.tone}>{r.a.label}</s-badge> },
            ]} />

        </Card>
        <Card source={'Rankvora audits of your store'} title="Audit history" subtitle="Each run, with the score it produced" flush>
          <ListTable rows={state.scans} getId={(x) => x.id} noun="audits" exportName="audit-history" pageSize={8} emptyHeading="No audits yet" emptyBody="Run the first audit from Onboarding."
            columns={[
              { key: 'audit', title: 'Audit', listSlot: 'primary', text: (x) => fmtDateTime(x.startedAt), render: (x) => <s-link href={`/dashboard/audits/${x.id}`}>{fmtDateTime(x.startedAt)}{x.id === state.scans[0]?.id && x.status !== 'running' ? ' · Latest' : ''}</s-link> },
              { key: 'trigger', title: 'Trigger', listSlot: 'kicker', render: (x) => x.trigger },
              { key: 'overall', title: 'Overall', format: 'numeric', render: (x) => (x.status === 'running' ? 'Running' : x.scoresAfter?.overall ?? '—') },
              { key: 'areas', title: 'Areas', format: 'numeric', render: (x) => `${x.areasMeasured}/${x.areasTotal}` },
            ]} />

        </Card>
      </div>
        </div>
      </details>
    </Page>
  );
}
