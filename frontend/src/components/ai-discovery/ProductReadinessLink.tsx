import Panel from '../dashboard/Panel';
import Button from '../polaris/Button';

/** The way from the AI Discovery dashboard to the product-by-product work. */
export default function ProductReadinessLink() {
  return (
    <Panel
      title="Product readiness"
      subtitle="Missing product details for AI shopping"
    >
      {/* At the foot, so the buttons of the cards beside this one line up. */}
      <div className="mt-auto px-4 pb-4 pt-3">
        <Button variant="secondary" to="/product-readiness">Open product readiness</Button>
      </div>
    </Panel>
  );
}
