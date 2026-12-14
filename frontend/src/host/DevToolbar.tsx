import { useNavigate } from 'react-router-dom';
import { useStore } from '../state/store';
import { SCENARIOS } from '../state/scenarios';
import type { ScenarioId } from '../state/types';
import { useToast } from './Toast';

// Preview-only developer controls. Lives outside the merchant application surface.
export function DevToolbar() {
  const { state, dispatch } = useStore();
  const navigate = useNavigate();
  const toast = useToast();
  const apply = (id: ScenarioId) => {
    dispatch({ type: 'RESET', scenario: id });
    navigate(id === 'first-install' ? '/onboarding' : id === 'scan-running' ? '/dashboard/audits/scan-015' : '/dashboard');
    toast(`Scenario loaded: ${SCENARIOS.find((s) => s.id === id)?.label}`);
  };
  return (
    <div className="devbar" role="region" aria-label="Preview scenario controls">
      <strong>Preview</strong>
      <span>Demo · Test data · No Shopify account, API or AI calls</span>
      <label>Scenario
        <select value={state.scenario} onChange={(e) => apply(e.target.value as ScenarioId)} aria-label="Demo scenario">
          {SCENARIOS.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
        </select>
      </label>
      <label><input type="checkbox" checked={state.flags.loadingDemo} onChange={(e) => dispatch({ type: 'SET_FLAG', key: 'loadingDemo', value: e.target.checked })} /> Loading state</label>
      <label><input type="checkbox" checked={state.flags.errorDemo} onChange={(e) => dispatch({ type: 'SET_FLAG', key: 'errorDemo', value: e.target.checked })} /> Error state</label>
      <span className="spacer" />
      <span className="status">{SCENARIOS.find((s) => s.id === state.scenario)?.description}</span>
      <button type="button" onClick={() => { dispatch({ type: 'RESET', scenario: 'returning' }); navigate('/dashboard'); toast('Demo data reset to the original fixtures'); }}>Reset demo</button>
    </div>
  );
}
