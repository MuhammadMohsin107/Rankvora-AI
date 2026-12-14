import { useState } from 'react';
import { SRC } from '../../state/sources';
import { useParams } from 'react-router-dom';
import { useStore } from '../../state/store';
import { pillarScore } from '../../state/scoring';
import { Page, Card, StatTile, Pill, Donut, Meter, KV, type Tone } from '../../components/viz';
import { Loading } from '../../components/ui';
import { BarChart } from '../../components/charts';
import { SECTION_TABS } from '../../routes';
import { AreaPanel, AreaCard, PillarSummary, ReanalyzeButton } from './shared';
import { useToast } from '../../host/Toast';
import { fmtRelative } from '../../fixtures/util';

const rate = (v: number, good: number, poor: number): Tone => (v <= good ? 'success' : v <= poor ? 'warning' : 'critical');
const word = (t: Tone) => (t === 'success' ? 'Good' : t === 'warning' ? 'Needs improvement' : 'Poor');
const EMBEDS: Record<string, [number, number]> = { 'Currency converter': [180, 0], 'Reviews widget': [212, 64], 'Legacy slider': [104, 0], 'Chat bubble': [88, 41], 'Back-in-stock popup': [28, 12] };
const WEIGHT = [{ label: 'Images', value: 2300, color: '#3b63d6' }, { label: 'JavaScript', value: 910, color: '#e8830c' }, { label: 'Fonts', value: 310, color: '#8f7bf2' }, { label: 'CSS', value: 190, color: '#14a3b8' }, { label: 'HTML', value: 90, color: '#9a9a9a' }];
const IMAGES = [{ label: 'Product main image', value: 1900 }, { label: 'Home hero image', value: 1400 }, { label: 'Collection banner', value: 760 }, { label: 'Collection tile', value: 420 }, { label: 'Article cover', value: 310 }];

function Vitals() {
  const { state, dispatch } = useStore(); const toast = useToast();
  const [tpl, setTpl] = useState('tpl-product'); const [device, setDevice] = useState<'mobile' | 'desktop'>('mobile');
  const cwv = state.subAreas.find((a) => a.id === 'core-web-vitals'); const psi = state.connections.find((c) => c.id === 'psi');
  const runs = state.speedTests.filter((t) => t.templateId === tpl && t.device === device).sort((a, b) => b.runAt.localeCompare(a.runAt)); const t = runs[0];
  const latestBy = state.speedTemplates.map((x) => ({ x, t: state.speedTests.filter((s) => s.templateId === x.id && s.device === 'mobile').sort((a, b) => b.runAt.localeCompare(a.runAt))[0] })).filter((r) => r.t);
  if (cwv?.status !== 'measured' || !t) return <Card source={`${SRC.psi}: lab test and real-visitor data`} title="Core Web Vitals" actions={<Pill tone={cwv?.status === 'error' ? 'warning' : 'neutral'}>{cwv?.status === 'error' ? 'Measurement failed' : 'Not measured'}</Pill>}><div className="rv-empty">{psi?.error ?? cwv?.statusNote ?? 'No speed test has run yet.'} Speed is left out of the score until a test completes; it is never counted as a failure.<div style={{ marginTop: 12 }}><ReanalyzeButton label="Retry measurement" /></div></div></Card>;
  const lcp = rate(t.lab.lcp, 2.5, 4), cls = rate(t.lab.cls, 0.1, 0.25), tbt = rate(t.lab.tbt, 200, 600), inp = t.field ? rate(t.field.inp, 200, 500) : 'neutral' as Tone, fcp = rate(t.lab.fcp, 1.8, 3);
  const maxSave = Math.max(...t.opportunities.map((o) => o.savingsMs));
  return (
    <Card source={`${SRC.psi}: lab test and real-visitor data`} title="Core Web Vitals" subtitle={`PageSpeed Insights lab test · ${t.url} · run ${fmtRelative(t.runAt)}`} actions={<><s-button href="/area/core-web-vitals">Findings</s-button><s-button icon="bolt" onClick={() => { dispatch({ type: 'RUN_SPEED_TEST', templateId: tpl }); toast('Speed test complete'); }}>Run speed test</s-button></>}>
      <div className="rv-col" style={{ gap: 16 }}>
        <div className="rv-grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 200px), 260px))' }}>
          <s-select label="Template" value={tpl} onChange={(e) => setTpl(e.currentTarget.value)}>{state.speedTemplates.map((x) => <s-option key={x.id} value={x.id}>{x.name} · {x.urlsRepresented} URL{x.urlsRepresented === 1 ? '' : 's'}</s-option>)}</s-select>
          <s-select label="Device" value={device} onChange={(e) => setDevice(e.currentTarget.value as 'mobile' | 'desktop')}><s-option value="mobile">Mobile</s-option><s-option value="desktop">Desktop</s-option></s-select>
        </div>
        <div className="rv-tiles">
          <StatTile icon="image" tone={lcp} label="Largest Contentful Paint" value={t.lab.lcp} unit="s" valueTone={lcp} sub={`${word(lcp)} · good is 2.5 s or less`} spark={[...runs].reverse().map((r) => r.lab.lcp)} />
          <StatTile icon="cursor" tone={inp} label="Interaction to Next Paint" value={t.field ? t.field.inp : null} unit={t.field ? 'ms' : undefined} valueTone={t.field ? inp : undefined} sub={t.field ? `${word(inp)} · field data, ${t.field.sampleSize} visits` : 'Not enough real-visitor data'} />
          <StatTile icon="duplicate" tone={cls} label="Cumulative Layout Shift" value={t.lab.cls} valueTone={cls} sub={`${word(cls)} · good is 0.1 or less`} />
          <StatTile icon="clock" tone={tbt} label="Total Blocking Time" value={t.lab.tbt} unit="ms" valueTone={tbt} sub={`${word(tbt)} · good is 200 ms or less`} />
          <StatTile icon="view" tone={fcp} label="First Contentful Paint" value={t.lab.fcp} unit="s" valueTone={fcp} sub={word(fcp)} />
          <StatTile icon="database" tone="info" label="Server response" value={t.lab.ttfb} unit="ms" sub="Time to first byte" />
        </div>
        <div className="rv-grid rv-split-even">
          <div className="rv-col" style={{ gap: 8 }}><span className="rv-strong">Mobile LCP by template</span><BarChart title="Mobile LCP by template" unit=" s" valueLabel="LCP" max={5} items={latestBy.map((r) => ({ label: r.x.name, value: r.t.lab.lcp, tone: r.t.lab.lcp <= 2.5 ? 1 : r.t.lab.lcp <= 4 ? 2 : 0 }))} summary={`Slowest: ${[...latestBy].sort((a, b) => b.t.lab.lcp - a.t.lab.lcp)[0].x.name}. Good is 2.5 s or less.`} /></div>
        </div>
        <div className="rv-col" style={{ gap: 10 }}><span className="rv-strong">Biggest opportunities</span><div className="rv-meters">{t.opportunities.map((o) => <Meter key={o.id} label={o.title} value={o.savingsMs} max={maxSave} tone="warning" suffix={`saves about ${(o.savingsMs / 1000).toFixed(1)} s`} hint={o.detail} />)}</div></div>
      </div>
    </Card>
  );
}

function Extra({ tab }: { tab: string }) {
  const { state } = useStore();
  const t = state.speedTests.filter((s) => s.templateId === 'tpl-product' && s.device === 'mobile').sort((a, b) => b.runAt.localeCompare(a.runAt))[0];
  if (tab === 'image-optimization') return (
    <div className="rv-grid rv-split-even">
      <Card source={SRC.psi} title="Heaviest images" subtitle="Transfer size of the largest image on each template, in KB. A good target is under 200 KB."><BarChart title="Largest image per template" unit=" KB" valueLabel="Size" items={IMAGES.map((i) => ({ ...i, tone: i.value > 1000 ? 0 : i.value > 400 ? 2 : 1 }))} summary="The product and home hero images are served at 2400 px and can be resized without visible loss." /></Card>
      <Card source={SRC.psi} title="Image formats served" subtitle="Share of image requests across the storefront"><Donut label="Image formats" center="68%" sub="still JPEG" segments={[{ label: 'JPEG', value: 68, color: '#e8830c' }, { label: 'WebP', value: 22, color: '#1f8a5b' }, { label: 'PNG', value: 8, color: '#8f7bf2' }, { label: 'AVIF', value: 2, color: '#14a3b8' }]} /><p className="rv-muted" style={{ margin: '12px 0 0', fontSize: 12 }}>Shopify serves WebP or AVIF automatically when the theme requests images through the image_url filter. Hard-coded file URLs skip that.</p></Card>
    </div>
  );
  if (tab === 'app-script-bloat') return (
    <div className="rv-grid rv-split-even">
      <Card source={`Your Shopify theme and ${SRC.psi}`} title="App embeds in the theme" subtitle={`${state.store.theme.name} ${state.store.theme.version} · script size and share of code that runs`}>
        <div className="rv-meters">{state.store.theme.appEmbeds.map((e) => { const [kb, used] = EMBEDS[e] ?? [60, 50]; return <Meter key={e} label={<span className="rv-row" style={{ gap: 8 }}>{e}{used === 0 && <Pill tone="critical">Unused</Pill>}</span>} value={kb} max={220} tone={used === 0 ? 'critical' : used < 30 ? 'warning' : 'info'} suffix={`${kb} KB · ${used}% used`} />; })}</div>
      </Card>
      <Card source={SRC.psi} title="Main-thread blocking by script" subtitle="Long tasks on the product template, mobile">{t ? <BarChart title="Long tasks by script" unit=" ms" valueLabel="Blocking time" items={t.longTasks.map((l, i) => ({ label: l.source, value: l.ms, tone: i === 0 ? 0 : 2 }))} summary="Tasks over 50 ms delay taps and scrolling." /> : <div className="rv-empty">No speed test yet.</div>}</Card>
    </div>
  );
  return (
    <div className="rv-grid rv-split-even">
      <Card source={SRC.psi} title="Page weight by type" subtitle="Product template, mobile, in KB"><Donut label="Transfer size by resource type" center="3.8" sub="MB total" segments={WEIGHT} /></Card>
      <Card source={SRC.psi} title="Diagnostics" subtitle="From the latest product-template test">{t ? <KV items={t.diagnostics.map((d) => [d.label, d.value])} /> : <div className="rv-empty">No speed test yet.</div>}</Card>
    </div>
  );
}

export function Speed() {
  const { state } = useStore(); const { tab } = useParams();
  const def = SECTION_TABS.speed.find((t) => t.id === tab);
  if (state.flags.loadingDemo) return <Page heading="Speed"><Loading label="Loading speed audit" /></Page>;
  if (def) {
    const area = state.subAreas.find((a) => a.id === def.id);
    return (
      <Page heading={def.label} description={area?.description}>
        <AreaPanel key={def.id} areaId={def.id}><Extra tab={def.id} /></AreaPanel>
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
