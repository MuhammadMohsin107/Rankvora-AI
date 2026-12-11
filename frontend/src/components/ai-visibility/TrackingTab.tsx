import { Fragment, useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Bot } from 'lucide-react';
import Panel from '../dashboard/Panel';
import StatTile from '../dashboard/StatTile';
import Badge from '../polaris/Badge';
import Button from '../polaris/Button';
import { TextField } from '../polaris/fields';
import { useToast } from '../Toast';
import { addPromptQuery, deletePromptQuery, setPromptQueryActive } from '../../data/aiDiscovery.repository';
import {
  ENGINE_LABELS,
  describeError,
  fetchVisibility,
  planRound,
  roundSummary,
  runInBatches,
  type Visibility,
  type VisibilityCell,
  type VisibilityQuestion,
} from '../../data/aiVisibility.repository';
import EnginesPanel from './EnginesPanel';
import { LoadFailed, Loading, day, percent, when } from './shared';

/** Prompt tracking: each assistant's mention rate, the question-by-assistant matrix, history and rivals. */

const cellTone = (cell: VisibilityCell, view: Visibility) => {
  if (cell.rate === null || cell.provisional) return 'text-surface-700';
  if (cell.rate >= view.healthyRate) return 'text-success-700';
  return cell.rate <= view.criticalRate ? 'text-critical-700' : 'text-warning-700';
};

export default function TrackingTab() {
  const [view, setView] = useState<Visibility | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setView(await fetchVisibility());
      setError(null);
    } catch (reason) {
      setError(describeError(reason));
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  if (error && !view) return <LoadFailed message={error} onRetry={() => void load()} />;
  if (!view) return <Loading label="Loading recorded answers…" />;

  return (
    <div className="space-y-3">
      {/* Which assistants are asked, and asking them: side by side and of one height where there is room. */}
      <div className="grid gap-3 @4xl:grid-cols-3">
        <EnginesPanel className="@4xl:col-span-2" engines={view.engines} onChange={() => void load()} />
        <CheckNow view={view} onDone={() => void load()} />
      </div>
      <Rates view={view} />
      <Matrix view={view} onChange={() => void load()} />
      <History view={view} />
      <Standing view={view} />
    </div>
  );
}

function CheckNow({ view, onDone }: { view: Visibility; onDone: () => void }) {
  const [progress, setProgress] = useState<{ sent: number; total: number } | null>(null);
  const [outcome, setOutcome] = useState<{ text: string; failed: boolean } | null>(null);
  const pairs = planRound(view);
  const anyConfigured = view.engines.some((engine) => engine.configured);

  const run = async () => {
    setOutcome(null);
    setProgress({ sent: 0, total: pairs.length });
    const result = await runInBatches(pairs, view.caps.batchSize, (sent) => setProgress({ sent, total: pairs.length }));
    setProgress(null);
    setOutcome({ text: roundSummary(result), failed: result.checked === 0 || result.failures.length > 0 || result.stopped !== null });
    onDone();
  };

  return (
    <Panel
      title="Check now"
      subtitle="Asks every active question of every assistant switched on, once."
      actions={
        <Button loading={progress !== null} disabled={pairs.length === 0} onClick={() => void run()}>
          Check now
        </Button>
      }
    >
      <div className="space-y-1.5 px-4 pb-4 pt-3 text-[12px] leading-[1.5] text-surface-600">
        {!anyConfigured ? (
          <p>No assistant is set up, so nothing can be asked. The operator must add an API key for ChatGPT, Gemini, Claude or Perplexity.</p>
        ) : pairs.length === 0 ? (
          <p>Add or resume a question below to check it.</p>
        ) : (
          <p>
            This makes {view.caps.callsPerRound} paid {view.caps.callsPerRound === 1 ? 'call' : 'calls'}, {view.caps.batchSize} at a time. Each store analysis also asks up to{' '}
            {view.caps.callsPerAnalysis}; what is left over is asked by the next one.
          </p>
        )}
        {progress && (
          <p role="status">
            Asked {progress.sent} of {progress.total}… Keep this page open.
          </p>
        )}
        {outcome && (
          <p role="status" className={outcome.failed ? 'text-warning-700' : 'text-success-700'}>{outcome.text}</p>
        )}
      </div>
    </Panel>
  );
}

function Rates({ view }: { view: Visibility }) {
  const shown = view.engines.filter((engine) => engine.samples > 0 || (engine.selected && engine.configured));
  if (shown.length === 0) return null;
  return (
    <Panel title="Mention rate by assistant" subtitle="How often each assistant’s recorded answers named your store.">
      <div className="grid grid-cols-[repeat(auto-fit,minmax(11rem,1fr))] gap-2.5 px-4 pb-4 pt-3">
        {shown.map((engine) => (
          <StatTile
            key={engine.id}
            icon={Bot}
            iconClass="bg-brand-50 text-brand-700"
            label={`${engine.label} mention rate`}
            value={engine.rate === null ? '—' : percent(engine.rate)}
            caption={
              engine.samples === 0
                ? 'Not asked yet'
                : `${engine.mentions} of ${engine.samples} answers in ${view.days} days${engine.provisional ? ` · too few to rely on (under ${view.minSamples})` : ''}`
            }
          />
        ))}
      </div>
    </Panel>
  );
}

function AddQuestion({ view, onChange }: { view: Visibility; onChange: () => void }) {
  const toast = useToast();
  const [question, setQuestion] = useState('');
  const [busy, setBusy] = useState(false);
  const full = view.questions.length >= view.caps.maxQuestions;

  const add = async () => {
    setBusy(true);
    try {
      await addPromptQuery(question.trim());
      setQuestion('');
      toast('Question added.');
      onChange();
    } catch (error) {
      toast(describeError(error), { error: true });
    } finally {
      setBusy(false);
    }
  };

  return (
    <form
      className="grid gap-2 px-4 py-3 @xl:grid-cols-[minmax(0,1fr)_auto] @xl:items-center"
      onSubmit={(event) => {
        event.preventDefault();
        if (question.trim() && !full) void add();
      }}
    >
      <TextField
        label="Shopper question"
        value={question}
        onChange={setQuestion}
        placeholder="Type it the way a shopper would"
        details={full ? `The limit of ${view.caps.maxQuestions} questions is reached.` : `${view.questions.length} of ${view.caps.maxQuestions} tracked.`}
      />
      <Button loading={busy} disabled={question.trim().length < 3 || full} onClick={() => void add()}>
        Track question
      </Button>
    </form>
  );
}

function Matrix({ view, onChange }: { view: Visibility; onChange: () => void }) {
  const [open, setOpen] = useState<number | null>(null);
  const columns = view.questions[0]?.cells.map((cell) => cell.engine) ?? [];

  return (
    <Panel title="Questions by assistant" subtitle="Answers that named your store, out of answers recorded. Open a question to read what counted.">
      <AddQuestion view={view} onChange={onChange} />
      {view.questions.length === 0 ? (
        <p className="border-t border-surface-200/70 px-4 py-8 text-center text-[12px] text-surface-500">No questions tracked yet.</p>
      ) : (
        <div className="overflow-x-auto border-t border-surface-200/70">
          <table className="w-full text-left">
            <thead>
              <tr className="border-b border-surface-200 text-[11px] font-medium text-surface-500">
                <th scope="col" className="px-4 py-2 font-medium">Question</th>
                {columns.map((engine) => (
                  <th scope="col" key={engine} className="px-3 py-2 font-medium">{ENGINE_LABELS[engine]}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {view.questions.map((question) => (
                <Fragment key={question.queryId}>
                  <tr className="border-b border-surface-200/60 align-top last:border-0">
                    <th scope="row" className="min-w-[14rem] px-4 py-2 text-[12px] font-normal text-surface-900">
                      <button
                        type="button"
                        aria-expanded={open === question.queryId}
                        onClick={() => setOpen(open === question.queryId ? null : question.queryId)}
                        className="cursor-pointer text-left font-medium text-brand-700 hover:underline"
                      >
                        {question.query}
                      </button>
                      {!question.active && <span className="ml-2"><Badge>Paused</Badge></span>}
                    </th>
                    {question.cells.map((cell) => (
                      <td key={cell.engine} className="whitespace-nowrap px-3 py-2 text-[12px] tabular-nums">
                        {cell.samples === 0 ? (
                          <span className="text-surface-400">Not asked</span>
                        ) : (
                          <>
                            <span className={`font-semibold ${cellTone(cell, view)}`}>{cell.mentions} of {cell.samples}</span>
                            <span className="ml-1.5">
                              {cell.latest!.mentioned ? <Badge tone="success">Latest: named</Badge> : <Badge tone="warning">Latest: not named</Badge>}
                            </span>
                          </>
                        )}
                      </td>
                    ))}
                  </tr>
                  {open === question.queryId && (
                    <tr className="border-b border-surface-200/60 bg-surface-50">
                      <td colSpan={columns.length + 1} className="px-4 py-3">
                        <QuestionDetail question={question} onChange={onChange} />
                      </td>
                    </tr>
                  )}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  );
}

function QuestionDetail({ question, onChange }: { question: VisibilityQuestion; onChange: () => void }) {
  const toast = useToast();
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);

  const act = async (action: () => Promise<unknown>, done: string) => {
    setBusy(true);
    try {
      await action();
      toast(done);
      onChange();
    } catch (error) {
      toast(describeError(error), { error: true });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-2 text-[12px] leading-[1.5] text-surface-700">
      {question.cells.filter((cell) => cell.latest).map((cell) => (
        <div key={cell.engine}>
          <p className="font-semibold text-surface-900">
            {ENGINE_LABELS[cell.engine]} · {when(cell.latest!.checkedAt)}
          </p>
          {cell.latest!.mentionContext ? (
            <blockquote className="border-l-2 border-surface-300 pl-2">{cell.latest!.mentionContext}</blockquote>
          ) : (
            <p>The answer did not name “{question.brandTerm}”.</p>
          )}
          {cell.latest!.competitors.length > 0 && <p>Competitors named: {cell.latest!.competitors.join(', ')}.</p>}
        </div>
      ))}
      {question.cells.every((cell) => !cell.latest) && <p>No answer has been recorded for this question yet.</p>}

      <div className="flex flex-wrap items-center gap-2 pt-1">
        <Button
          variant="secondary"
          disabled={busy}
          onClick={() => void act(() => setPromptQueryActive(question.queryId, !question.active), question.active ? 'Question paused.' : 'Question resumed.')}
        >
          {question.active ? 'Pause' : 'Resume'}
        </Button>
        {confirming ? (
          <>
            <span>Delete this question and its recorded answers?</span>
            <Button variant="danger" loading={busy} onClick={() => void act(() => deletePromptQuery(question.queryId), 'Question deleted.')}>
              Delete
            </Button>
            <Button variant="ghost" disabled={busy} onClick={() => setConfirming(false)}>Cancel</Button>
          </>
        ) : (
          <Button variant="ghost" disabled={busy} onClick={() => setConfirming(true)}>Delete question</Button>
        )}
      </div>
    </div>
  );
}

/** The most recent periods with answers, newest first. A period with none is absent, not zero. */
const HISTORY_ROWS = 12;

function History({ view }: { view: Visibility }) {
  const columns = view.engines.filter((engine) => view.history.some((entry) => entry.engines[engine.id])).map((engine) => engine.id);
  const rows = [...view.history].reverse().slice(0, HISTORY_ROWS);
  return (
    <Panel title="History" subtitle={`Mentions per ${view.granularity}, last ${view.days} days. Only ${view.granularity}s with recorded answers are listed.`}>
      {rows.length === 0 ? (
        <p className="px-4 py-8 text-center text-[12px] text-surface-500">No answers recorded in the last {view.days} days.</p>
      ) : (
        <div className="mt-2 overflow-x-auto pb-1">
          <table className="w-full text-left">
            <thead>
              <tr className="border-b border-surface-200 text-[11px] font-medium text-surface-500">
                <th scope="col" className="px-4 py-2 font-medium">{view.granularity === 'week' ? 'Week of' : 'Day'}</th>
                {columns.map((engine) => (
                  <th scope="col" key={engine} className="px-3 py-2 text-right font-medium last:pr-4">{ENGINE_LABELS[engine]}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.date} className="border-b border-surface-200/60 last:border-0">
                  <th scope="row" className="px-4 py-1.5 text-[12px] font-normal text-surface-900">{day(row.date)}</th>
                  {columns.map((engine) => {
                    const tally = row.engines[engine];
                    return (
                      <td key={engine} className="px-3 py-1.5 text-right text-[12px] tabular-nums text-surface-700 last:pr-4">
                        {tally ? `${percent(tally.mentions / tally.samples)} (${tally.mentions}/${tally.samples})` : '—'}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  );
}

function Standing({ view }: { view: Visibility }) {
  const manage = (
    <Link to="/research?view=competitors" className="text-[12px] font-medium text-brand-700 hover:underline">
      Manage competitors
    </Link>
  );
  return (
    <Panel title="Competitor standing" subtitle="Who else the same answers named." actions={manage}>
      {view.competitors.length === 0 ? (
        <p className="px-4 py-8 text-center text-[12px] text-surface-500">No competitors listed. Add their websites to see how often assistants name them.</p>
      ) : (
        <div className="mt-2 overflow-x-auto pb-1">
          <table className="w-full text-left">
            <thead>
              <tr className="border-b border-surface-200 text-[11px] font-medium text-surface-500">
                <th scope="col" className="px-4 py-2 font-medium">Competitor</th>
                <th scope="col" className="px-3 py-2 text-right font-medium">Named in</th>
                <th scope="col" className="px-3 py-2 text-right font-medium">You, same answers</th>
                <th scope="col" className="px-3 py-2 text-right font-medium">Ahead of you</th>
                <th scope="col" className="px-3 py-2 pr-4 text-right font-medium">Named, you weren’t</th>
              </tr>
            </thead>
            <tbody>
              {view.competitors.map((rival) => (
                <tr key={rival.domain} className="border-b border-surface-200/60 last:border-0">
                  <th scope="row" className="px-4 py-1.5 text-[12px] font-normal text-surface-900">
                    {rival.domain}
                    <span className="block text-[11px] text-surface-500">
                      {rival.term ? `Looked for as “${rival.term}”` : 'Name too short to look for in answers'}
                    </span>
                  </th>
                  {rival.answers === 0 ? (
                    <td colSpan={4} className="px-3 py-1.5 pr-4 text-right text-[12px] text-surface-500">
                      No answers recorded since it was listed.
                    </td>
                  ) : (
                    <>
                      <td className="px-3 py-1.5 text-right text-[12px] tabular-nums">{rival.named} of {rival.answers}</td>
                      <td className="px-3 py-1.5 text-right text-[12px] tabular-nums">{rival.youNamed} of {rival.answers}</td>
                      <td className="px-3 py-1.5 text-right text-[12px] tabular-nums">{rival.aheadOfYou}</td>
                      <td className={`px-3 py-1.5 pr-4 text-right text-[12px] tabular-nums ${rival.namedWithoutYou > 0 ? 'text-critical-700' : ''}`}>{rival.namedWithoutYou}</td>
                    </>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  );
}
