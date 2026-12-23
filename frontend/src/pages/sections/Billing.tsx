import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Page, Card, Tabs, Pill, Bar, Notice } from '../../components/viz';
import { Dialog } from '../../components/Dialog';
import { InlineSkeleton } from '../../components/Skeleton';
import { useToast } from '../../host/Toast';
import { openOutsideAdmin } from '../../lib/embedded';
import { fmtDate, fmtMoney, fmtNum } from '../../lib/format';
import { useLoaded } from '../../data/useLoaded';
import { describeFailure } from '../../state/backendSync';
import { changePlan, fetchBilling, type BillingInterval, type BillingStatus, type PlanId, type PlanView } from '../../data/billing.repository';

const Check = ({ on }: { on: boolean }) => (on ? <span className="rv-t-success" aria-label="Included"><s-icon type="check" size="small" tone="success" /></span> : <span className="rv-muted" aria-label="Not included">—</span>);

/** A price as the merchant will be charged it: whole dollars when whole, cents otherwise. */
const money = (n: number) => (Number.isInteger(n) ? fmtMoney(n) : new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(n));

function priceOf(p: PlanView, interval: BillingInterval): number {
  return interval === 'yearly' && p.yearlyMonthlyPrice !== null ? p.yearlyMonthlyPrice : p.monthlyPrice;
}

export function Billing() {
  const { data, problem, loading, reload } = useLoaded(fetchBilling);
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const [interval, setInterval] = useState<BillingInterval>('monthly');
  const [working, setWorking] = useState<PlanId | null>(null);
  const [confirmFree, setConfirmFree] = useState(false);
  const [back, setBack] = useState(false);

  // Shopify sends the merchant back here after the approval page. The plan shown is whatever Shopify now says, read
  // fresh on this load, so the page never claims an approval that did not happen.
  useEffect(() => {
    if (!params.has('subscribed')) return;
    setBack(true);
    const next = new URLSearchParams(params); next.delete('subscribed'); setParams(next, { replace: true });
  }, [params, setParams]);

  // The yearly tab opens on the interval the store already pays by.
  const [seeded, setSeeded] = useState(false);
  useEffect(() => {
    if (data && !seeded) { setSeeded(true); if (data.current.interval) setInterval(data.current.interval); }
  }, [data, seeded]);

  if (loading && !data) return <Page heading="Billing" description="Manage your plan, usage and billing interval."><Card><InlineSkeleton label="Asking Shopify which plan this store is on" /></Card></Page>;
  if (problem || !data) return <Page heading="Billing" description="Manage your plan, usage and billing interval."><Notice tone="critical" heading="Billing could not be read"><s-paragraph>{problem ?? 'The server did not answer.'}</s-paragraph><s-button slot="primary-action" onClick={reload}>Try again</s-button></Notice></Page>;

  const b: BillingStatus = data;
  const cur = Math.max(0, b.plans.findIndex((p) => p.id === b.current.planId)); const plan = b.plans[cur]!;
  const hot = b.usage.filter((u) => u.limit > 0 && u.used / u.limit >= 0.8);
  const features = b.plans.flatMap((p, i) => p.features.map((f) => ({ f, from: i })));
  const unique = features.filter((x, i) => features.findIndex((y) => y.f === x.f) === i);
  const compare: { label: string; cells: (string | boolean)[] }[] = [
    { label: 'Price / month', cells: b.plans.map((p) => (p.monthlyPrice ? money(priceOf(p, interval)) : 'Free')) },
    ...b.usage.map((u) => ({ label: `${u.label} / month`, cells: b.plans.map((p) => fmtNum(p.limits[u.key])) })),
    ...unique.map(({ f, from }) => ({ label: f, cells: b.plans.map((_, i) => i >= from) })),
  ];

  const choose = async (p: PlanView) => {
    if (p.id === 'free') { setConfirmFree(true); return; }
    setWorking(p.id);
    try {
      const { confirmationUrl } = await changePlan(p.id, interval);
      // Nothing has changed yet: Shopify's own page is where the merchant approves the charge.
      if (confirmationUrl) openOutsideAdmin(confirmationUrl);
    } catch (error) {
      toast(describeFailure(error), { error: true, force: true });
    } finally { setWorking(null); }
  };
  const cancelToFree = async () => {
    setConfirmFree(false); setWorking('free');
    try { await changePlan('free', 'monthly'); toast('You are back on the Free plan'); reload(); }
    catch (error) { toast(describeFailure(error), { error: true, force: true }); }
    finally { setWorking(null); }
  };

  return (
    <Page heading="Billing" description="Manage your plan, usage and billing interval.">
      {back && <Notice tone="info" heading="Back from Shopify"><s-paragraph>The plan below is what Shopify reports now. If you approved the charge it shows here; if you declined, nothing changed.</s-paragraph></Notice>}
      {!b.shopConnected && <Notice tone="warning" heading="Connect your Shopify store to change plan"><s-paragraph>Plans are billed through Shopify, so a plan can only be bought for a connected store. You are on Free.</s-paragraph></Notice>}
      {b.testCharges && b.shopConnected && <Notice tone="info" heading="Test charges"><s-paragraph>Plans can be approved here, but Rankvora is not billing for real yet: the charge is a Shopify test charge and nothing appears on an invoice.</s-paragraph></Notice>}
      {hot.length > 0 && <Notice tone="warning" heading={`${hot.map((u) => u.label).join(' and ')} ${hot.length === 1 ? 'is' : 'are'} at 80% or more`}><s-paragraph>Allowances reset on {fmtDate(b.period.end)}. Upgrade to raise them now.</s-paragraph></Notice>}

      <Card source="Shopify billing, and your usage counted by Rankvora" title="Account info">
        <div className="rv-col" style={{ gap: 16 }}>
          <div className="rv-row" style={{ gap: 48, alignItems: 'flex-start' }}>
            <div className="rv-col" style={{ gap: 6 }}><span className="rv-muted">Current plan</span><span className="rv-row" style={{ gap: 8 }}><span className="rv-strong" style={{ fontSize: 15 }}>{plan.name}</span>{b.current.interval && <Pill>{b.current.interval === 'yearly' ? 'Yearly' : 'Monthly'}</Pill>}{b.current.test && <Pill tone="warning">Test charge</Pill>}</span></div>
            <div className="rv-col" style={{ gap: 6 }}><span className="rv-muted">Allowances reset on</span><span className="rv-strong" style={{ fontSize: 15 }}>{fmtDate(b.period.end, { day: '2-digit', month: 'short', year: 'numeric' })}</span></div>
            {b.current.renewsOn && <div className="rv-col" style={{ gap: 6 }}><span className="rv-muted">Plan renews on</span><span className="rv-strong" style={{ fontSize: 15 }}>{fmtDate(b.current.renewsOn, { day: '2-digit', month: 'short', year: 'numeric' })}</span></div>}
            <div className="rv-col" style={{ gap: 6 }}><span className="rv-muted">Billed through</span><span className="rv-strong" style={{ fontSize: 15 }}>{plan.monthlyPrice ? 'Shopify invoice' : 'Nothing to bill'}</span></div>
          </div>
          <hr className="rv-divider" />
          <div className="rv-grid rv-g2" style={{ gap: '18px 32px' }}>{b.usage.map((u) => { const pct = u.limit ? Math.min(100, Math.round((u.used / u.limit) * 100)) : 0; return <div key={u.key} className="rv-col" style={{ gap: 8 }}><span>{u.label} this month</span><Bar value={u.used} max={u.limit || 1} tone={pct >= 80 ? 'warning' : 'info'} label={`${u.label}: ${pct}% used`} /><span className="rv-muted">{fmtNum(u.used)} of {fmtNum(u.limit)} {u.unit.split(' / ')[0]} used · {pct}%</span></div>; })}</div>
        </div>
      </Card>

      <div className="rv-row" style={{ justifyContent: 'center', gap: 10 }}><Tabs inCard label="Billing interval" active={interval} onChange={(id) => setInterval(id as BillingInterval)} tabs={[{ id: 'monthly', label: 'Monthly' }, { id: 'yearly', label: 'Yearly' }]} /><Pill tone="success">Save 20% yearly</Pill></div>

      <Card flush>
        <div className="rv-plans">{b.plans.map((p, i) => {
          const same = i === cur && (p.monthlyPrice === 0 || b.current.interval === interval);
          const label = same ? 'Current plan' : i === cur ? `Switch to ${interval} billing` : i > cur ? `Upgrade to ${p.name}` : `Downgrade to ${p.name}`;
          return (
            <div key={p.id} className={`rv-plan-col${i === cur ? ' current' : ''}`}>
              <div className="rv-row" style={{ gap: 8 }}><span className="rv-h3">{p.name}</span>{i === cur && <Pill tone="info">Current</Pill>}</div>
              <p className="rv-muted" style={{ margin: 0, minHeight: 38 }}>{p.blurb}</p>
              <div className="rv-price">{p.monthlyPrice ? money(priceOf(p, interval)) : 'Free'}{p.monthlyPrice > 0 && <small> / month{interval === 'yearly' && p.yearlyPrice !== null ? `, ${money(p.yearlyPrice)} billed yearly` : ''}</small>}</div>
              {b.usage.map((u) => <div key={u.key} className="rv-col" style={{ gap: 2, marginTop: 8 }}><span className="rv-muted">{u.label} / month</span><span className="rv-strong" style={{ fontSize: 17 }}>{fmtNum(p.limits[u.key])}</span></div>)}
              <div>{same ? <s-button disabled>Current plan</s-button> : <s-button variant={i === cur + 1 ? 'primary' : 'secondary'} disabled={!b.shopConnected || working !== null} loading={working === p.id} onClick={() => void choose(p)}>{label}</s-button>}</div>
              <div className="rv-col" style={{ gap: 8 }}><span>{i === 0 ? `What’s in ${p.name}:` : `All ${b.plans[i - 1]!.name} features, plus:`}</span><ul className="rv-feature">{p.features.map((f) => <li key={f}><s-icon type="check" size="small" tone="success" />{f}</li>)}</ul></div>
            </div>
          );
        })}</div>
      </Card>

      <Card title="Compare plans" flush>
        <div className="rv-scroll-x"><table className="rv-compare"><thead><tr><th scope="col">Feature</th>{b.plans.map((p, i) => <th key={p.id} scope="col">{p.name}{i === cur ? ' (current)' : ''}</th>)}</tr></thead>
          <tbody>{compare.map((row) => <tr key={row.label}><th scope="row">{row.label}</th>{row.cells.map((c, i) => <td key={i} className={i === cur ? 'current' : undefined}>{typeof c === 'boolean' ? <Check on={c} /> : c}</td>)}</tr>)}</tbody></table></div>
      </Card>

      <p className="rv-muted" style={{ margin: 0 }}>Prices in USD. Paid plans are charged by Shopify and appear on your Shopify invoice. Every plan includes every feature; plans differ in how many analyses and saved fixes you get each month.</p>

      <Dialog open={confirmFree} onClose={() => setConfirmFree(false)} heading="Go back to the Free plan?" footer={<><s-button onClick={() => setConfirmFree(false)}>Keep {plan.name}</s-button><s-button variant="primary" tone="critical" onClick={() => void cancelToFree()}>Cancel subscription</s-button></>}>
        <p style={{ margin: 0 }}>Your {plan.name} subscription is cancelled at Shopify, prorated, and the Free allowances apply from now. Nothing you have already saved is undone.</p>
      </Dialog>
    </Page>
  );
}
