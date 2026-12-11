import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { AlertCircle } from 'lucide-react';
import {
  addPromptQuery,
  deletePromptQuery,
  fetchAiDiscoverySettings,
  mentionRate,
  removeIndexNowKey,
  saveIndexNowKey,
  setPromptQueryActive,
  type AiDiscoverySettings,
  type PromptQuery,
} from '../../data/aiDiscovery.repository';
import { Field, TextInput } from '../settings/SettingsPrimitives';
import Panel from '../dashboard/Panel';
import { cardClass } from '../dashboard/scoreTone';
import Button from '../../components/polaris/Button';
import { fetchVisibility, planRound, roundSummary, runInBatches } from '../../data/aiVisibility.repository';

/**
 * ─── AI Discovery · setup ────────────────────────────────────────────
 * The last panel of the AI Discovery dashboard (it lived in Settings until that page was removed).
 * Where the merchant supplies the two things the AI Discovery pillar cannot discover on its own.
 * Publishing what they lead to (IndexNow submissions, agent files) is on the Publishing page.
 *
 * NOTHING ON THIS PAGE IS A PLACEHOLDER. A store that has set nothing up sees an empty state that
 * says so. There is no example key and no suggested question, because a merchant cannot tell a
 * prefilled suggestion apart from something they already configured — and in the prompt-tracking
 * case a suggested question would go on to be measured and reported as their visibility.
 */

/** The panel's element id — PromptTrendPanel scrolls to it when it has nothing to chart. */
export const AI_DISCOVERY_SETUP_ID = 'ai-discovery-setup';

/**
 * Puts a control with no label of its own on the same line as the inputs beside it.
 *
 * Field renders `label`, then `mt-1`, then the control, so a bare button dropped into the same row
 * sits one label-height too high. These rows used `items-end` instead, which lines up the BOTTOMS —
 * and a field carrying a hint is taller at the bottom than one without, so "Brand name to look for"
 * and the Track button floated above the question input they belong beside.
 *
 * Mirroring Field's own spacing with an empty label keeps everything on the input line whatever the
 * labels and hints do, without a magic pixel margin that breaks the first time a label wraps.
 */
function OnTheInputLine({ children }: { children: ReactNode }) {
  return (
    <div>
      {/* Only where there is something beside it to line up with; stacked, it would be a gap. */}
      <span aria-hidden="true" className="hidden select-none text-[12.5px] font-semibold @md:block">&nbsp;</span>
      <div className="@md:mt-1">{children}</div>
    </div>
  );
}

function CopyButton({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard access can be refused (insecure context, permissions). The textarea below is
      // selectable, so the merchant is never stuck — but we must not claim a copy that failed.
      setCopied(false);
    }
  };

  return (
    <Button variant="secondary" onClick={copy} accessibilityLabel={`Copy ${label}`}>
      {copied ? 'Copied' : 'Copy'}
    </Button>
  );
}

function PromptQueryRow({
  query,
  minSamples,
  healthyRate,
  onToggle,
  onDelete,
  busy,
}: {
  query: PromptQuery;
  minSamples: number;
  /** The check's own band, from the API. This used to be a retyped copy of it (0.4). */
  healthyRate: number;
  onToggle: (active: boolean) => void;
  onDelete: () => void;
  busy: boolean;
}) {
  const rate = mentionRate(query, minSamples);
  const samples = query.observations.length;
  const mentions = query.observations.filter((observation) => observation.mentioned).length;
  const quoted = query.observations.find((observation) => observation.mentioned)?.mentionContext;

  // Three genuinely different states, never collapsed into one another.
  const status =
    samples === 0
      ? { text: 'Not checked yet', tone: 'text-surface-500' }
      : rate === null
        ? { text: `${mentions} of ${samples} checks — too few for a rate`, tone: 'text-surface-500' }
        : { text: `Mentioned in ${mentions} of ${samples} checks (${Math.round(rate * 100)}%)`, tone: rate >= healthyRate ? 'text-viz-good-ink' : 'text-viz-high-ink' };

  return (
    <li className="flex flex-col gap-1 rounded-lg border border-surface-200 px-2.5 py-2">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className={`text-[12.5px] font-semibold leading-snug [overflow-wrap:anywhere] ${query.active ? 'text-surface-900' : 'text-surface-400 line-through'}`}>
            {query.query}
          </p>
          <p className={`text-[11px] ${status.tone}`}>{status.text}</p>
          <p className="text-[10.5px] text-surface-400">Looking for “{query.brandTerm}”</p>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <Button variant="secondary" disabled={busy} onClick={() => onToggle(!query.active)}>
            {query.active ? 'Pause' : 'Resume'}
          </Button>
          <Button variant="danger" disabled={busy} onClick={onDelete} accessibilityLabel={`Delete question: ${query.query}`} icon="delete" />
        </div>
      </div>
      {quoted && (
        <p className="rounded bg-surface-50 px-2 py-1 text-[10.5px] italic leading-[1.45] text-surface-600">
          “{quoted}”
        </p>
      )}
    </li>
  );
}

export default function AiDiscoverySetupPanel() {
  const [settings, setSettings] = useState<AiDiscoverySettings | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [manualKey, setManualKey] = useState('');
  const [newQuery, setNewQuery] = useState('');
  const [newBrand, setNewBrand] = useState('');
  const [sweepNote, setSweepNote] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setSettings(await fetchAiDiscoverySettings());
      setState('ready');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Setup could not be loaded.');
      setState('error');
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  /** Wraps a mutation so one failure never leaves the page claiming success. */
  const mutate = async (task: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await task();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'That could not be saved.');
    } finally {
      setBusy(false);
    }
  };

  if (state === 'loading') {
    return <div className={`${cardClass} px-4 py-6 text-center text-[12px] text-surface-500`} aria-busy="true">Loading…</div>;
  }
  if (state === 'error' || !settings) {
    return (
      <div className="rounded-xl border border-critical-200 bg-critical-50 px-4 py-3 text-[12px] text-critical-700">
        {error ?? 'Setup could not be loaded.'}
      </div>
    );
  }

  const { indexNow, promptTracking } = settings;
  const keyUrl = indexNow.indexNowKey ? `/${indexNow.indexNowKey}.txt` : null;

  return (
    <div id={AI_DISCOVERY_SETUP_ID} className="scroll-mt-3 space-y-3">
      {error && (
        <div className="flex items-start gap-1.5 rounded-xl border border-critical-200 bg-critical-50 px-4 py-2 text-[12px] text-critical-700">
          <AlertCircle size={14} className="mt-0.5 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* ── Prompt tracking ───────────────────────────────────── */}
      <Panel title="Prompt tracking" subtitle="Questions put to AI assistants, to see whether they name your brand.">
        <div className="@container space-y-2.5 px-4 pb-4 pt-3">
          {!promptTracking.aiConfigured && (
            <div className="flex items-start gap-1.5 rounded-lg bg-warning-50 px-2.5 py-1.5 text-[11.5px] leading-relaxed text-surface-700">
              <AlertCircle size={13} className="mt-0.5 shrink-0 text-warning-700" aria-hidden="true" />
              <span>No assistant is set up. The operator must add an API key for ChatGPT, Gemini, Claude or Perplexity.</span>
            </div>
          )}

          {/* Two equal columns, not `flex-1` against a bare min-width: the question field used to
              take every spare pixel and leave the brand field at its 160px floor, so one input was
              three times the other for no reason either of them could explain. */}
          <div className="grid grid-cols-1 gap-2 @md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] @md:items-start">
            <Field label="Shopper question" htmlFor="new-query">
              {/* An instruction, not an example. The old placeholder was a sample question about dog
                  coats — for every store, whatever it sells — on the one input this page promises
                  never to pre-fill with a suggestion. */}
              <TextInput id="new-query" value={newQuery} onChange={setNewQuery} placeholder="Type it the way a shopper would" />
            </Field>
            <Field label="Brand name" htmlFor="new-brand">
              <TextInput id="new-brand" value={newBrand} onChange={setNewBrand} placeholder="Defaults to your store name" />
            </Field>
            <OnTheInputLine>
              <Button variant="primary" disabled={busy || !newQuery.trim() || promptTracking.queries.length >= promptTracking.maxQueries} onClick={() => mutate(async () => {
                  await addPromptQuery(newQuery.trim(), newBrand.trim() || undefined);
                  setNewQuery('');
                  setNewBrand('');
                  await load();
                })}>
                Track
              </Button>
            </OnTheInputLine>
          </div>

          <p className="text-[11px] text-surface-500">
            {promptTracking.queries.length} of {promptTracking.maxQueries} questions tracked
            {promptTracking.model && <> · <code className="font-mono">{promptTracking.model}</code></>}
          </p>

          {promptTracking.queries.length === 0 ? (
            <p className="rounded-lg border border-dashed border-surface-300 px-3 py-3 text-center text-[11.5px] text-surface-500">
              No questions tracked yet.
            </p>
          ) : (
            <>
              <ul className="space-y-2">
                {promptTracking.queries.map((query) => (
                  <PromptQueryRow
                    key={query.id}
                    query={query}
                    minSamples={promptTracking.minSamples}
                    healthyRate={promptTracking.healthyRate}
                    busy={busy}
                    onToggle={(active) => mutate(async () => {
                      await setPromptQueryActive(query.id, active);
                      await load();
                    })}
                    onDelete={() => mutate(async () => {
                      await deletePromptQuery(query.id);
                      await load();
                    })}
                  />
                ))}
              </ul>

              <div className="flex flex-wrap items-center gap-2">
                <Button loading={busy} variant="secondary" disabled={busy || !promptTracking.aiConfigured || promptTracking.queries.every((query) => !query.active)} onClick={() => mutate(async () => {
                    setSweepNote(null);
                    // A few calls per request, so a round over several assistants never times out.
                    const view = await fetchVisibility();
                    const pairs = planRound(view);
                    const result = await runInBatches(pairs, view.caps.batchSize, (sent) => setSweepNote(`Asked ${sent} of ${pairs.length}…`));
                    await load();
                    setSweepNote(roundSummary(result));
                  })}>
                  Check all now
                </Button>
                {sweepNote && <p className="text-[11px] text-surface-600">{sweepNote}</p>}
              </div>
            </>
          )}
        </div>
      </Panel>

      {/* The two publishing settings, side by side. */}
      <div className="grid grid-cols-1 gap-3 @3xl:grid-cols-2">
        {/* ── IndexNow ──────────────────────────────────────────── */}
        <Panel title="IndexNow key" subtitle="Used to tell search engines that support IndexNow about changed pages.">
          <div className="@container flex flex-1 flex-col px-4 pb-4 pt-3">
            {indexNow.indexNowKey ? (
              <div className="space-y-2">
                {/* Drawn here: Field hands its label and hint to a Polaris input, and this is not one,
                    so neither was ever shown. */}
                <div>
                  <p className="text-[12px] font-medium text-surface-900">Your key</p>
                  <div className="mt-1 flex items-center gap-1.5">
                    <code className="min-w-0 flex-1 truncate rounded-lg border border-surface-200 bg-surface-50 px-2 py-1.5 font-mono text-[11.5px] text-surface-800">
                      {indexNow.indexNowKey}
                    </code>
                    <CopyButton value={indexNow.indexNowKey} label="IndexNow key" />
                  </div>
                  {indexNow.indexNowKeySetAt && (
                    <p className="mt-1 text-[11px] text-surface-500">Set {new Date(indexNow.indexNowKeySetAt).toLocaleDateString()}</p>
                  )}
                </div>

                <div className="rounded-lg border border-surface-200 px-2.5 py-2 text-[11.5px] leading-relaxed text-surface-700">
                  <p className="font-semibold text-surface-900">Publish at</p>
                  <code className="mt-1 block break-all font-mono text-[11px] text-surface-800">{keyUrl}</code>
                  <p className="mt-1">The file must contain only the key.</p>
                  {/* The Shopify constraint, said plainly — and only what is actually known. This used to
                      state that a CDN-hosted file "will not satisfy IndexNow" (unverified: the spec does
                      not say) and to recommend an app proxy, which Shopify serves only under /apps/ and
                      so can never cover /products/. */}
                  <p className="mt-1.5 text-warning-700">
                    Shopify cannot host root files: upload under Content → Files and redirect this path to it.
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <Button variant="secondary" to="/publishing?tab=indexnow">
                    Check the key file and submit pages
                  </Button>

                  <Button variant="danger" disabled={busy} onClick={() => mutate(async () => { setSettings({ ...settings, indexNow: await removeIndexNowKey() }); })}>
                    Remove key
                  </Button>
                </div>
              </div>
            ) : (
              /* Same idiom as the prompt-tracking row above: the two bare controls are pushed onto
                 the input line rather than bottom-aligned against a field whose height depends on
                 whether it happens to carry a hint. */
              <div className="grid grid-cols-1 gap-2 @md:grid-cols-[auto_auto_minmax(0,1fr)] @md:items-start">
                <OnTheInputLine>
                  <Button loading={busy} variant="primary" disabled={busy} onClick={() => mutate(async () => { setSettings({ ...settings, indexNow: await saveIndexNowKey() }); })}>
                    Generate key
                  </Button>
                </OnTheInputLine>
                <OnTheInputLine>
                  <span className="block py-1.5 text-[11px] text-surface-500">or</span>
                </OnTheInputLine>
                <Field label="Use an existing key" htmlFor="manual-key">
                  <div className="flex items-end gap-1.5">
                    <div className="min-w-0 flex-1">
                      <TextInput id="manual-key" value={manualKey} onChange={setManualKey} placeholder="32 hexadecimal characters" />
                    </div>
                    <Button variant="secondary" disabled={busy || !manualKey.trim()} onClick={() => mutate(async () => {
                        setSettings({ ...settings, indexNow: await saveIndexNowKey(manualKey.trim()) });
                        setManualKey('');
                      })}>
                      Save
                    </Button>
                  </div>
                </Field>
              </div>
            )}
          </div>
        </Panel>

        {/* ── Agent files ───────────────────────────────────────── */}
        <Panel
          title="llms.txt and agents.md"
          subtitle="Shopify serves these files for your store. See what each one says now, and copy a template to replace it."
        >
          <div className="mt-auto px-4 pb-4 pt-3">
            <Button variant="secondary" to="/publishing?tab=agent-files">
              Open in Publishing
            </Button>
          </div>
        </Panel>
      </div>
    </div>
  );
}
