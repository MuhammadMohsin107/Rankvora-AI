import { useState } from 'react';
import Panel from '../dashboard/Panel';
import { SwitchField } from '../polaris/fields';
import { useToast } from '../Toast';
import { describeError, saveEngines, type Engine, type EngineId } from '../../data/aiVisibility.repository';

/** Which assistants the store's questions are put to. One that has no API key is shown, and cannot be chosen. */
export default function EnginesPanel({ engines, onChange, className = '' }: { engines: Engine[]; onChange: () => void; className?: string }) {
  const toast = useToast();
  const [saving, setSaving] = useState(false);
  const chosen = engines.filter((engine) => engine.selected && engine.configured).map((engine) => engine.id);

  const toggle = async (id: EngineId, on: boolean) => {
    const next = on ? [...chosen, id] : chosen.filter((entry) => entry !== id);
    if (next.length === 0) {
      toast('Keep at least one assistant switched on.', { error: true });
      onChange();
      return;
    }
    setSaving(true);
    try {
      await saveEngines(next);
      toast(`${engines.find((engine) => engine.id === id)!.label} ${on ? 'will be asked' : 'will not be asked'}.`);
    } catch (error) {
      toast(describeError(error), { error: true });
    } finally {
      setSaving(false);
      onChange();
    }
  };

  return (
    <Panel title="Assistants" subtitle="Each one switched on is another paid call for every question." className={className}>
      <ul className="grid gap-2.5 px-4 pb-4 pt-3 @md:grid-cols-2">
        {engines.map((engine) => (
          <li key={engine.id} className="rounded-lg border border-surface-200 px-3 py-2.5">
            <SwitchField
              label={engine.label}
              checked={engine.selected && engine.configured}
              disabled={!engine.configured || saving}
              onChange={(on) => void toggle(engine.id, on)}
              details={
                engine.configured
                  ? `${engine.model} · ${engine.webSearch ? 'with web search' : 'without web search'}`
                  : 'Not set up on this server yet.'
              }
            />
          </li>
        ))}
      </ul>
    </Panel>
  );
}
