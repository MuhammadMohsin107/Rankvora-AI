import { useCallback, useEffect, useState } from 'react';
import { Network } from 'lucide-react';
import Panel from '../dashboard/Panel';
import EmptyState from '../layout/EmptyState';
import Badge from '../polaris/Badge';
import Banner from '../polaris/Banner';
import Button from '../polaris/Button';
import { SelectField, TextField } from '../polaris/fields';
import { useToast } from '../Toast';
import {
  ENGINE_LABELS,
  PAGE_GROUP_LABELS,
  describeError,
  fetchFanouts,
  runFanout,
  type EngineId,
  type FanoutAnalysis,
  type FanoutPageData,
  type PageGroup,
} from '../../data/aiVisibility.repository';
import { ExternalLink, LoadFailed, Loading, SearchSuggestions, when } from './shared';

/** Query fan-out: the searches an assistant runs for one shopper question, and the pages it reads. */

export default function FanoutTab() {
  const toast = useToast();
  const [data, setData] = useState<FanoutPageData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [question, setQuestion] = useState('');
  const [chosen, setChosen] = useState<EngineId | null>(null);
  const [running, setRunning] = useState(false);
  const [runError, setRunError] = useState<string | null>(null);
  const [shown, setShown] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setData(await fetchFanouts());
      setError(null);
    } catch (reason) {
      setError(describeError(reason));
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  if (error && !data) return <LoadFailed message={error} onRetry={() => void load()} />;
  if (!data) return <Loading label="Loading saved analyses…" />;

  const usable = data.engines.filter((engine) => engine.configured && engine.webSearch);
  const engine = usable.find((entry) => entry.id === chosen) ?? usable[0];
  const analysis = data.analyses.find((entry) => entry.id === shown) ?? data.analyses[0];

  const analyse = async () => {
    if (!engine || question.trim().length < 3) return;
    setRunning(true);
    setRunError(null);
    try {
      const result = await runFanout(question.trim(), engine.id);
      setData((current) => current && { ...current, analyses: [result, ...current.analyses.filter((entry) => entry.id !== result.id)] });
      setShown(result.id);
      toast('Analysis saved.');
    } catch (reason) {
      setRunError(describeError(reason));
    } finally {
      setRunning(false);
    }
  };

  return (
    <div className="space-y-3">
      <Panel title="Analyse a shopper question" subtitle="One paid call, with web search. The assistant reports the searches it ran.">
        {!engine ? (
          <p className="px-4 pb-4 pt-3 text-[12px] text-surface-600">
            No assistant that searches the web is set up. The operator must add an API key for ChatGPT, Claude or Perplexity.
          </p>
        ) : (
          <form
            className="grid gap-2 px-4 pb-4 pt-3 @xl:grid-cols-[minmax(0,1fr)_12rem_auto] @xl:items-end"
            onSubmit={(event) => {
              event.preventDefault();
              void analyse();
            }}
          >
            <TextField label="Shopper question" value={question} onChange={setQuestion} placeholder="Type it the way a shopper would" />
            <SelectField<EngineId>
              label="Assistant"
              value={engine.id}
              options={usable.map((entry) => entry.id)}
              optionLabel={(id) => ENGINE_LABELS[id]}
              onChange={setChosen}
            />
            <Button loading={running} disabled={question.trim().length < 3} onClick={() => void analyse()}>
              Analyse
            </Button>
          </form>
        )}
        {running && <p role="status" className="px-4 pb-3 text-[12px] text-surface-600">Searching… this can take a minute.</p>}
      </Panel>

      {runError && (
        <div>
          <Banner key={runError} tone="critical" heading="The analysis did not run" onDismiss={() => setRunError(null)}>
            {runError}
          </Banner>
        </div>
      )}

      {!analysis ? (
        <EmptyState icon={Network} title="No saved analyses yet." />
      ) : (
        <>
          <Result key={analysis.id} analysis={analysis} />
          {data.analyses.length > 1 && (
            <Panel title="Saved analyses" subtitle="The most recent are kept.">
              <ul className="px-4 pb-2 pt-1">
                {data.analyses.map((entry) => (
                  <li key={entry.id} className="border-b border-surface-200/60 py-1.5 last:border-0">
                    <button
                      type="button"
                      aria-current={entry.id === analysis.id}
                      onClick={() => setShown(entry.id)}
                      className={`w-full cursor-pointer text-left text-[12px] hover:text-brand-700 ${entry.id === analysis.id ? 'font-semibold text-surface-950' : 'text-surface-700'}`}
                    >
                      {entry.question}
                      <span className="ml-2 text-[11px] font-normal text-surface-500">
                        {ENGINE_LABELS[entry.engine]} · {when(entry.at)}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </Panel>
          )}
        </>
      )}
    </div>
  );
}

function Result({ analysis }: { analysis: FanoutAnalysis }) {
  const [open, setOpen] = useState(false);
  const groups = (Object.keys(PAGE_GROUP_LABELS) as PageGroup[])
    .map((group) => ({ group, pages: analysis.pages.filter((page) => page.group === group) }))
    .filter((entry) => entry.pages.length > 0);
  const named = analysis.competitors.filter((entry) => entry.named || entry.cited);

  return (
    <div className="grid gap-3 @4xl:grid-cols-2">
      <Panel title={analysis.question} subtitle={`${ENGINE_LABELS[analysis.engine]} · ${analysis.model} · ${when(analysis.at)}`}>
        <div className="space-y-3 px-4 pb-4 pt-3 text-[12px] leading-[1.5] text-surface-700">
          <div className="flex flex-wrap gap-1.5">
            <Badge tone={analysis.store.named ? 'success' : 'warning'}>{analysis.store.named ? 'Your brand was named' : 'Your brand was not named'}</Badge>
            <Badge tone={analysis.store.cited ? 'success' : 'warning'}>{analysis.store.cited ? 'Your store was used' : 'Your store was not used'}</Badge>
          </div>
          {analysis.store.context && <blockquote className="border-l-2 border-surface-300 pl-2">{analysis.store.context}</blockquote>}
          {named.length > 0 && (
            <p>
              Competitors:{' '}
              {named.map((entry) => `${entry.domain} (${[entry.named && 'named', entry.cited && 'page used'].filter(Boolean).join(', ')})`).join('; ')}.
            </p>
          )}

          <div>
            <h3 className="text-[11px] font-semibold text-surface-500">Searches it ran</h3>
            {analysis.queries.length === 0 ? (
              <p>{analysis.searched ? 'It searched, but did not report the search terms.' : 'It did not search for this question.'}</p>
            ) : (
              <ol className="list-decimal pl-4">
                {analysis.queries.map((query) => (
                  <li key={query}>{query}</li>
                ))}
              </ol>
            )}
          </div>

          <div>
            <h3 className="text-[11px] font-semibold text-surface-500">What to do</h3>
            <ul className="list-disc pl-4">
              {analysis.actions.map((action) => (
                <li key={action} className="break-words">{action}</li>
              ))}
            </ul>
          </div>

          <div><Button variant="ghost" onClick={() => setOpen(!open)}>{open ? 'Hide the answer' : 'Read the answer'}</Button></div>
          {open && <p className="whitespace-pre-wrap rounded-lg border border-surface-200 bg-surface-50 p-2.5">{analysis.answer}</p>}
          {analysis.suggestionsHtml && <SearchSuggestions html={analysis.suggestionsHtml} />}
        </div>
      </Panel>

      <Panel title="Pages it read" subtitle="Grouped by kind of site. “Cited” means the answer points to it.">
        {groups.length === 0 ? (
          <p className="px-4 py-8 text-center text-[12px] text-surface-500">No pages were reported for this answer.</p>
        ) : (
          <div className="space-y-3 px-4 pb-4 pt-3 text-[12px] leading-[1.5]">
            {groups.map(({ group, pages }) => (
              <div key={group}>
                <h3 className="text-[11px] font-semibold text-surface-500">
                  {PAGE_GROUP_LABELS[group]} ({pages.length})
                </h3>
                <ul>
                  {pages.map((page) => (
                    <li key={page.url} className="flex items-start justify-between gap-2 border-b border-surface-200/60 py-1 last:border-0">
                      <span className="min-w-0">
                        <ExternalLink url={page.url}>{page.title ?? page.url}</ExternalLink>
                        <span className="block text-[11px] text-surface-500">{page.domain}</span>
                      </span>
                      {page.cited && <Badge tone="info">Cited</Badge>}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
            {analysis.pagesOmitted > 0 && <p className="text-surface-500">{analysis.pagesOmitted} more pages are not listed.</p>}
          </div>
        )}
      </Panel>
    </div>
  );
}
