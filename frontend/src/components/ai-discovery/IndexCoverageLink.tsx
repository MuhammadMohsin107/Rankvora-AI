import Panel from '../dashboard/Panel';
import Button from '../polaris/Button';

/** The way from the AI Discovery dashboard to what Google has indexed. */
export default function IndexCoverageLink() {
  return (
    <Panel
      title="Index coverage"
      subtitle="Sitemap pages vs. Google’s index"
    >
      {/* At the foot, so the buttons of the cards beside this one line up. */}
      <div className="mt-auto px-4 pb-4 pt-3">
        <Button variant="secondary" to="/index-coverage">Open index coverage</Button>
      </div>
    </Panel>
  );
}
