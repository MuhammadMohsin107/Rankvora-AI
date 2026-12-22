import { SRC } from '../../state/sources';
import { useStore } from '../../state/store';
import { findings } from '../../state/selectors';
import { Card } from '../../components/viz';
import { FindingsList } from './shared';

/**
 * Questions & answers. Saving questions and answers is not connected to the Shopify store yet, so there is nothing to list
 * and no control that would only be refused. Rankvora never invents questions or answers.
 */
export function Questions() {
  const { state } = useStore();
  return (
    <>
      <Card source="Your store" title="Questions & answers" subtitle="The questions your customers ask, the answer for each and the page it is shown on.">
        <div className="rv-empty">Saving questions and answers is not connected to your Shopify store yet, so this list is empty and cannot be edited. Rankvora does not invent questions or answers for you. To measure whether assistants name your store for a real shopper question, add it under AI visibility.<div style={{ marginTop: 12 }}><s-button href="/ai/visibility">Open AI visibility</s-button></div></div>
      </Card>
      <Card source={SRC.audit} title="Answer findings" subtitle="Unanswered questions, missing FAQ markup and buried answers"><FindingsList items={findings(state, { subArea: 'answerable-qa' })} /></Card>
    </>
  );
}
