import { useState } from 'react';
import { SRC } from '../../state/sources';
import { useParams } from 'react-router-dom';
import { useStore } from '../../state/store';
import { pillarScore } from '../../state/scoring';
import { Page, Card, StatTile, Pill, Meter, type Tone } from '../../components/viz';
import { BarChart } from '../../components/charts';
import { SECTION_TABS } from '../../routes';
import { AreaPanel, AreaCard, PillarSummary, ReanalyzeButton } from './shared';
import { fmtRelative } from '../../lib/format';

const rate = (v: number, good: number, poor: number): Tone => (v <= good ? 'success' : v <= poor ? 'warning' : 'critical');
const word = (t: Tone) => (t === 'success' ? 'Good' : t === 'warning' ? 'Needs improvement' : 'Poor');

function Vitals() {
  const { state, dispatch } = useStore();
  const templates = state.speedTemplates.filter((x) => state.speedTests.some((s) => s.templateId === x.id));
  const [pickedTpl, setTpl] = useState('tpl-product'); const tpl = templates.some((x) => x.id === pickedTpl) ? pickedTpl : (templates[0]?.id ?? pickedTpl); const [device, setDevice] = useState<'mobile' | 'desktop'>('mobile');
  const cwv = state.subAreas.find((a) => a.id === 'core-web-vitals'); const psi = state.connections.find((c) => c.id === 'psi');
  const runs = state.speedTests.filter((t) => t.templateId === tpl && t.device === device).sort((a, b) => b.runAt.localeCompare(a.runAt)); const t = runs[0];
  const latestBy = templates.map((x) => ({ x, t: state.speedTests.filter((s) => s.templateId === x.id && s.device === 'mobile').sort((a, b) => b.runAt.localeCompare(a.runAt))[0] })).filter((r) => r.t);
  if (!t) return <Card source={`${SRC.psi}: lab test and real-visitor data`} title="Core Web Vitals" actions={<Pill tone={cwv?.status === 'error' ? 'warning' : 'neutral'}>{cwv?.status === 'error' ? 'Measurement failed' : 'Not measured'}</Pill>}><div className="rv-empty">{psi?.error ?? 'No speed test has been recorded for this store yet.'} Speed is left out of the score until a test completes; it is never counted as a failure.<div style={{ marginTop: 12 }}><ReanalyzeButton label="Retry measurement" /></div></div></Card>;
  const lcpV = t.lab.lcp, fcpV = t.lab.fcp, ttfbV = t.lab.ttfb, inpV = t.field?.inp ?? null, clsV = t.lab.cls, tbtV = t.lab.tbt;
  const lcp = lcpV === null ? 'neutral' as Tone : rate(lcpV, 2.5, 4), cls = clsV === null ? 'neutral' as Tone : rate(clsV, 0.1, 0.25), tbt = tbtV === null ? 'neutral' as Tone : rate(tbtV, 200, 600), inp = inpV === null ? 'neutral' as Tone : rate(inpV, 200, 500), fcp = fcpV === null ? 'neutral' as Tone : rate(fcpV, 1.8, 3);
  const measuredLcp = latestBy.filter((r): r is typeof r & { t: { lab: { lcp: number } } } => r.t.lab.lcp !== null);
  const maxSave = Math.max(1, ...t.opportunities.map((o) => o.savingsMs));
  return (
    <Card source={`${SRC.psi}: lab test and real-visitor data`} title="Core Web Vitals" subtitle={`PageSpeed Insights lab test · ${t.url} · run ${fmtRelative(t.runAt)}`} actions={<><s-button href="/area/core-web-vitals">Findings</s-button><s-button icon="bolt" onClick={() => dispatch({ type: 'RUN_SPEED_TEST', templateId: tpl })}>Test my home page again</s-button></>}>
      <div className="rv-col" style={{ gap: 16 }}>
        <div className="rv-grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 200px), 260px))' }}>
          <s-select label="Template" value={tpl} onChange={(e) => setTpl(e.currentTarget.value)}>{templates.map((x) => <s-option key={x.id} value={x.id}>{x.name}</s-option>)}</s-select>
          <s-select label="Device" value={device} onChange={(e) => setDevice(e.currentTarget.value as 'mobile' | 'desktop')}><s-option value="mobile">Mobile</s-option><s-option value="desktop">Desktop</s-option></s-select>
        </div>
        <div className="rv-tiles">
          <StatTile icon="image" tone={lcp} label="Largest Contentful Paint" href="/area/core-web-vitals" value={lcpV} unit={lcpV === null ? undefined : 's'} valueTone={lcp} sub={lcpV === null ? 'Not returned by the test' : `${word(lcp)} · good is 2.5 s or less`} spark={[...runs].reverse().map((r) => r.lab.lcp).filter((v): v is number => v !== null)} />
          <StatTile icon="cursor" tone={inp} label="Interaction to Next Paint" href="/area/core-web-vitals" value={inpV} unit={inpV !== null ? 'ms' : undefined} valueTone={inpV !== null ? inp : undefined} sub={inpV !== null ? `${word(inp)} · field data` : 'Not enough real-visitor data'} />
          <StatTile icon="duplicate" tone={cls} label="Cumulative Layout Shift" href="/area/core-web-vitals" value={clsV} valueTone={cls} sub={clsV === null ? 'Not returned by the test' : `${word(cls)} · good is 0.1 or less`} />
          <StatTile icon="clock" tone={tbt} label="Total Blocking Time" href="/area/core-web-vitals" value={tbtV} unit={tbtV === null ? undefined : 'ms'} valueTone={tbt} sub={tbtV === null ? 'Not returned by the test' : `${word(tbt)} · good is 200 ms or less`} />
          <StatTile icon="view" tone={fcp} label="First Contentful Paint" href="/area/core-web-vitals" value={fcpV} unit={fcpV === null ? undefined : 's'} valueTone={fcp} sub={fcpV === null ? 'Not returned by the test' : word(fcp)} />
          <StatTile icon="database" tone="info" label="Server response" href="/area/core-web-vitals" value={ttfbV} unit={ttfbV === null ? undefined : 'ms'} sub={ttfbV === null ? 'Not returned by the test' : 'Time to first byte'} />
        </div>
        <div className="rv-grid rv-split-even">
          <div className="rv-col" style={{ gap: 8 }}><span className="rv-strong">Mobile LCP by template</span><BarChart title="Mobile LCP by template" unit=" s" valueLabel="LCP" max={5} items={measuredLcp.map((r) => ({ label: r.x.name, value: r.t.lab.lcp, tone: r.t.lab.lcp <= 2.5 ? 1 : r.t.lab.lcp <= 4 ? 2 : 0 }))} summary={measuredLcp.length ? `Slowest: ${[...measuredLcp].sort((a, b) => b.t.lab.lcp - a.t.lab.lcp)[0].x.name}. Good is 2.5 s or less.` : 'No template returned a loading time.'} /></div>
        </div>
        <div className="rv-col" style={{ gap: 10 }}><span className="rv-strong">Biggest opportunities</span><div className="rv-meters">{t.opportunities.length === 0 && <span className="rv-muted">The test reported no opportunities.</span>}{t.opportunities.map((o) => <Meter key={o.id} label={o.title} value={o.savingsMs} max={maxSave} tone="warning" suffix={`saves about ${(o.savingsMs / 1000).toFixed(1)} s`} hint={o.detail} />)}</div></div>
      </div>
    </Card>
  );
}

/** For a connected store: only what the PageSpeed reports really contain. Nothing about image formats, app embeds or page weight is invented. */
function LiveExtra({ tab }: { tab: string }) {
  const { state } = useStore();
  const latest = state.speedTests.filter((s) => s.device === 'mobile').sort((a, b) => b.runAt.localeCompare(a.runAt));
  const ops = latest.flatMap((t) => t.opportunities.map((o) => ({ ...o, page: state.speedTemplates.find((x) => x.id === t.templateId)?.name ?? 'Page' })));
  const focus: Record<string, RegExp> = { 'image-optimization': /image|png|jpeg|webp|avif|offscreen|responsive/i, 'app-script-bloat': /script|javascript|render-blocking|third|unused-js|main-thread|bootup/i };
  const rx = focus[tab]; const mine = rx ? ops.filter((o) => rx.test(`${o.id} ${o.title}`)) : ops;
  return (
    <Card source={SRC.psi} title={rx ? 'What Google reported for this area' : 'What Google reported'} subtitle="Opportunities from your latest mobile PageSpeed tests, with the time each could save">
      {latest.length === 0 ? <div className="rv-empty">No speed test has been recorded yet, so nothing is measured for this area. Run a speed test from the Speed page.</div>
        : mine.length === 0 ? <div className="rv-empty">The latest tests reported nothing for this area. That is all Rankvora measures here: it does not read your theme files, app embeds or page weight yet.</div>
        : <div className="rv-meters">{mine.slice(0, 10).map((o) => <Meter key={`${o.page}-${o.id}`} label={`${o.page}: ${o.title}`} value={o.savingsMs} max={Math.max(...mine.map((m) => m.savingsMs), 1)} tone="warning" suffix={`saves about ${(o.savingsMs / 1000).toFixed(1)} s`} hint={o.detail || undefined} />)}</div>}
    </Card>
  );
}

export function Speed() {
  const { state } = useStore(); const { tab } = useParams();
  const def = SECTION_TABS.speed.find((t) => t.id === tab);
  if (def) {
    const area = state.subAreas.find((a) => a.id === def.id);
    return (
      <Page heading={def.label} description={area?.description}>
        <AreaPanel key={def.id} areaId={def.id}><LiveExtra tab={def.id} /></AreaPanel>
      </Page>
    );
  }
  const ps = pillarScore('speed', state);
  return (
    <Page heading="Speed" description="How fast the storefront loads and responds, measured per template. Open an area to see what is slowing it down, with its settings and history." actions={<ReanalyzeButton />}>
      <PillarSummary pillar="speed" />
      <div className="rv-grid rv-g3">{ps.areas.filter((a) => a.area.id !== 'core-web-vitals').map((a) => <AreaCard key={a.area.id} a={a} />)}</div>
      <Vitals />
    </Page>
  );
}
