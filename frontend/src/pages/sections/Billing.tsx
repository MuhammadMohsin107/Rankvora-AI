import { useState } from 'react';
import { useStore } from '../../state/store';
import { Page, Card, Tabs, Pill, Bar, Notice } from '../../components/viz';
import { useToast } from '../../host/Toast';
import { NotConnectedNotice } from '../../components/NotConnected';
import { fmtDate, fmtMoney } from '../../fixtures/util';
import type { BillingState } from '../../state/types';

type PlanId = BillingState['planId'];
const PLANS: { id: PlanId; name: string; price: number; blurb: string; limits: number[]; audits: string; own: string[] }[] = [
  { id: 'free', name: 'Free', price: 0, blurb: 'Audits and the dashboard for a small catalogue. Analysis only.', limits: [300, 25, 60, 40, 100], audits: 'Weekly', own: ['Audits and health scores', 'Dashboard and CSV export', 'Issue evidence and recommendations'] },
  { id: 'growth', name: 'Growth', price: 79, blurb: 'Prepared fixes, approvals, rules and the AI Content Studio.', limits: [1000, 200, 300, 120, 500], audits: 'Daily', own: ['Prepared fixes with approval and undo', 'Rules for titles, descriptions and alt text', 'AI Content Studio', 'AI prompt tracking', 'Clarity, Search Console, Analytics and Bing data'] },
  { id: 'scale', name: 'Scale', price: 199, blurb: 'Large catalogues, Autopilot and priority support.', limits: [5000, 1000, 1500, 400, 2000], audits: 'Daily', own: ['Autopilot with daily limits', 'Conflicting product facts', 'Priority support'] },
];
const Check = ({ on }: { on: boolean }) => (on ? <span className="rv-t-success" aria-label="Included"><s-icon type="check" size="small" tone="success" /></span> : <span className="rv-muted" aria-label="Not included">—</span>);

export function Billing() {
  const { state, dispatch, isLive } = useStore(); const toast = useToast(); const b = state.billing;
  const [interval, setInterval] = useState<'monthly' | 'yearly'>('monthly');
  const cur = PLANS.findIndex((p) => p.id === b.planId); const plan = PLANS[cur]; const pending = b.pendingPlanId ? PLANS.find((p) => p.id === b.pendingPlanId) : null;
  const price = (p: number) => (interval === 'yearly' ? Math.round(p * 0.8) : p);
  const hot = b.allowances.filter((a) => a.used / a.limit >= 0.8);
  const features = PLANS.flatMap((p, i) => p.own.map((f) => ({ f, from: i })));
  const compare: { label: string; cells: (string | boolean)[] }[] = [
    { label: 'Price / month', cells: PLANS.map((p) => (p.price ? fmtMoney(price(p.price)) : 'Free')) },
    { label: 'Audit frequency', cells: PLANS.map((p) => p.audits) },
    ...b.allowances.map((a, i) => ({ label: a.label, cells: PLANS.map((p) => p.limits[i].toLocaleString()) })),
    ...features.map(({ f, from }) => ({ label: f, cells: PLANS.map((_, i) => i >= from) })),
  ];
  return (
    <Page heading="Billing" description="Manage your plan, usage and billing interval.">
      <NotConnectedNotice>Your plan and usage are not read from Shopify Billing yet, so the plan shown here may not be your real one, and a plan cannot be changed from this page.</NotConnectedNotice>
      {pending && <Notice tone="info" heading={`Confirm change to ${pending.name}`}><s-paragraph>{fmtMoney(price(pending.price))} a month through the Shopify Billing API, prorated from today. Allowances change immediately. No charge is made in this preview.</s-paragraph><s-button slot="primary-action" variant="primary" onClick={() => { dispatch({ type: 'CONFIRM_PLAN' }); toast(`Plan changed to ${pending.name}`); }}>Confirm</s-button><s-button slot="secondary-actions" onClick={() => dispatch({ type: 'CANCEL_PLAN_CHANGE' })}>Cancel</s-button></Notice>}
      {hot.length > 0 && !pending && <Notice tone="warning" heading={`${hot.map((a) => a.label).join(', ')} ${hot.length === 1 ? 'is' : 'are'} at 80% or more`}><s-paragraph>Usage resets on {fmtDate(b.renewsOn)}. Upgrade to raise the limit now.</s-paragraph></Notice>}

      <Card source={'Shopify billing and your usage in Rankvora'} title="Account info">
        <div className="rv-col" style={{ gap: 16 }}>
          <div className="rv-row" style={{ gap: 48, alignItems: 'flex-start' }}>
            <div className="rv-col" style={{ gap: 6 }}><span className="rv-muted">Current plan</span><span className="rv-row" style={{ gap: 8 }}><span className="rv-strong" style={{ fontSize: 15 }}>{plan.name}</span><Pill>{interval === 'yearly' ? 'Yearly' : 'Monthly'}</Pill><Pill tone="warning">Test billing</Pill></span></div>
            <div className="rv-col" style={{ gap: 6 }}><span className="rv-muted">Next quota reset date</span><span className="rv-strong" style={{ fontSize: 15 }}>{fmtDate(b.renewsOn, { day: '2-digit', month: 'short', year: 'numeric' })}</span></div>
            <div className="rv-col" style={{ gap: 6 }}><span className="rv-muted">Billed through</span><span className="rv-strong" style={{ fontSize: 15 }}>Shopify invoice</span></div>
          </div>
          <hr className="rv-divider" />
          <div className="rv-grid rv-g2" style={{ gap: '18px 32px' }}>{b.allowances.map((a) => { const pct = Math.min(100, Math.round((a.used / a.limit) * 100)); return <div key={a.key} className="rv-col" style={{ gap: 8 }}><span>{a.label} quota</span><Bar value={a.used} max={a.limit} tone={pct >= 80 ? 'warning' : 'info'} label={`${a.label}: ${pct}% used`} /><span className="rv-muted">{a.used.toLocaleString()} of {a.limit.toLocaleString()} {a.unit.split(' / ')[0]} used · {pct}%</span></div>; })}</div>
        </div>
      </Card>

      <div className="rv-row" style={{ justifyContent: 'center', gap: 10 }}><Tabs inCard label="Billing interval" active={interval} onChange={(id) => setInterval(id as 'monthly' | 'yearly')} tabs={[{ id: 'monthly', label: 'Monthly' }, { id: 'yearly', label: 'Yearly' }]} /><Pill tone="success">Save 20% yearly</Pill></div>

      <Card flush>
        <div className="rv-plans">{PLANS.map((p, i) => (
          <div key={p.id} className={`rv-plan-col${i === cur ? ' current' : ''}`}>
            <div className="rv-row" style={{ gap: 8 }}><span className="rv-h3">{p.name}</span>{i === cur && <Pill tone="info">Current</Pill>}</div>
            <p className="rv-muted" style={{ margin: 0, minHeight: 38 }}>{p.blurb}</p>
            <div className="rv-price">{p.price ? fmtMoney(price(p.price)) : 'Free'}{p.price > 0 && <small> / month{interval === 'yearly' ? ', billed yearly' : ''}</small>}</div>
            <div className="rv-col" style={{ gap: 2, marginTop: 8 }}><span className="rv-muted">Audited URLs</span><span className="rv-strong" style={{ fontSize: 17 }}>{p.limits[0].toLocaleString()}</span></div>
            <div>{i === cur ? <s-button disabled>Current plan</s-button> : <s-button variant={i === cur + 1 ? 'primary' : 'secondary'} disabled={isLive} onClick={() => dispatch({ type: 'CHANGE_PLAN', planId: p.id })}>{i > cur ? `Upgrade to ${p.name}` : `Downgrade to ${p.name}`}</s-button>}</div>
            <div className="rv-col" style={{ gap: 8 }}><span>{i === 0 ? `What’s in ${p.name}:` : `All ${PLANS[i - 1].name} features, plus:`}</span><ul className="rv-feature">{p.own.map((f) => <li key={f}><s-icon type="check" size="small" tone="success" />{f}</li>)}</ul></div>
          </div>))}</div>
      </Card>

      <Card title="Compare plans" flush>
        <div className="rv-scroll-x"><table className="rv-compare"><thead><tr><th scope="col">Feature</th>{PLANS.map((p, i) => <th key={p.id} scope="col">{p.name}{i === cur ? ' (current)' : ''}</th>)}</tr></thead>
          <tbody>{compare.map((row) => <tr key={row.label}><th scope="row">{row.label}</th>{row.cells.map((c, i) => <td key={i} className={i === cur ? 'current' : undefined}>{typeof c === 'boolean' ? <Check on={c} /> : c}</td>)}</tr>)}</tbody></table></div>
      </Card>

      <p className="rv-muted" style={{ margin: 0 }}>Prices in USD. Charges appear on your Shopify invoice. Plans and charges are fictional in this preview; nothing is billed.</p>
    </Page>
  );
}
