import Panel from '../dashboard/Panel';
import Button from '../polaris/Button';

/** The way from the AI Discovery dashboard to the product-by-product work. */
export default function ProductReadinessLink() {
  return (
    <Panel
      title="Product readiness"
      subtitle="See which products AI shopping cannot use well, add the missing details, write answers into descriptions, and download your product data."
    >
      {/* At the foot, so the buttons of the cards beside this one line up. */}
      <div className="mt-auto px-4 pb-4 pt-3">
        <Button variant="secondary" to="/product-readiness">Open product readiness</Button>
      </div>
    </Panel>
  );
}
