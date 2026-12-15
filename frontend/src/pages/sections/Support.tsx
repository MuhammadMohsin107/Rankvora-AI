import { useState } from 'react';
import { useStore } from '../../state/store';
import { overallScore } from '../../state/scoring';
import { lastCompleteScan } from '../../state/selectors';
import { Page, Card, Pill, KV } from '../../components/viz';
import { useToast } from '../../host/Toast';
import { NotConnectedNotice } from '../../components/NotConnected';
import { fmtDateTime, fmtRelative } from '../../fixtures/util';

const TOPICS = ['Audits and scores', 'Applying changes', 'AI Content Studio', 'Integrations', 'Billing', 'Something else'];
const FAQ: [string, string][] = [
  ['Does Rankvora change my store without asking?', 'In Audit only mode, never: a fix is saved only after you press Fix, check the before and after, and confirm with Save. In Autopilot, the rules you switched on in Settings fix what each audit finds. Every saved change can be undone.'],
  ['How is the health score calculated?', 'Each sub-area scores the share of healthy items, weighted by severity. A pillar is the average of its measured areas, and overall health weights SEO 30%, content 30%, speed 20% and AI discovery 20%. Areas that could not be measured are left out, never counted as failures.'],
  ['Can I undo an applied change?', 'Yes. Every applied batch keeps the previous values. Open it in Content Optimization › History and choose Undo to restore every affected resource.'],
  ['Why does an area say “Not measured”?', 'The audit could not reach the data it needs, usually because a connection is missing or a measurement was rate-limited. Connect the source in Integrations or run the audit again.'],
  ['Where do generated blog posts get their facts?', 'From your product specifications and your shipping, returns and care pages. Sources are listed on every draft, and a draft is published only when you publish it or automation is set to publish on its dates.'],
  ['What happens to my data if I uninstall?', 'Audit results and drafts are deleted 30 days after uninstall. Content already applied to your store stays as it is.'],
];

export function Support() {
  const { state, dispatch, isLive } = useStore(); const toast = useToast();
  const [topic, setTopic] = useState(TOPICS[0]); const [subject, setSubject] = useState(''); const [message, setMessage] = useState(''); const [errors, setErrors] = useState<{ subject?: string; message?: string }>({}); const [open, setOpen] = useState<string | null>(state.tickets[0]?.id ?? null);
  const o = overallScore(state); const scan = lastCompleteScan(state); const conns = state.connections.filter((c) => !c.builtIn && c.id !== 'shopify');
  const diag: [string, string][] = [['Store', `${state.store.name} · ${state.store.myshopifyDomain}`], ['Plan', state.billing.planId], ['Publishing mode', state.permissions.mode], ['Last audit', scan ? `${scan.id} · ${fmtDateTime(scan.startedAt)} · ${scan.areasMeasured}/${scan.areasTotal} areas` : 'none'], ['Overall health', o.score === null ? 'not scored' : `${o.score} (${o.label})`], ['Connections', conns.map((c) => `${c.provider}: ${c.status}`).join('; ')], ['Theme', `${state.store.theme.name} ${state.store.theme.version}`], ['App build', 'preview-2026.11 · test data']];
  const submit = () => { const e: typeof errors = {}; if (subject.trim().length < 5) e.subject = 'Add a subject of at least 5 characters.'; if (message.trim().length < 20) e.message = 'Describe the problem in at least 20 characters.'; setErrors(e); if (Object.keys(e).length) return; dispatch({ type: 'TICKET_CREATE', topic, subject: subject.trim(), message: message.trim() }); setSubject(''); setMessage(''); setOpen(null); toast('Request saved in this preview. Nothing was sent.'); };
  const openCount = state.tickets.filter((t) => t.status !== 'closed').length;
  return (
    <Page heading="Support" description={isLive ? 'Answers to common questions and the details our team needs to help.' : 'Answers to common questions, your requests and the details our team needs to help. Support is simulated in this preview: no message leaves the browser.'}>
      <NotConnectedNotice>Support requests, the help center and call booking are not connected yet, so nothing sent from this page would reach our team.</NotConnectedNotice>
      <div className="rv-grid rv-g3">
        <div className="rv-tile-card"><div className="rv-contact"><span className="rv-chip info"><s-icon type="email" size="small" /></span><div className="rv-col" style={{ gap: 2 }}><span className="rv-strong">Email support</span><span className="rv-muted" style={{ fontSize: 12.5 }}>Replies within one business day, Monday to Friday.</span></div></div><div><s-button href="#new-request" disabled={isLive} onClick={(e) => { e.preventDefault(); document.getElementById('new-request')?.scrollIntoView({ behavior: 'smooth' }); }}>Write a request</s-button></div></div>
        <div className="rv-tile-card"><div className="rv-contact"><span className="rv-chip accent"><s-icon type="note" size="small" /></span><div className="rv-col" style={{ gap: 2 }}><span className="rv-strong">Help center</span><span className="rv-muted" style={{ fontSize: 12.5 }}>Guides for audits, approvals, integrations and the AI Content Studio.</span></div></div><div><s-button disabled={isLive} onClick={() => toast('The help center opens in a new tab in the live app.')}>Browse guides</s-button></div></div>
        <div className="rv-tile-card"><div className="rv-contact"><span className="rv-chip success"><s-icon type="calendar" size="small" /></span><div className="rv-col" style={{ gap: 2 }}><span className="rv-strong">Setup call</span><span className="rv-muted" style={{ fontSize: 12.5 }}>30 minutes with a specialist to review your first audit. Included on Growth and Scale.</span></div></div><div><s-button disabled={isLive} onClick={() => toast('Call booking is simulated in this preview.')}>Book a call</s-button></div></div>
      </div>
      <div className="rv-grid rv-split">
        <div className="rv-stack">
          <Card title="Your requests" subtitle={state.tickets.length ? `${openCount} open · ${state.tickets.length} in total` : 'No requests yet'}>
            {state.tickets.length === 0 ? <div className="rv-empty">Requests you send appear here with our replies.</div> : (
              <div className="rv-acc-list">{state.tickets.map((t) => (
                <details key={t.id} className="rv-acc" open={open === t.id} onToggle={(e) => { if ((e.currentTarget as HTMLDetailsElement).open) setOpen(t.id); else if (open === t.id) setOpen(null); }}>
                  <summary><span className={`rv-chip ${t.status === 'open' ? 'warning' : t.status === 'answered' ? 'info' : 'success'}`}><s-icon type="chat" size="small" /></span><span className="rv-acc-area">{t.id}</span><span><div className="rv-acc-title">{t.subject}</div><div className="rv-acc-desc">{t.topic} · updated {fmtRelative(t.updatedAt)}</div></span><span className="rv-acc-meta"><Pill tone={t.status === 'open' ? 'warning' : t.status === 'answered' ? 'info' : 'success'}>{t.status === 'open' ? 'Waiting for us' : t.status === 'answered' ? 'Answered' : 'Closed'}</Pill></span><span className="rv-chev" aria-hidden="true"><s-icon type="chevron-down" size="small" /></span></summary>
                  <div className="rv-acc-body">{t.messages.map((m, i) => <div key={i} className={`rv-msg${m.from === 'support' ? ' support' : ''}`}><div className="rv-muted" style={{ fontSize: 12 }}>{m.from === 'you' ? 'You' : 'Rankvora support'} · {fmtDateTime(m.at)}</div>{m.text}</div>)}</div>
                </details>))}</div>
            )}
          </Card>
          <Card title="New request" subtitle="Diagnostics from this page are attached so you do not have to describe your setup">
            <div id="new-request" className="rv-col" style={{ gap: 14 }}>
              <div className="rv-grid rv-split-even"><s-select label="Topic" value={topic} onChange={(e) => setTopic(e.currentTarget.value)}>{TOPICS.map((t) => <s-option key={t} value={t}>{t}</s-option>)}</s-select><s-text-field label="Subject" value={subject} error={errors.subject} onInput={(e) => { setSubject(e.currentTarget.value); setErrors((x) => ({ ...x, subject: undefined })); }} /></div>
              <s-text-area label="What happened?" rows={5} value={message} error={errors.message} details="Include the page, what you expected and what you saw instead." onInput={(e) => { setMessage(e.currentTarget.value); setErrors((x) => ({ ...x, message: undefined })); }} />
              <div className="rv-row"><s-button variant="primary" disabled={isLive} onClick={submit}>Save request</s-button><span className="rv-muted" style={{ fontSize: 12 }}>Stored in this browser only. Nothing is emailed.</span></div>
            </div>
          </Card>
        </div>
        <div className="rv-stack">
          <Card title="System status" actions={<Pill tone="success">All systems normal</Pill>}>
            <KV items={diag} />
            <div className="rv-row" style={{ marginTop: 14 }}><s-button icon="duplicate" onClick={() => { navigator.clipboard?.writeText(diag.map(([k, v]) => `${k}: ${v}`).join('\n')).then(() => toast('Diagnostics copied')).catch(() => toast('Copy not available here', { error: true })); }}>Copy diagnostics</s-button></div>
          </Card>
          <Card title="Common questions"><div className="rv-faq">{FAQ.map(([q, a]) => <details key={q}><summary>{q}<s-icon type="chevron-down" size="small" /></summary><div>{a}</div></details>)}</div></Card>
        </div>
      </div>
    </Page>
  );
}
