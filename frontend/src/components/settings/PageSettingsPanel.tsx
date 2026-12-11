import { useEffect, useState } from 'react';
import { ShieldCheck } from 'lucide-react';
import {
  Field,
  SelectInput,
  TextInput,
  ToggleRow,
  settingsCard,
} from './SettingsPrimitives';
import type {
  PageSettingField,
  PageSettingValue,
  PageSettingsDefinition,
} from '../../data/pageSettings.registry';
import Button from '../../components/polaris/Button';
import Banner from '../polaris/Banner';

interface PageSettingsPanelProps {
  open: boolean;
  definition: PageSettingsDefinition;
  values: Record<string, PageSettingValue>;
  onClose: () => void;
  onChange: (key: string, value: PageSettingValue) => void;
  onReset: () => void;
  /** Saves and closes. Rejects when nothing was saved, which keeps the panel open to say so. */
  onSave: () => void | Promise<void>;
  /**
   * A configuration surface belonging to one sub-pillar, rendered above the generic fields.
   *
   * Image Alt Text's template builder lives here rather than on the page. It is something a
   * merchant sets once and rarely revisits, so on the page it pushed the score, the findings and
   * the evidence table below the fold every single visit — while the panel is exactly where a
   * "set it and forget it" control belongs, next to Re-analyze.
   *
   * It owns its own save, so the footer's Save applies to the generic fields only.
   */
  children?: React.ReactNode;
}

function renderField(field: PageSettingField, value: PageSettingValue, onChange: (value: PageSettingValue) => void) {
  // Where this setting's value comes from. The field's own label is drawn by Polaris, so this row only
  // carries the source, above the field it describes.
  const sourceChip = (
    <div className="mb-1 flex justify-end">
      <span className="rounded-md bg-surface-100 px-1.5 py-px text-[10.5px] font-medium text-surface-600">
        {field.source}
      </span>
    </div>
  );

  if (field.type === 'toggle') {
    return (
      <div key={field.key} className="border-b border-surface-200/60 pb-2 last:border-b-0 last:pb-0">
        <ToggleRow
          id={field.key}
          label={field.label}
          description={field.help}
          checked={Boolean(value)}
          onChange={(next) => onChange(next)}
        />
        <div className="flex items-center gap-1 text-[10.5px] font-medium text-surface-500">
          <ShieldCheck size={11} aria-hidden="true" />
          {field.source}
        </div>
      </div>
    );
  }

  if (field.type === 'select') {
    const fallback = field.defaultValue ?? field.options?.[0] ?? '';
    return (
      <div key={field.key} className="py-2">
        {sourceChip}
        <Field label={field.label} htmlFor={field.key} hint={field.help}>
          <SelectInput
            id={field.key}
            value={String(value ?? fallback)}
            options={field.options ?? []}
            onChange={(next) => onChange(next)}
          />
        </Field>
      </div>
    );
  }

  const inputValue = typeof value === 'string' ? value : '';

  return (
    <div key={field.key} className="py-2">
      {sourceChip}
      <Field label={field.label} htmlFor={field.key} hint={field.help}>
        <TextInput
          id={field.key}
          value={inputValue}
          placeholder={field.placeholder}
          // The field has no length limit of its own, so the limit is held by cutting what is past it.
          onChange={(next) => onChange(field.maxLength ? next.slice(0, field.maxLength) : next)}
        />
      </Field>
    </div>
  );
}

export default function PageSettingsPanel({
  open,
  definition,
  values,
  onClose,
  onChange,
  onReset,
  onSave,
  children,
}: PageSettingsPanelProps) {
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  // A failure belongs to the attempt that made it, not to the next time the panel is opened.
  useEffect(() => { if (!open) setFailed(false); }, [open]);

  if (!open) return null;

  // A panel holding only a builder has nothing of its own to reset or save.
  const editable = definition.sections.length > 0;

  const save = async () => {
    setSaving(true);
    setFailed(false);
    try {
      await onSave();
    } catch {
      setFailed(true);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end" role="presentation">
      <button type="button" className="absolute inset-0 bg-surface-950/25" onClick={onClose} aria-label="Close settings panel" />
      <aside
        role="dialog"
        aria-modal="true"
        aria-labelledby="page-settings-title"
        className="relative flex h-full w-full max-w-2xl flex-col border-l border-surface-200 bg-surface-0 shadow-2xl"
      >
        <header className="flex items-start justify-between gap-3 border-b border-surface-200 px-4 py-3">
          <div>
            <h2 id="page-settings-title" className="text-[14px] font-semibold tracking-[-0.01em] text-surface-950">{definition.title}</h2>
            {editable && <p className="mt-0.5 text-[11.5px] text-surface-500">Saved changes apply from the next analysis.</p>}
          </div>
          <Button variant="ghost" icon="x" onClick={onClose} accessibilityLabel="Close page settings" />
        </header>

        <div className="flex-1 space-y-3 overflow-y-auto bg-surface-50 px-4 py-3">
          {failed && (
            <Banner tone="critical" heading="These settings were not saved">
              Check your connection and try again.
            </Banner>
          )}
          {children}
          {definition.sections.map((section) => (
            <section key={section.id} className={`${settingsCard} overflow-hidden`}>
              <div className="px-4 pt-3.5">
                <h3 className="text-[13px] font-semibold tracking-[-0.01em] text-surface-950">{section.title}</h3>
              </div>
              <div className="px-4 pb-3 pt-1">
                {section.fields.map((field) => renderField(field, values[field.key], (next) => onChange(field.key, next)))}
              </div>
            </section>
          ))}
        </div>

        <footer className="flex items-center justify-between gap-2 border-t border-surface-200 bg-surface-50 px-4 py-2.5">
          {editable ? (
            <>
              <Button variant="ghost" onClick={onReset}>
                Reset defaults
              </Button>
              <div className="flex items-center gap-1.5">
                <Button variant="secondary" onClick={onClose}>
                  Cancel
                </Button>
                <Button variant="primary" onClick={() => void save()} loading={saving}>
                  Save settings
                </Button>
              </div>
            </>
          ) : (
            <div className="ml-auto">
              <Button variant="secondary" onClick={onClose}>
                Close
              </Button>
            </div>
          )}
        </footer>
      </aside>
    </div>
  );
}
