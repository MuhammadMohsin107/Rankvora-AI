import { Page, Card } from '../../components/viz';
import { NotConnectedNotice } from '../../components/NotConnected';

export function Billing() {
  return (
    <Page heading="Billing" description="Your plan and usage.">
      <NotConnectedNotice>Rankvora does not read a plan or usage from Shopify billing yet, so this page shows no plan, prices, usage limits or renewal date. Nothing here is billed or can be changed.</NotConnectedNotice>
      <Card title="Plan and usage"><div className="rv-empty">Not measured. Plan, usage and renewal details will appear here once billing is connected.</div></Card>
    </Page>
  );
}
