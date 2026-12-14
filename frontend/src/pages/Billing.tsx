import { useState } from 'react';
import AppPage from '../components/polaris/AppPage';
import Banner from '../components/polaris/Banner';
import Panel from '../components/dashboard/Panel';
import { planInfo } from '../data/plan';
import Tabs from '../components/ui/Tabs';

interface PlanTier {
  id: string;
  name: string;
  price: number;
  blurb: string;
  audits: string;
  features: string[];
}

const PLANS: PlanTier[] = [
  {
    id: 'free',
    name: 'Free',
    price: 0,
    blurb: 'Audits and dashboard for your store.',
    audits: 'On demand & scheduled',
    features: ['Audits and health scores', 'Dashboard and CSV export', 'Issue evidence and recommendations'],
  },
  {
    id: 'growth',
    name: 'Growth',
    price: 79,
    blurb: 'Prepared fixes, rules, and AI Content Studio.',
    audits: 'Daily',
    features: ['Prepared fixes with approval and undo', 'Rules for titles, descriptions, and alt text', 'AI Content Studio & prompt tracking'],
  },
  {
    id: 'scale',
    name: 'Scale',
    price: 199,
    blurb: 'Large catalogs and priority support.',
    audits: 'Daily',
    features: ['High-volume catalog checks', 'Priority support'],
  },
];

export default function Billing() {
  const [interval, setInterval] = useState<'monthly' | 'yearly'>('monthly');
  const currentId = planInfo.name.toLowerCase();
  const price = (p: number) => (interval === 'yearly' ? Math.round(p * 0.8) : p);

  return (
    <AppPage heading="Billing">
      <div className="rv-stack">
        <Banner tone="info" heading="Billing integration not configured">
          <s-text>
            Your store is currently on the <strong>{planInfo.name}</strong> tier. Plan upgrades via the Shopify Billing API are not enabled on this server yet.
          </s-text>
        </Banner>

        <Panel title="Account info">
          <div className="rv-row" style={{ gap: 48, alignItems: 'flex-start' }}>
            <div className="rv-col" style={{ gap: 6 }}>
              <span className="rv-muted">Current plan</span>
              <span className="rv-row" style={{ gap: 8 }}>
                <span className="rv-strong" style={{ fontSize: 15 }}>{planInfo.name}</span>
                <s-badge tone="info">Active</s-badge>
              </span>
            </div>
            <div className="rv-col" style={{ gap: 6 }}>
              <span className="rv-muted">Billed through</span>
              <span className="rv-strong" style={{ fontSize: 15 }}>Shopify invoice</span>
            </div>
          </div>
        </Panel>

        <div className="rv-row" style={{ justifyContent: 'center', gap: 10 }}>
          <Tabs
            label="Billing interval"
            active={interval}
            onChange={(id) => setInterval(id as 'monthly' | 'yearly')}
            tabs={[{ id: 'monthly', label: 'Monthly' }, { id: 'yearly', label: 'Yearly' }]}
          />
          <s-badge tone="success">Save 20% yearly</s-badge>
        </div>

        <s-section padding="none" accessibilityLabel="Plans">
          <div className="rv-plans">
            {PLANS.map((p) => {
              const isCurrent = p.id === currentId;
              return (
                <div key={p.id} className={`rv-plan-col${isCurrent ? ' current' : ''}`}>
                  <div className="rv-row" style={{ gap: 8 }}>
                    <span className="rv-h3">{p.name}</span>
                    {isCurrent && <s-badge tone="info">Current</s-badge>}
                  </div>
                  <p className="rv-muted" style={{ margin: 0, minHeight: 38 }}>{p.blurb}</p>
                  <div className="rv-price">
                    {p.price ? `$${price(p.price)}` : 'Free'}
                    {p.price > 0 && <small> / month{interval === 'yearly' ? ', billed yearly' : ''}</small>}
                  </div>
                  <div className="rv-col" style={{ gap: 2, marginTop: 4 }}>
                    <span className="rv-muted">Audit frequency</span>
                    <span className="rv-strong">{p.audits}</span>
                  </div>
                  <div>
                    <s-button disabled>{isCurrent ? 'Current plan' : 'Unavailable'}</s-button>
                  </div>
                  <ul className="rv-feature">
                    {p.features.map((f) => (
                      <li key={f}>
                        <s-icon type="check" size="small" tone="success" />
                        {f}
                      </li>
                    ))}
                  </ul>
                </div>
              );
            })}
          </div>
        </s-section>
      </div>
    </AppPage>
  );
}

