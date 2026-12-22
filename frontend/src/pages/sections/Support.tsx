import { useStore } from '../../state/store';
import { overallScore } from '../../state/scoring';
import { lastCompleteScan } from '../../state/selectors';
import { Page, Card, KV } from '../../components/viz';
import { useToast } from '../../host/Toast';
import { NotConnectedNotice } from '../../components/NotConnected';
import { fmtDateTime } from '../../lib/format';

const FAQ: [string, string][] = [
  ['Does Rankvora change my store without asking?', 'A fix is saved to your store only after you press Fix, check the before and after, and confirm. Saved changes keep the previous values so they can be undone.'],
  ['How is the health score calculated?', 'Each sub-area scores the share of healthy items, held down by its worst finding. A pillar is the average of its measured areas, and the overall score is the average of the scored pillars. Areas that could not be measured are left out, never counted as failures.'],
  ['Why does an area say “Not measured”?', 'The audit could not reach the data it needs, usually because a connection is missing or a measurement was rate-limited. Connect the source in Integrations or run the audit again.'],
];

export function Support() {
  const { state } = useStore(); const toast = useToast();
  const o = overallScore(state); const scan = lastCompleteScan(state); const conns = state.connections.filter((c) => !c.builtIn && c.id !== 'shopify');
  const diag: [string, string][] = [
    ['Store', `${state.store.name} · ${state.store.myshopifyDomain}`],
    ['Last audit', scan ? `${scan.id} · ${fmtDateTime(scan.startedAt)} · ${scan.areasMeasured === null ? 'areas not recorded' : `${scan.areasMeasured}/${scan.areasTotal} areas`}` : 'No audit yet'],
    ['Overall health', o.score === null ? 'Not scored' : `${o.score} (${o.label})`],
    ['Connections', conns.length ? conns.map((c) => `${c.provider}: ${c.status}`).join('; ') : 'None'],
  ];
  return (
    <Page heading="Support" description="Answers to common questions and the details to include when you ask for help.">
      <NotConnectedNotice>Support requests, a help center and call booking are not connected yet, so nothing can be sent to our team from this page. The details below can be copied into whatever channel you use to reach us.</NotConnectedNotice>
      <div className="rv-grid rv-split">
        <Card title="Details to include when you ask for help">
          <KV items={diag} />
          <div className="rv-row" style={{ marginTop: 14 }}><s-button icon="duplicate" onClick={() => { navigator.clipboard?.writeText(diag.map(([k, v]) => `${k}: ${v}`).join('\n')).then(() => toast('Details copied')).catch(() => toast('Copy not available here', { error: true })); }}>Copy details</s-button></div>
        </Card>
        <Card title="Common questions"><div className="rv-faq">{FAQ.map(([q, a]) => <details key={q}><summary>{q}<s-icon type="chevron-down" size="small" /></summary><div>{a}</div></details>)}</div></Card>
      </div>
    </Page>
  );
}
