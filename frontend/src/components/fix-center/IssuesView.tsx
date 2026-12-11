/**
 * ─── Every issue the latest analysis found ───────────────────────────
 *
 * Search, filter, sort and page the findings, read one beside the list, and mark issues reviewed,
 * resolved, ignored or open again, one at a time or many at once. `?status=` and `?severity=` in the
 * address set those two filters, which is how a notification links to the critical issues.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { CheckCircle2, CircleCheck, Eye, EyeOff, RotateCcw, ScanSearch, SearchX, type LucideIcon } from 'lucide-react';
import type { FindingRow } from '../../data/api.types';
import {
  STATUS_BATCH_SIZE,
  updateFindingStatus,
  updateFindingStatuses,
  type FindingStatus,
} from '../../data/findings.repository';
import { fetchFixCenter } from '../../data/fixCenter.repository';
import { useAuditCompletion } from '../../data/useAuditRun';
import { ApiError } from '../../lib/api';
import RunAuditButton from '../audit/RunAuditButton';
import Panel, { Pager } from '../dashboard/Panel';
import { cardClass, severityOrder, severityTone } from '../dashboard/scoreTone';
import EmptyState from '../layout/EmptyState';
import Badge from '../polaris/Badge';
import Banner from '../polaris/Banner';
import Button from '../polaris/Button';
import { SearchField, SelectField } from '../polaris/fields';
import { useToast } from '../Toast';
import Tabs from '../ui/Tabs';
import IssueDrawer from './IssueDrawer';
import { ConfirmDialog, secondaryButton } from './Modal';
import {
  ACTION_LABEL,
  SORTS,
  SORT_LABEL,
  STATUSES,
  STATUS_CONSEQUENCE,
  STATUS_LABEL,
  STATUS_TONE,
  actionsFor,
  affectedText,
  areaLabel,
  areaOptions,
  matchesAllButStatus,
  parseSeverity,
  parseStatus,
  sortFindings,
  type Filters,
  type SortKey,
} from './model';

export const PAGE_SIZE = 20;

const ACTION_ICON: Record<FindingStatus, LucideIcon> = { reviewed: Eye, resolved: CheckCircle2, ignored: EyeOff, open: RotateCcw };

const plural = (count: number) => `${count.toLocaleString()} ${count === 1 ? 'issue' : 'issues'}`;

const messageOf = (error: unknown) => (error instanceof ApiError ? error.message : 'Check your connection and try again.');

type Loaded = { rows: FindingRow[]; analysedAt: string | null; noAudit: string | null };

export default function IssuesView() {
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const status = parseStatus(params.get('status'));
  const severity = parseSeverity(params.get('severity'));

  const [data, setData] = useState<Loaded | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [area, setArea] = useState('all');
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState<SortKey>('priority');
  const [showNotChecked, setShowNotChecked] = useState(false);
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState<ReadonlySet<number>>(new Set());
  const [openId, setOpenId] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<{ rows: FindingRow[]; status: FindingStatus } | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const loads = useRef(0);

  const load = useCallback(async () => {
    const mine = ++loads.current;
    setLoadError(null);
    try {
      const next = await fetchFixCenter();
      if (mine !== loads.current) return;
      setData(next);
      // A new analysis writes new findings, so what was ticked or open no longer exists.
      const ids = new Set(next.rows.map((row) => row.id));
      setSelected((current) => new Set([...current].filter((id) => ids.has(id))));
    } catch (error) {
      if (mine === loads.current) setLoadError(messageOf(error));
    }
  }, []);

  useEffect(() => { void load(); }, [load]);
  useAuditCompletion(load);

  // A filter changed from the address (a notification clicked while on this page) starts at page one.
  useEffect(() => { setPage(0); }, [status, severity]);

  const rows = useMemo(() => data?.rows ?? [], [data]);
  const filters: Filters = { status, severity, area, search, showNotChecked };
  const areas = useMemo(() => areaOptions(rows), [rows]);
  const beforeStatus = rows.filter((row) => matchesAllButStatus(row, filters));
  const matching = sortFindings(beforeStatus.filter((row) => status === 'all' || row.status === status), sort);
  const pages = Math.max(1, Math.ceil(matching.length / PAGE_SIZE));
  const current = Math.min(page, pages - 1);
  const visible = matching.slice(current * PAGE_SIZE, (current + 1) * PAGE_SIZE);
  const chosen = rows.filter((row) => selected.has(row.id));
  const notChecked = rows.filter((row) => row.details?.notChecked === true).length;
  const opened = rows.find((row) => row.id === openId) ?? null;
  const filtered = status !== 'all' || severity !== 'all' || area !== 'all' || search.trim() !== '';

  const setParam = (name: 'status' | 'severity', value: string) => {
    setParams((previous) => {
      const next = new URLSearchParams(previous);
      if (value === 'all') next.delete(name);
      else next.set(name, value);
      return next;
    }, { replace: true });
    setPage(0);
  };

  const clearFilters = () => {
    setParams((previous) => {
      const next = new URLSearchParams(previous);
      next.delete('status');
      next.delete('severity');
      return next;
    }, { replace: true });
    setArea('all');
    setSearch('');
    setPage(0);
  };

  /** Puts what the server returned over the rows on screen. */
  const merge = useCallback((updated: FindingRow[]) => {
    const byId = new Map(updated.map((row) => [row.id, row]));
    setData((previous) => (previous ? { ...previous, rows: previous.rows.map((row) => byId.get(row.id) ?? row) } : previous));
  }, []);

  /** Sends one change, in batches the API accepts. What was changed before a failure stays changed. */
  const send = useCallback(async (ids: number[], next: FindingStatus) => {
    const updated: FindingRow[] = [];
    try {
      if (ids.length === 1) updated.push(await updateFindingStatus(ids[0], next));
      else {
        for (let start = 0; start < ids.length; start += STATUS_BATCH_SIZE) {
          updated.push(...await updateFindingStatuses(ids.slice(start, start + STATUS_BATCH_SIZE), next));
        }
      }
      return { updated, error: null };
    } catch (error) {
      return { updated, error: messageOf(error) };
    } finally {
      merge(updated);
    }
  }, [merge]);

  const restore = useCallback(async (before: FindingRow[]) => {
    let failed: string | null = null;
    for (const previous of STATUSES) {
      const ids = before.filter((row) => row.status === previous).map((row) => row.id);
      if (ids.length === 0) continue;
      const { error } = await send(ids, previous);
      failed = failed ?? error;
    }
    toast(failed ? `Could not undo every change. ${failed}` : 'Change undone', { error: Boolean(failed) });
  }, [send, toast]);

  const change = async (targets: FindingRow[], next: FindingStatus) => {
    const due = targets.filter((row) => row.status !== next);
    if (due.length === 0) return;
    setBusy(true);
    setFailure(null);
    const { updated, error } = await send(due.map((row) => row.id), next);
    setBusy(false);

    const done = new Set(updated.map((row) => row.id));
    setSelected((previous) => new Set([...previous].filter((id) => !done.has(id))));
    if (done.size > 0) {
      const subject = due.length === 1 && !error ? 'Issue' : plural(done.size);
      toast(`${subject} marked ${STATUS_LABEL[next].toLowerCase()}`, {
        action: { label: 'Undo', onAction: () => void restore(due.filter((row) => done.has(row.id))) },
      });
    }
    if (error) {
      const left = due.length - done.size;
      setFailure(`${left === 1 ? 'The issue was' : `${plural(left)} were`} not changed. ${error}`);
    }
  };

  /** One click changes one issue; several are confirmed first. */
  const request = (targets: FindingRow[], next: FindingStatus) => {
    const due = targets.filter((row) => row.status !== next);
    if (due.length > 1) setConfirm({ rows: due, status: next });
    else void change(due, next);
  };

  const toggle = (id: number) => {
    setSelected((previous) => {
      const next = new Set(previous);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  };

  const pageSelected = visible.length > 0 && visible.every((row) => selected.has(row.id));
  const togglePage = () => {
    setSelected((previous) => {
      const next = new Set(previous);
      for (const row of visible) {
        if (pageSelected) next.delete(row.id);
        else next.add(row.id);
      }
      return next;
    });
  };

  if (!data) {
    if (loadError) {
      return (
        <Banner tone="critical" heading="Your issues could not be loaded">
          {loadError}
          <s-button slot="secondary-actions" onClick={() => void load()}>Try again</s-button>
        </Banner>
      );
    }
    return (
      <div className={`${cardClass} space-y-3 p-4`} role="status" aria-busy="true" aria-label="Loading issues">
        {[0, 1, 2, 3].map((line) => <div key={line} className="skeleton h-10 w-full rounded-lg" />)}
      </div>
    );
  }

  if (data.noAudit || rows.length === 0) {
    return (
      <EmptyState
        icon={data.noAudit ? ScanSearch : CircleCheck}
        title={data.noAudit ? 'No analysis to show yet' : 'No issues found'}
        // The button brings its own top margin; the card already spaces its action.
        action={<div className="[&>div]:mt-0"><RunAuditButton /></div>}
      >
        {data.noAudit ?? 'The latest analysis found nothing to fix. Analyse again after you change your store.'}
      </EmptyState>
    );
  }

  const checkbox = 'h-4 w-4 flex-shrink-0 cursor-pointer accent-brand-600';

  return (
    <div className="space-y-3">
      {loadError && (
        <div>
          <Banner tone="warning" heading="This list could not be refreshed">
            {loadError}
            <s-button slot="secondary-actions" onClick={() => void load()}>Try again</s-button>
          </Banner>
        </div>
      )}
      {failure && <div><Banner key={failure} tone="critical" heading="Not every issue was changed" onDismiss={() => setFailure(null)}>{failure}</Banner></div>}

      <Panel
        title="Issues"
        subtitle={data.analysedAt ? `From the analysis of ${new Date(data.analysedAt).toLocaleDateString()}` : 'From the latest analysis'}
        actions={(
          <Tabs
            label="Filter issues by status"
            active={status}
            onChange={(value) => setParam('status', value)}
            tabs={[
              { id: 'all', label: 'All', count: beforeStatus.length },
              ...STATUSES.map((value) => ({ id: value, label: STATUS_LABEL[value], count: beforeStatus.filter((row) => row.status === value).length })),
            ]}
          />
        )}
      >
        <div className="flex flex-wrap items-end gap-2 px-4 pt-3">
          <div className="min-w-[12rem] flex-1">
            <SearchField label="Search issues" placeholder="Search issues" value={search} onChange={(value) => { setSearch(value); setPage(0); }} />
          </div>
          <div className="w-full @md:w-52">
            <SelectField label="Area" labelHidden value={areas.values.includes(area) ? area : 'all'} options={areas.values} optionLabel={areas.label} onChange={(value) => { setArea(value); setPage(0); }} />
          </div>
          <div className="w-full @md:w-40">
            <SelectField
              label="Severity"
              labelHidden
              value={severity}
              options={['all', ...severityOrder]}
              optionLabel={(value) => (value === 'all' ? 'All severities' : severityTone[value].label)}
              onChange={(value) => setParam('severity', value)}
            />
          </div>
          <div className="w-full @md:w-48">
            <SelectField label="Sort by" labelHidden value={sort} options={SORTS} optionLabel={(value) => SORT_LABEL[value]} onChange={(value) => { setSort(value); setPage(0); }} />
          </div>
        </div>

        {notChecked > 0 && (
          <label className="mx-4 mt-2 inline-flex w-fit cursor-pointer items-center gap-2 text-[11.5px] text-surface-600">
            <input type="checkbox" className={checkbox} checked={showNotChecked} onChange={() => { setShowNotChecked((value) => !value); setPage(0); }} />
            Also show {notChecked.toLocaleString()} {notChecked === 1 ? 'note' : 'notes'} about things that could not be checked
          </label>
        )}

        {matching.length === 0 ? (
          <div className="flex flex-col items-center px-4 py-10 text-center">
            <span className="mb-2.5 flex h-9 w-9 items-center justify-center rounded-lg bg-surface-100 text-surface-600" aria-hidden="true">
              <SearchX size={18} />
            </span>
            <p className="text-[12px] text-surface-600">No issues match {filtered ? 'these filters' : 'this view'}.</p>
            {filtered && <div className="mt-3"><Button variant="secondary" onClick={clearFilters}>Clear filters</Button></div>}
          </div>
        ) : (
          <>
            <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2 border-y border-surface-200/70 bg-surface-50 px-4 py-2">
              <label className="inline-flex cursor-pointer items-center gap-2.5 text-[11.5px] font-medium text-surface-600">
                <input type="checkbox" className={checkbox} checked={pageSelected} onChange={togglePage} />
                {selected.size === 0 ? 'Select all on this page' : `${selected.size.toLocaleString()} selected`}
              </label>
              {matching.length > visible.length && matching.some((row) => !selected.has(row.id)) && (
                <button type="button" className="cursor-pointer rounded text-[11.5px] font-semibold text-brand-700 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500" onClick={() => setSelected(new Set(matching.map((row) => row.id)))}>
                  Select all {matching.length.toLocaleString()} matching
                </button>
              )}
              {selected.size > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 @md:ml-auto" role="group" aria-label="Change the selected issues">
                  {(['reviewed', 'resolved', 'ignored', 'open'] as const).map((next) => (
                    <button key={next} type="button" className={secondaryButton} disabled={busy || chosen.every((row) => row.status === next)} onClick={() => request(chosen, next)}>
                      {ACTION_LABEL[next]}
                    </button>
                  ))}
                  <button type="button" className={secondaryButton} onClick={() => setSelected(new Set())}>Clear</button>
                </div>
              )}
            </div>

            <ul aria-label="Issues" className="divide-y divide-surface-200/70">
              {visible.map((finding) => (
                <li key={finding.id} className="flex flex-wrap items-start gap-x-2.5 gap-y-1.5 px-4 py-2.5 @md:flex-nowrap">
                  <input type="checkbox" className={`${checkbox} mt-0.5`} checked={selected.has(finding.id)} onChange={() => toggle(finding.id)} aria-label={`Select ${finding.title} (${areaLabel(finding)})`} />
                  <span className={`mt-px w-[4.25rem] flex-shrink-0 rounded-md px-1.5 py-0.5 text-center text-[10.5px] font-semibold ${severityTone[finding.severity].chip}`}>
                    {severityTone[finding.severity].label}
                  </span>
                  <div className="min-w-0 flex-1">
                    <button type="button" onClick={() => setOpenId(finding.id)} className="cursor-pointer rounded text-left text-[12.5px] font-semibold text-surface-950 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500">
                      {finding.title}
                    </button>
                    <p className="text-[11.5px] text-surface-500">
                      {areaLabel(finding)} · {affectedText(finding)}
                      {finding.details?.notChecked && ' · Not checked'}
                    </p>
                  </div>
                  <div className="flex w-full items-center justify-end gap-1.5 @md:w-auto">
                    <Badge tone={STATUS_TONE[finding.status]}>{STATUS_LABEL[finding.status]}</Badge>
                    <div className="flex items-center gap-1">
                      {actionsFor(finding.status).map((next) => {
                        const Icon = ACTION_ICON[next];
                        return (
                          <button
                            key={next}
                            type="button"
                            disabled={busy}
                            onClick={() => request([finding], next)}
                            aria-label={`${ACTION_LABEL[next]}: ${finding.title}`}
                            title={ACTION_LABEL[next]}
                            className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-md border border-surface-200 text-surface-600 hover:bg-surface-50 hover:text-surface-950 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 disabled:cursor-default disabled:opacity-50"
                          >
                            <Icon size={13} aria-hidden="true" />
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </li>
              ))}
            </ul>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-surface-200/70 px-4 py-2.5">
              <p className="text-[11.5px] text-surface-500" aria-live="polite">
                Showing {(current * PAGE_SIZE + 1).toLocaleString()}–{(current * PAGE_SIZE + visible.length).toLocaleString()} of {plural(matching.length)}
              </p>
              <Pager page={current} pages={pages} onChange={setPage} label="issues" />
            </div>
          </>
        )}
      </Panel>

      {opened && <IssueDrawer finding={opened} busy={busy} onClose={() => setOpenId(null)} onStatus={(next) => void change([opened], next)} />}

      {confirm && (
        <ConfirmDialog
          title={`${ACTION_LABEL[confirm.status]} ${plural(confirm.rows.length)}?`}
          confirmLabel={ACTION_LABEL[confirm.status]}
          onCancel={() => setConfirm(null)}
          onConfirm={() => { const asked = confirm; setConfirm(null); void change(asked.rows, asked.status); }}
        >
          <p>{STATUS_CONSEQUENCE[confirm.status]}</p>
        </ConfirmDialog>
      )}
    </div>
  );
}
