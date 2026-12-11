import { useCallback, useEffect, useState } from 'react';
import { MessageSquareText } from 'lucide-react';
import Panel from '../dashboard/Panel';
import EmptyState from '../layout/EmptyState';
import Badge, { type BadgeTone } from '../polaris/Badge';
import Banner from '../polaris/Banner';
import Button from '../polaris/Button';
import { SelectField } from '../polaris/fields';
import { useToast } from '../Toast';
import {
  ENGINE_LABELS,
  describeError,
  fetchSentiment,
  runSentiment,
  type SentimentPage,
  type SentimentResult,
  type Tone,
} from '../../data/aiVisibility.repository';
import { ExternalLink, LoadFailed, Loading, SearchSuggestions, when } from './shared';

/** Brand sentiment: what each assistant says about the brand, and how that reads. */

const TONE: Record<Tone, { label: string; badge: BadgeTone }> = {
  positive: { label: 'Positive', badge: 'success' },
  neutral: { label: 'Neutral', badge: 'info' },
  mixed: { label: 'Mixed', badge: 'warning' },
  negative: { label: 'Negative', badge: 'critical' },
  unknown: { label: 'Says nothing', badge: 'neutral' },
};

const KNOWS = { yes: 'Knows the brand', partly: 'Knows it partly', no: 'Does not know the brand' } as const;

export default function SentimentTab() {
  const toast = useToast();
  const [page, setPage] = useState<SentimentPage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [runError, setRunError] = useState<string | null>(null);
  const [shown, setShown] = useState('');

  const load = useCallback(async () => {
    try {
      setPage(await fetchSentiment());
      setError(null);
    } catch (reason) {
      setError(describeError(reason));
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  if (error && !page) return <LoadFailed message={error} onRetry={() => void load()} />;
  if (!page) return <Loading label="Loading brand sentiment…" />;

  const asked = page.engines.filter((engine) => engine.selected && engine.configured);
  const run = page.runs.find((entry) => entry.id === shown) ?? page.runs[0];

  const ask = async () => {
    setRunning(true);
    setRunError(null);
    try {
      const next = await runSentiment();
      setPage(next);
      setShown('');
      const latest = next.runs[0];
      toast(latest?.failures.length ? 'Saved, though not every assistant answered.' : 'Saved what the assistants said.');
    } catch (reason) {
      setRunError(describeError(reason));
    } finally {
      setRunning(false);
    }
  };

  return (
    <div className="space-y-3">
      <Panel
        title={`What assistants say about ${page.brand}`}
        subtitle={page.domain ? `Asked by name, with your website ${page.domain}.` : 'Asked by name.'}
        actions={
          <Button loading={running} disabled={asked.length === 0 || !page.classifierReady} onClick={() => void ask()}>
            Ask now
          </Button>
        }
      >
        <div className="space-y-1.5 px-4 pb-4 pt-3 text-[12px] leading-[1.5] text-surface-600">
          {asked.length === 0 ? (
            <p>No assistant is set up, so there is nobody to ask. The operator must add an API key; choose assistants under Prompt tracking.</p>
          ) : !page.classifierReady ? (
            <p>The model that reads the answers is not set up on this server yet.</p>
          ) : (
            <p>
              Asks {asked.map((engine) => engine.label).join(', ')} once each and reads each answer: {asked.length * 2} paid calls.
            </p>
          )}
          {running && <p role="status">Asking and reading the answers… this can take a minute.</p>}
        </div>
      </Panel>

      {runError && (
        <div>
          <Banner key={runError} tone="critical" heading="Nothing was saved" onDismiss={() => setRunError(null)}>
            {runError}
          </Banner>
        </div>
      )}

      {!run ? (
        <EmptyState icon={MessageSquareText} title="Nothing saved yet">
          Ask the assistants to see what they say about your brand.
        </EmptyState>
      ) : (
        <>
          <div className="flex flex-wrap items-end justify-between gap-2">
            <p className="text-[11.5px] text-surface-500">Asked {when(run.at)}. An assistant can answer differently each time.</p>
            {page.runs.length > 1 && (
              <div className="w-full @md:w-64">
                <SelectField
                  label="Saved run"
                  value={run.id}
                  options={page.runs.map((entry) => entry.id)}
                  optionLabel={(id) => when(page.runs.find((entry) => entry.id === id)!.at)}
                  onChange={setShown}
                />
              </div>
            )}
          </div>
          {run.failures.length > 0 && (
            <div><Banner tone="warning">{run.failures.map((failure) => failure.detail).join(' ')}</Banner></div>
          )}
          <div className={`grid gap-3 ${run.results.length > 1 ? '@4xl:grid-cols-2' : ''}`}>
            {run.results.map((result) => (
              <EngineReading key={`${run.id}:${result.engine}`} result={result} />
            ))}
          </div>
        </>
      )}
    </div>
  );
}

function Points({ title, points, empty }: { title: string; points: string[]; empty: string }) {
  return (
    <div>
      <h3 className="text-[11px] font-semibold text-surface-500">{title}</h3>
      {points.length === 0 ? (
        <p className="text-surface-500">{empty}</p>
      ) : (
        <ul className="list-disc pl-4">
          {points.map((point) => (
            <li key={point}>{point}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

function EngineReading({ result }: { result: SentimentResult }) {
  const [open, setOpen] = useState(false);
  const analysis = result.analysis;
  return (
    <Panel
      title={ENGINE_LABELS[result.engine]}
      subtitle={`${result.model} · ${result.searched ? 'searched the web' : 'no web search'}`}
      actions={analysis ? <Badge tone={TONE[analysis.tone].badge}>{TONE[analysis.tone].label}</Badge> : undefined}
    >
      <div className="space-y-3 px-4 pb-4 pt-3 text-[12px] leading-[1.5] text-surface-700">
        {analysis ? (
          <>
            <p>
              <strong>{KNOWS[analysis.knows]}.</strong> {analysis.summary}
            </p>
            <Points title="Praised" points={analysis.praised} empty="Nothing praised." />
            <Points title="Concerns" points={analysis.concerns} empty="No concerns raised." />
            <Points
              title="Worth fact-checking"
              points={analysis.claims.map((claim) => (claim.why ? `${claim.claim} (${claim.why})` : claim.claim))}
              empty="No specific claims."
            />
          </>
        ) : (
          <p className="text-warning-700">{result.analysisProblem}</p>
        )}

        {analysis && <div><Button variant="ghost" onClick={() => setOpen(!open)}>{open ? 'Hide full answer' : 'Read the full answer'}</Button></div>}
        {(open || !analysis) && <p className="whitespace-pre-wrap rounded-lg border border-surface-200 bg-surface-50 p-2.5">{result.answer}</p>}

        {result.sources.length > 0 && (
          <div>
            <h3 className="text-[11px] font-semibold text-surface-500">Pages it used</h3>
            <ul>
              {result.sources.map((source) => (
                <li key={source.url}>
                  <ExternalLink url={source.url}>{source.title ?? source.domain}</ExternalLink>
                </li>
              ))}
            </ul>
          </div>
        )}
        {result.suggestionsHtml && <SearchSuggestions html={result.suggestionsHtml} />}
      </div>
    </Panel>
  );
}
