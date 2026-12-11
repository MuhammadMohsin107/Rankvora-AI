import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import Panel from '../dashboard/Panel';
import Badge from '../polaris/Badge';
import Banner from '../polaris/Banner';
import Button from '../polaris/Button';
import { TextField } from '../polaris/fields';
import { useToast } from '../Toast';
import {
  ENGINE_LABELS,
  addCompetitor,
  compareCompetitor,
  describeError,
  fetchCompetitors,
  removeCompetitor,
  updateCompetitor,
  type CompetitorPage,
  type CompetitorStanding,
  type Comparison,
  type EngineId,
  type SiteFacts,
} from '../../data/aiVisibility.repository';
import { LoadFailed, Loading, when } from '../ai-visibility/shared';

/** The competitors a merchant names: the list, where each stands in assistant answers, and their sites. */
export default function CompetitorsPanel() {
  const [page, setPage] = useState<CompetitorPage | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setPage(await fetchCompetitors());
      setError(null);
    } catch (reason) {
      setError(describeError(reason));
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="space-y-3">
      {error && !page ? (
        <LoadFailed message={error} onRetry={() => void load()} />
      ) : !page ? (
        <Loading label="Loading competitors…" />
      ) : (
        <>
          <CompetitorList page={page} onChange={setPage} />
          {page.competitors.length > 0 && <Standing page={page} />}
          {page.competitors.length > 0 && <Compare page={page} />}
        </>
      )}
    </div>
  );
}

function CompetitorList({ page, onChange }: { page: CompetitorPage; onChange: (page: CompetitorPage) => void }) {
  const toast = useToast();
  const [domain, setDomain] = useState('');
  const [adding, setAdding] = useState(false);
  const [addError, setAddError] = useState<string | undefined>(undefined);
  const full = page.competitors.length >= page.max;

  const add = async () => {
    if (!domain.trim() || full) return;
    setAdding(true);
    setAddError(undefined);
    try {
      onChange(await addCompetitor(domain.trim()));
      setDomain('');
      toast('Competitor added.');
    } catch (error) {
      setAddError(describeError(error));
    } finally {
      setAdding(false);
    }
  };

  return (
    <Panel title="Competitors" subtitle={`Up to ${page.max} websites. Assistant answers are searched for their names from the day you add them.`}>
      <form
        className="grid gap-2 px-4 py-3 @xl:grid-cols-[minmax(0,1fr)_auto] @xl:items-end"
        onSubmit={(event) => {
          event.preventDefault();
          void add();
        }}
      >
        <TextField
          label="Competitor website"
          value={domain}
          onChange={(value) => {
            setDomain(value);
            setAddError(undefined);
          }}
          placeholder="Their web address"
          error={addError}
          details={full ? `The limit of ${page.max} is reached.` : undefined}
        />
        <Button loading={adding} disabled={!domain.trim() || full} onClick={() => void add()}>
          Add competitor
        </Button>
      </form>
      {page.competitors.length === 0 ? (
        <p className="border-t border-surface-200/70 px-4 py-8 text-center text-[12px] text-surface-500">
          No competitors listed yet. Add one to see how often assistants name them and how their site compares with yours.
        </p>
      ) : (
        <ul className="border-t border-surface-200/70 px-4">
          {page.competitors.map((rival) => (
            <CompetitorRow key={rival.domain} rival={rival} onChange={onChange} />
          ))}
        </ul>
      )}
    </Panel>
  );
}

function CompetitorRow({ rival, onChange }: { rival: CompetitorStanding; onChange: (page: CompetitorPage) => void }) {
  const toast = useToast();
  const [mode, setMode] = useState<'view' | 'edit' | 'remove'>('view');
  const [value, setValue] = useState(rival.domain);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>(undefined);

  const act = async (action: () => Promise<CompetitorPage>, done: string) => {
    setBusy(true);
    setError(undefined);
    try {
      const next = await action();
      setMode('view');
      toast(done);
      onChange(next);
    } catch (reason) {
      setError(describeError(reason));
    } finally {
      setBusy(false);
    }
  };

  return (
    <li className="flex flex-wrap items-center justify-between gap-2 border-b border-surface-200/60 py-2 last:border-0">
      {mode === 'edit' ? (
        <div className="grid w-full gap-2 @xl:grid-cols-[minmax(0,1fr)_auto_auto] @xl:items-end">
          <TextField label={`New address for ${rival.domain}`} value={value} onChange={setValue} error={error} />
          <Button loading={busy} disabled={!value.trim()} onClick={() => void act(() => updateCompetitor(rival.domain, value.trim()), 'Competitor updated.')}>
            Save
          </Button>
          <Button variant="ghost" disabled={busy} onClick={() => { setMode('view'); setValue(rival.domain); setError(undefined); }}>
            Cancel
          </Button>
        </div>
      ) : (
        <>
          <div className="min-w-0">
            <p className="text-[12px] font-medium text-surface-900">{rival.domain}</p>
            <p className="text-[11px] text-surface-500">
              {rival.term ? `Looked for in answers as “${rival.term}”` : 'The name is too short to look for in answers'}
              {rival.addedAt ? ` · added ${when(rival.addedAt)}` : ''}
            </p>
            {error && <p role="alert" className="text-[11px] text-critical-700">{error}</p>}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {mode === 'remove' ? (
              <>
                <span className="text-[12px] text-surface-700">Remove {rival.domain}?</span>
                <Button variant="danger" loading={busy} onClick={() => void act(() => removeCompetitor(rival.domain), 'Competitor removed.')}>
                  Remove
                </Button>
                <Button variant="ghost" disabled={busy} onClick={() => setMode('view')}>Cancel</Button>
              </>
            ) : (
              <>
                <Button variant="ghost" onClick={() => setMode('edit')} accessibilityLabel={`Edit ${rival.domain}`}>Edit</Button>
                <Button variant="ghost" onClick={() => setMode('remove')} accessibilityLabel={`Remove ${rival.domain}`}>Remove</Button>
              </>
            )}
          </div>
        </>
      )}
    </li>
  );
}

function Standing({ page }: { page: CompetitorPage }) {
  const engines = [...new Set(page.competitors.flatMap((rival) => Object.keys(rival.byEngine) as EngineId[]))];
  return (
    <Panel
      title="Standing in assistant answers"
      subtitle={`Answers to your tracked questions in the last ${page.days} days.`}
      actions={
        <Link to="/ai-visibility" className="text-[12px] font-medium text-brand-700 hover:underline">
          Prompt tracking
        </Link>
      }
    >
      {page.competitors.every((rival) => rival.answers === 0) ? (
        <p className="px-4 py-8 text-center text-[12px] text-surface-500">
          No answers have been recorded since these competitors were listed. Run a check under AI visibility.
        </p>
      ) : (
        <div className="mt-2 overflow-x-auto pb-1">
          <table className="w-full text-left">
            <thead>
              <tr className="border-b border-surface-200 text-[11px] font-medium text-surface-500">
                <th scope="col" className="px-4 py-2 font-medium">Competitor</th>
                <th scope="col" className="px-3 py-2 text-right font-medium">Named in</th>
                <th scope="col" className="px-3 py-2 text-right font-medium">You, same answers</th>
                <th scope="col" className="px-3 py-2 text-right font-medium">Ahead of you</th>
                <th scope="col" className="px-3 py-2 text-right font-medium">Named, you weren’t</th>
                {engines.map((engine) => (
                  <th scope="col" key={engine} className="px-3 py-2 text-right font-medium last:pr-4">{ENGINE_LABELS[engine]}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {page.competitors.map((rival) => (
                <tr key={rival.domain} className="border-b border-surface-200/60 text-[12px] tabular-nums last:border-0">
                  <th scope="row" className="px-4 py-1.5 font-normal text-surface-900">{rival.domain}</th>
                  <td className="px-3 py-1.5 text-right">{rival.answers ? `${rival.named} of ${rival.answers}` : '—'}</td>
                  <td className="px-3 py-1.5 text-right">{rival.answers ? `${rival.youNamed} of ${rival.answers}` : '—'}</td>
                  <td className="px-3 py-1.5 text-right">{rival.answers ? rival.aheadOfYou : '—'}</td>
                  <td className={`px-3 py-1.5 text-right ${rival.namedWithoutYou > 0 ? 'text-critical-700' : ''}`}>{rival.answers ? rival.namedWithoutYou : '—'}</td>
                  {engines.map((engine) => {
                    const tally = rival.byEngine[engine];
                    return (
                      <td key={engine} className="px-3 py-1.5 text-right last:pr-4">
                        {tally ? `${tally.named}/${tally.answers}` : '—'}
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

const unknown = <span className="text-surface-500">Could not check</span>;
const yesNo = (value: boolean | null) => (value === null ? unknown : <Badge tone={value ? 'success' : 'neutral'}>{value ? 'Served' : 'Not found'}</Badge>);

function sitemapText(facts: SiteFacts) {
  if (!facts.sitemap) return unknown;
  if (!facts.sitemap.found) return 'Not found';
  if (facts.sitemap.urls === null) return 'Found';
  return facts.sitemap.isIndex ? `Index of ${facts.sitemap.urls} sitemaps` : `${facts.sitemap.urls} URLs`;
}

/** One row of the comparison: a name, and how to write the fact for either site. */
const ROWS: Array<[string, (facts: SiteFacts) => ReactNode]> = [
  ['Homepage title', (facts) => (facts.problem ? unknown : facts.title ?? 'None')],
  ['Meta description', (facts) => (facts.problem ? unknown : facts.metaDescription ?? 'None')],
  ['Structured data types', (facts) => (facts.schemaTypes === null ? unknown : facts.schemaTypes.join(', ') || 'None')],
  ['llms.txt', (facts) => yesNo(facts.llmsTxt)],
  ['agents.md', (facts) => yesNo(facts.agentsMd)],
  ['Sitemap', sitemapText],
];

function Compare({ page }: { page: CompetitorPage }) {
  const [comparison, setComparison] = useState<Comparison | null>(null);
  const [running, setRunning] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // A comparison with a competitor that has since been removed is no longer shown.
  const shown = comparison && page.competitors.some((rival) => rival.domain === comparison.competitor.domain) ? comparison : null;

  const compare = async (domain: string) => {
    setRunning(domain);
    setError(null);
    try {
      setComparison(await compareCompetitor(domain));
    } catch (reason) {
      setComparison(null);
      setError(describeError(reason));
    } finally {
      setRunning(null);
    }
  };

  const crawlers = shown ? (shown.store.robots ?? shown.competitor.robots)?.crawlers ?? [] : [];
  const access = (facts: SiteFacts, name: string) => {
    const entry = facts.robots?.crawlers.find((crawler) => crawler.name === name);
    return entry ? <Badge tone={entry.allowed ? 'success' : 'warning'}>{entry.allowed ? 'Allowed' : 'Blocked'}</Badge> : unknown;
  };

  return (
    <Panel title="Compare public sites" subtitle={`What anyone can read on your site and theirs, checked now${page.storeDomain ? ` (yours: ${page.storeDomain})` : ''}.`}>
      <div className="flex flex-wrap gap-2 px-4 py-3">
        {page.competitors.map((rival) => (
          <Button
            key={rival.domain}
            variant="secondary"
            loading={running === rival.domain}
            disabled={running !== null}
            onClick={() => void compare(rival.domain)}
          >
            {`Compare with ${rival.domain}`}
          </Button>
        ))}
      </div>
      {running && <p role="status" className="px-4 pb-3 text-[12px] text-surface-600">Reading both sites…</p>}
      {error && (
        <div className="px-4 pb-3">
          <Banner key={error} tone="critical" heading="The comparison did not run" onDismiss={() => setError(null)}>{error}</Banner>
        </div>
      )}
      {shown && (
        <>
          {[shown.store, shown.competitor].filter((facts) => facts.problem).map((facts) => (
            <p key={facts.domain} className="px-4 pb-2 text-[12px] text-warning-700">{facts.domain}: {facts.problem}</p>
          ))}
          <div className="overflow-x-auto border-t border-surface-200/70">
            <table className="w-full min-w-[30rem] table-fixed text-left">
              <thead>
                <tr className="border-b border-surface-200 text-[11px] font-medium text-surface-500">
                  <th scope="col" className="w-1/5 px-4 py-2 font-medium">Checked {when(shown.checkedAt)}</th>
                  <th scope="col" className="px-3 py-2 font-medium">You · {shown.store.domain}</th>
                  <th scope="col" className="px-3 py-2 font-medium">{shown.competitor.domain}</th>
                </tr>
              </thead>
              <tbody className="text-[12px] leading-[1.5]">
                {ROWS.map(([label, value]) => (
                  <tr key={label} className="border-b border-surface-200/60 align-top">
                    <th scope="row" className="px-4 py-1.5 font-semibold text-surface-700">{label}</th>
                    <td className="break-words px-3 py-1.5 text-surface-900">{value(shown.store)}</td>
                    <td className="break-words px-3 py-1.5 text-surface-900">{value(shown.competitor)}</td>
                  </tr>
                ))}
                {crawlers.length === 0 ? (
                  <tr>
                    <th scope="row" className="px-4 py-1.5 font-semibold text-surface-700">AI crawler access</th>
                    <td className="px-3 py-1.5">{unknown}</td>
                    <td className="px-3 py-1.5">{unknown}</td>
                  </tr>
                ) : (
                  crawlers.map((crawler) => (
                    <tr key={crawler.name} className="border-b border-surface-200/60 last:border-0">
                      <th scope="row" className="px-4 py-1.5 font-normal text-surface-700">
                        {crawler.name} <span className="text-surface-500">({crawler.vendor})</span>
                      </th>
                      <td className="px-3 py-1.5">{access(shown.store, crawler.name)}</td>
                      <td className="px-3 py-1.5">{access(shown.competitor, crawler.name)}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
          <p className="px-4 py-2 text-[11px] text-surface-500">Crawler access is what robots.txt says about the homepage.</p>
        </>
      )}
    </Panel>
  );
}
