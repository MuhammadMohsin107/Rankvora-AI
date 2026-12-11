import Panel from '../dashboard/Panel';
import Button from '../polaris/Button';

/** The way from the AI Discovery dashboard to what each assistant actually says. */
export default function AiVisibilityLink() {
  return (
    <Panel
      title="AI visibility"
      subtitle="Ask ChatGPT, Gemini, Claude and Perplexity your shoppers’ questions, see what they say about your brand, and what they search for."
    >
      {/* At the foot, so the buttons of the cards beside this one line up. */}
      <div className="mt-auto px-4 pb-4 pt-3">
        <Button variant="secondary" to="/ai-visibility">Open AI visibility</Button>
      </div>
    </Panel>
  );
}
