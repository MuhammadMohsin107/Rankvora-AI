import { useState } from 'react';
import { X } from 'lucide-react';
import { draftWithAi, type AiDraft, type Capabilities, type ResourceHit } from '../../data/contentStudio.repository';
import Panel from '../dashboard/Panel';
import { ConfirmDialog } from '../fix-center/Modal';
import Button from '../polaris/Button';
import { TextAreaField } from '../polaris/fields';
import ResourcePicker from './ResourcePicker';
import { isRewrite, messageOf, hintClass, type DraftForm } from './studio';

const MAX_PRODUCTS = 5;

/** Asks for a first draft. Nothing is saved until the merchant saves it. */
export default function AiPanel({
  form,
  capabilities,
  onDraft,
  wantsQa = false,
}: {
  form: DraftForm;
  capabilities: Capabilities | null;
  onDraft: (draft: AiDraft) => void;
  /** Ticks the questions and answers option to begin with. */
  wantsQa?: boolean;
}) {
  const [instructions, setInstructions] = useState('');
  const [includeQa, setIncludeQa] = useState(wantsQa);
  const [products, setProducts] = useState<ResourceHit[]>([]);
  const [choosing, setChoosing] = useState(false);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const rewrite = isRewrite(form.type);
  const blocker = rewrite && !form.target
    ? `Choose the ${form.type} first.`
    : form.pageKind === 'comparison' && products.length < 2
      ? 'Choose at least two products to compare.'
      : null;

  const run = async () => {
    setAsking(false);
    setBusy(true);
    setError(null);
    try {
      onDraft(await draftWithAi({
        type: form.type,
        ...(form.type === 'page' ? { pageKind: form.pageKind } : {}),
        title: form.title,
        keyword: form.keyword,
        instructions,
        ...(form.target && rewrite ? { targetId: form.target.id } : {}),
        ...(!rewrite && products.length > 0 ? { productIds: products.map((product) => product.id) } : {}),
        ...(form.type === 'product' && includeQa ? { includeQa: true } : {}),
      }));
    } catch (failure) {
      setError(messageOf(failure));
    } finally {
      setBusy(false);
    }
  };

  const toggle = (hit: ResourceHit) => setProducts((chosen) => {
    if (chosen.some((entry) => entry.id === hit.id)) return chosen.filter((entry) => entry.id !== hit.id);
    return chosen.length >= MAX_PRODUCTS ? chosen : [...chosen, hit];
  });

  return (
    <Panel title="Draft with AI" subtitle="Writes from your real store details. Check every claim before publishing.">
      <div className="flex flex-col gap-2.5 px-4 pb-3.5 pt-3">
        {!capabilities ? (
          <p className={hintClass}>AI drafting is not available until the studio’s settings load.</p>
        ) : !capabilities.ai.configured ? (
          <p className={hintClass}>AI drafting is not set up on this server. You can write the draft yourself; everything else works.</p>
        ) : (
          <>
            <TextAreaField label="What should it cover or avoid?" value={instructions} onChange={(value) => setInstructions(value.slice(0, 1000))} rows={2} />
            {form.type === 'product' && (
              <label className="flex cursor-pointer items-start gap-2 text-[12px] text-surface-800">
                <input type="checkbox" checked={includeQa} onChange={(event) => setIncludeQa(event.target.checked)} className="mt-0.5 accent-brand-600" />
                <span>Add a questions and answers section, answered only from product facts</span>
              </label>
            )}
            {!rewrite && (
              <div className="flex flex-col gap-1.5">
                {products.length > 0 && (
                  <ul className="flex flex-wrap gap-1" aria-label="Chosen products">
                    {products.map((product) => (
                      <li key={product.id} className="inline-flex max-w-full items-center gap-1 rounded-md bg-surface-100 py-0.5 pl-2 pr-1 text-[11.5px] text-surface-800">
                        <span className="truncate">{product.title}</span>
                        <button type="button" onClick={() => toggle(product)} aria-label={`Remove ${product.title}`} className="cursor-pointer rounded p-0.5 hover:bg-surface-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500">
                          <X size={11} aria-hidden="true" />
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
                {choosing ? (
                  <ResourcePicker type="product" label="Search products" selected={products.map((product) => product.id)} onPick={toggle} />
                ) : null}
                <div>
                  <Button variant="ghost" onClick={() => setChoosing((open) => !open)}>
                    {choosing ? 'Done choosing' : `Choose products to write about (up to ${MAX_PRODUCTS})`}
                  </Button>
                </div>
              </div>
            )}
            {blocker && <p className={hintClass}>{blocker}</p>}
            {error && <p role="alert" className="text-[12px] text-critical-700">{error}</p>}
            <div>
              <Button
                variant="secondary"
                loading={busy}
                disabled={Boolean(blocker)}
                onClick={() => (form.body.trim() ? setAsking(true) : void run())}
              >
                Draft with AI
              </Button>
            </div>
          </>
        )}
      </div>
      {asking && (
        <ConfirmDialog title="Replace what you have written?" confirmLabel="Replace" onConfirm={() => void run()} onCancel={() => setAsking(false)}>
          The AI draft takes the place of the text and search listing in the editor. Your saved copy does not change until you save.
        </ConfirmDialog>
      )}
    </Panel>
  );
}
