import { useState } from 'react';
import Panel from '../dashboard/Panel';
import Badge from '../polaris/Badge';
import Banner from '../polaris/Banner';
import Button from '../polaris/Button';
import { SelectField, SwitchField, TextField } from '../polaris/fields';
import { ConfirmDialog } from '../fix-center/Modal';
import { useLoad } from '../reports/useLoad';
import { useToast } from '../Toast';
import {
  fetchSchemaTemplate,
  fetchSchemaTemplates,
  previewSchemaTemplate,
  saveSchemaTemplate,
  type SchemaContextKind,
  type SchemaPreview,
  type SchemaTypeDefinition,
} from '../../data/schema.repository';
import {
  checkStorefrontSchema,
  fetchSchemaPublishState,
  fetchWholeSchemaCatalog,
  publishSchema,
  type SchemaPublishState,
  type StorefrontSchemaCheck,
  type TemplateReport,
} from '../../data/publishing.repository';
import { ActionError, LoadFailed, Loading, messageOf, Steps, when } from './shared';

const CONTEXTS: Record<SchemaContextKind, string> = {
  shop: 'Home page',
  product: 'Product pages',
  collection: 'Collection pages',
  article: 'Blog articles',
  page: 'Pages',
};
const CONTEXT_KINDS = Object.keys(CONTEXTS) as SchemaContextKind[];

/** Shown without asking: what most stores want. Everything else is behind "Show all types". */
const COMMON = new Set([
  'Organization:shop', 'WebSite:shop', 'Product:product', 'ProductGroup:product', 'BreadcrumbList:product',
  'CollectionPage:collection', 'BreadcrumbList:collection', 'BlogPosting:article', 'BreadcrumbList:article', 'BreadcrumbList:page',
]);

const keyOf = (type: string, context: SchemaContextKind) => `${type}:${context}`;

async function load() {
  const [state, catalog, templates] = await Promise.all([fetchSchemaPublishState(), fetchWholeSchemaCatalog(), fetchSchemaTemplates()]);
  return { state, catalog, templates };
}

function StatePanel({ state, onPublished }: { state: SchemaPublishState; onPublished: () => void }) {
  const toast = useToast();
  const [busy, setBusy] = useState<'publish' | 'remove' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const printable = state.report.some((entry) => entry.willOutput);

  const publish = async (remove: boolean) => {
    setBusy(remove ? 'remove' : 'publish');
    setError(null);
    try {
      await publishSchema(remove);
      setConfirmRemove(false);
      toast(remove ? 'Removed from your storefront' : 'Published to Shopify');
      onPublished();
    } catch (cause) {
      setError(messageOf(cause));
    } finally {
      setBusy(null);
    }
  };

  const live = state.publishedTypes.length > 0;

  return (
    <Panel
      title="On your storefront"
      subtitle="Publishing saves your enabled types to Shopify. The app embed in your theme prints them."
      actions={
        state.state === 'never' ? <Badge>Nothing published</Badge>
          : state.state === 'changed' ? <Badge tone="warning">Changes not published</Badge>
            : live ? <Badge tone="success">Published</Badge> : <Badge>Removed</Badge>
      }
    >
      <div className="space-y-3 px-4 pb-4 pt-3">
        {state.publishedAt && (
          <p className="text-[12px] text-surface-600">
            {live
              ? `Last published ${when(state.publishedAt)}: ${state.publishedTypes.map((entry) => `${entry.type} (${CONTEXTS[entry.context].toLowerCase()})`).join(', ')}.`
              : `Everything was removed ${when(state.publishedAt)}.`}
          </p>
        )}
        {!state.connected && <div><Banner tone="warning">Connect your Shopify store before publishing.</Banner></div>}
        <div className="flex flex-wrap gap-2">
          <Button
            loading={busy === 'publish'}
            disabled={!state.connected || busy !== null || !printable}
            onClick={() => void publish(false)}
          >
            Publish
          </Button>
          {state.themeEditorUrl && (
            <Button variant="secondary" href={state.themeEditorUrl} newTab>
              Switch on in theme editor
            </Button>
          )}
          {live && (
            <Button variant="danger" disabled={busy !== null || !state.connected} onClick={() => setConfirmRemove(true)}>
              Remove from storefront
            </Button>
          )}
        </div>
        {!printable && <p className="text-[11.5px] text-surface-500">Switch on at least one type below to publish.</p>}
        <ActionError message={error} />
        <Steps>
          <li>Publish here, and again after any change to a type or its fields.</li>
          <li>Once per theme: press “Switch on in theme editor”, turn on “Rankvora AI schema” under App embeds, and save.</li>
          <li>Check a page below.</li>
        </Steps>
        <Banner tone="info" heading="If “Rankvora AI schema” is not listed">
          It appears under App embeds once this app’s theme extension has been released, a one-time step for whoever runs the app.
          Rankvora AI cannot see from here whether it is switched on. The storefront check shows it.
        </Banner>
      </div>

      {confirmRemove && (
        <ConfirmDialog
          title="Remove Rankvora AI schema from your storefront?"
          confirmLabel="Remove"
          busy={busy === 'remove'}
          error={error}
          onCancel={() => { setConfirmRemove(false); setError(null); }}
          onConfirm={() => void publish(true)}
        >
          The app embed will print nothing until you publish again. Your templates stay saved, and your theme&rsquo;s own markup is not
          touched.
        </ConfirmDialog>
      )}
    </Panel>
  );
}

function Report({ report }: { report: TemplateReport }) {
  return (
    <div className="space-y-1 text-[11.5px] leading-[1.5]">
      {report.willOutput ? (
        <p className="text-surface-600"><span className="font-semibold text-surface-800">Prints:</span> {report.publishes.join(', ')}</p>
      ) : (
        <p className="text-warning-700">Nothing to print yet: no field is mapped to this type.</p>
      )}
      {report.missingRequired.length > 0 && (
        <p className="text-warning-700">
          <span className="font-semibold">Google also needs:</span> {report.missingRequired.join(', ')}. Without them there is no rich result.
        </p>
      )}
      {report.cannot.map((entry) => (
        <p key={entry.property} className="text-critical-700">
          <span className="font-semibold">Cannot print {entry.property}:</span> {entry.reason}
        </p>
      ))}
      {report.notes.map((note) => (
        <p key={note} className="text-surface-500">{note}</p>
      ))}
    </div>
  );
}

function TypeRow({
  type,
  context,
  enabled,
  report,
  saving,
  onToggle,
}: {
  type: SchemaTypeDefinition;
  context: SchemaContextKind;
  enabled: boolean;
  report: TemplateReport | undefined;
  saving: boolean;
  onToggle: (enabled: boolean) => void;
}) {
  const [preview, setPreview] = useState<SchemaPreview | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const showPreview = async () => {
    setPreviewing(true);
    setError(null);
    try {
      const template = await fetchSchemaTemplate(type.type, context);
      setPreview(await previewSchemaTemplate(type.type, context, { enabled: template.enabled, properties: template.properties }));
    } catch (cause) {
      setError(messageOf(cause));
    } finally {
      setPreviewing(false);
    }
  };

  return (
    <li className="space-y-1.5 py-2.5">
      <div>
        <SwitchField
          label={`${type.type} on ${CONTEXTS[context].toLowerCase()}`}
          details={type.description}
          checked={enabled}
          disabled={saving}
          onChange={onToggle}
        />
      </div>
      {enabled && report && <Report report={report} />}
      <div className="flex flex-wrap gap-2">
        <Button variant="ghost" loading={previewing} onClick={() => void showPreview()} accessibilityLabel={`Preview ${type.type} on ${context}`}>
          Preview
        </Button>
        <Button variant="ghost" to={`/seo/schema?context=${context}&type=${encodeURIComponent(type.type)}`} accessibilityLabel={`Change fields of ${type.type} on ${context}`}>
          Change fields
        </Button>
        {preview && (
          <Button variant="ghost" onClick={() => setPreview(null)}>
            Hide preview
          </Button>
        )}
      </div>
      <ActionError message={error} />
      {preview && (
        <div className="rounded-lg border border-surface-200 p-2.5">
          <p className="text-[11px] text-surface-500">
            From your data{preview.sample ? `: ${preview.sample.kind} “${preview.sample.title}”` : ''}. The storefront fills the same
            fields on every page of this kind.
          </p>
          <pre className="mt-2 max-h-72 overflow-auto rounded-md bg-surface-950 p-2.5 font-mono text-[10.5px] leading-[1.5] text-surface-100">
            {preview.jsonLd ? JSON.stringify(preview.jsonLd, null, 2) : 'Nothing resolved.'}
          </pre>
          {preview.omissions.map((entry) => (
            <p key={entry.property} className="mt-1 text-[11px] text-surface-500">
              <code className="font-semibold text-surface-700">{entry.property}</code> {entry.detail}
            </p>
          ))}
        </div>
      )}
    </li>
  );
}

function CheckPanel({ initialContext }: { initialContext: SchemaContextKind }) {
  const [context, setContext] = useState<SchemaContextKind>(initialContext);
  const [path, setPath] = useState('');
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<StorefrontSchemaCheck | null>(null);

  const run = async () => {
    setChecking(true);
    setError(null);
    setResult(null);
    try {
      setResult(await checkStorefrontSchema({ context, ...(path.trim() ? { path: path.trim() } : {}) }));
    } catch (cause) {
      setError(messageOf(cause));
    } finally {
      setChecking(false);
    }
  };

  const printed = result?.blocks.some((block) => block.source === 'rankvora') ?? false;
  const tone = !result ? 'info' : result.status !== 'ok' ? 'warning' : printed && result.missing.length === 0 ? 'success' : 'warning';

  return (
    <Panel title="Check my storefront" subtitle="Requests a real page and lists the structured data on it.">
      <div className="space-y-3 px-4 pb-4 pt-3">
        <div className="grid items-end gap-2 @2xl:grid-cols-[minmax(0,1fr)_minmax(0,2fr)_auto]">
          <SelectField label="Kind of page" value={context} options={CONTEXT_KINDS} optionLabel={(kind) => CONTEXTS[kind]} onChange={setContext} />
          <TextField label="Page address (optional)" value={path} onChange={setPath} placeholder="Leave empty to pick one from your sitemap" />
          <Button loading={checking} disabled={checking} onClick={() => void run()}>
            Check page
          </Button>
        </div>
        <ActionError message={error} />
        {result && (
          <div className="space-y-2">
            <div><Banner key={result.checkedAt} tone={tone}>{result.summary}</Banner></div>
            <p className="break-all text-[11.5px] text-surface-500">
              <a href={result.url} target="_blank" rel="noreferrer noopener" className="font-semibold text-brand-700 hover:underline">{result.url}</a>
              {result.httpStatus !== null && ` · HTTP ${result.httpStatus}`}
            </p>
            {result.status === 'ok' && (
              result.blocks.length === 0 ? (
                <p className="text-[12px] text-surface-500">The page has no JSON-LD at all.</p>
              ) : (
                <ul className="divide-y divide-surface-200/60 rounded-lg border border-surface-200 px-3">
                  {result.blocks.map((block, index) => (
                    <li key={index} className="flex flex-wrap items-center gap-2 py-2 text-[12px] text-surface-800">
                      <Badge tone={block.source === 'rankvora' ? 'success' : 'neutral'}>
                        {block.source === 'rankvora' ? 'Rankvora AI' : 'Theme or another app'}
                      </Badge>
                      {block.parseError ? <span className="text-critical-700">Broken JSON: {block.parseError}</span> : block.types.join(', ') || 'No type'}
                    </li>
                  ))}
                </ul>
              )
            )}
            {result.duplicates.map((entry) => (
              <Banner key={entry.rankvora.join()} tone="warning" heading="Described twice">
                Rankvora AI prints {entry.rankvora.join(', ')} and your theme or another app prints {entry.other.join(', ')}. Switch one
                of them off: turn the type off here and publish, or remove the other markup.
              </Banner>
            ))}
          </div>
        )}
      </div>
    </Panel>
  );
}

export default function SchemaPublishPanel() {
  const { data, error, reload } = useLoad('schema-publish', load);
  const [showAll, setShowAll] = useState(false);
  const [saving, setSaving] = useState<{ key: string; enabled: boolean } | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);

  if (error) return <LoadFailed heading="Schema publishing could not be loaded" error={error} onRetry={reload} />;
  if (!data) return <Loading label="Loading your schema types…" />;

  const { state, catalog, templates } = data;
  const enabled = new Set(templates.filter((entry) => entry.enabled).map((entry) => keyOf(entry.type, entry.context)));
  const builtIn = catalog.types.filter((type) => type.builtIn);

  const toggle = async (type: string, context: SchemaContextKind, next: boolean) => {
    setSaving({ key: keyOf(type, context), enabled: next });
    setSaveError(null);
    try {
      const template = await fetchSchemaTemplate(type, context);
      await saveSchemaTemplate(type, context, { enabled: next, properties: template.properties });
      reload();
    } catch (cause) {
      setSaveError(messageOf(cause));
    } finally {
      setSaving(null);
    }
  };

  return (
    <div className="space-y-3">
      <StatePanel state={state} onPublished={reload} />

      <Panel
        title="Types to publish"
        subtitle="Many themes already print Product and Organization. Switch on what yours does not, and check for duplicates below."
        actions={
          <Button variant="ghost" onClick={() => setShowAll((value) => !value)}>
            {showAll ? 'Show common types' : 'Show all types'}
          </Button>
        }
      >
        <div className="space-y-3 px-4 pb-3 pt-3">
          <ActionError message={saveError} />
          {CONTEXT_KINDS.map((context) => {
            const types = builtIn.filter((type) => {
              const key = keyOf(type.type, context);
              return type.contexts.includes(context) && (showAll || COMMON.has(key) || enabled.has(key));
            });
            if (types.length === 0) return null;
            return (
              <div key={context}>
                <h3 className="text-[11px] font-semibold text-surface-500">{CONTEXTS[context]}</h3>
                <ul className="divide-y divide-surface-200/60">
                  {types.map((type) => {
                    const key = keyOf(type.type, context);
                    return (
                      <TypeRow
                        key={key}
                        type={type}
                        context={context}
                        enabled={saving?.key === key ? saving.enabled : enabled.has(key)}
                        report={state.report.find((entry) => entry.type === type.type && entry.context === context)}
                        saving={saving !== null}
                        onToggle={(next) => void toggle(type.type, context, next)}
                      />
                    );
                  })}
                </ul>
              </div>
            );
          })}
        </div>
      </Panel>

      <CheckPanel initialContext={state.publishedTypes[0]?.context ?? 'product'} />
    </div>
  );
}
