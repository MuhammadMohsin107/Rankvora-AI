import { useState } from 'react';
import Panel from '../dashboard/Panel';
import Badge, { type BadgeTone } from '../polaris/Badge';
import Banner from '../polaris/Banner';
import Button from '../polaris/Button';
import { SwitchField, TextAreaField, TextField } from '../polaris/fields';
import { ConfirmDialog } from '../fix-center/Modal';
import { useLoad } from '../reports/useLoad';
import { useToast } from '../Toast';
import { removeIndexNowKey, saveIndexNowKey } from '../../data/aiDiscovery.repository';
import {
  fetchIndexNow,
  fetchSitemapPreview,
  saveIndexNowAutoSubmit,
  submitIndexNow,
  verifyIndexNowKeyFile,
  type IndexNowOverview,
  type KeyFileCheck,
  type SitemapPreview,
  type SubmissionRecord,
  type SubmitOutcome,
  type SubmitRequest,
} from '../../data/publishing.repository';
import { ActionError, code, CopyButton, downloadText, LoadFailed, Loading, messageOf, Steps, when } from './shared';

const OUTCOMES: Record<SubmitOutcome, { label: string; tone: BadgeTone; banner: 'success' | 'warning' | 'critical' | 'info' }> = {
  accepted: { label: 'Accepted', tone: 'success', banner: 'success' },
  pending: { label: 'Received, not confirmed', tone: 'warning', banner: 'warning' },
  partial: { label: 'Partly received', tone: 'warning', banner: 'warning' },
  rejected: { label: 'Refused', tone: 'critical', banner: 'critical' },
  failed: { label: 'Failed', tone: 'critical', banner: 'critical' },
  'not-sent': { label: 'Not sent', tone: 'attention', banner: 'warning' },
  'nothing-to-send': { label: 'Nothing to send', tone: 'neutral', banner: 'info' },
};

const MODES = { all: 'All pages', changed: 'Changed pages', selected: 'Chosen pages' } as const;

/** How the key file gets published on Shopify, and what is not known about it. */
function KeyFileSteps({ keyValue }: { keyValue: string }) {
  return (
    <details className="rounded-lg border border-surface-200 px-3 py-2">
      <summary className="cursor-pointer text-[12px] font-semibold text-surface-900">How to publish the key file on Shopify</summary>
      <div className="mt-2 space-y-2">
        <Steps>
          <li>
            Download the file. It is named <code className={code}>{keyValue}.txt</code> and contains only the key.
          </li>
          <li>In Shopify admin, open Content → Files, upload it, and copy its link.</li>
          <li>
            Open URL redirects (Content → Menus → URL redirects, or Online Store → Navigation in older admins) and redirect{' '}
            <code className={code}>/{keyValue}.txt</code> to that link.
          </li>
          <li>Come back here, check the key file, then submit one page and read the answer in the log.</li>
        </Steps>
        <p className="text-[11.5px] leading-[1.5] text-warning-700">
          Shopify cannot host a file at your store&rsquo;s root, so this is a redirect. IndexNow&rsquo;s documentation does not say that
          search engines follow one, and Rankvora AI cannot promise they do. The log shows what IndexNow answers. A key file served by
          your own domain without a redirect (for example by an edge worker in front of the store) always satisfies the protocol.
        </p>
        <Button variant="secondary" onClick={() => downloadText(`${keyValue}.txt`, keyValue)}>
          Download key file
        </Button>
      </div>
    </details>
  );
}

function KeyPanel({ overview, onChanged }: { overview: IndexNowOverview; onChanged: () => void }) {
  const toast = useToast();
  const [manual, setManual] = useState('');
  const [busy, setBusy] = useState<'save' | 'verify' | 'remove' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [check, setCheck] = useState<KeyFileCheck | null>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);

  const run = async (kind: 'save' | 'verify' | 'remove', task: () => Promise<void>) => {
    setBusy(kind);
    setError(null);
    try {
      await task();
    } catch (cause) {
      setError(messageOf(cause));
    } finally {
      setBusy(null);
    }
  };

  const save = (key?: string) =>
    run('save', async () => {
      await saveIndexNowKey(key);
      setManual('');
      setCheck(null);
      toast('IndexNow key saved');
      onChanged();
    });

  return (
    <Panel title="Key file" subtitle="IndexNow accepts pages only from a site that serves its key.">
      <div className="space-y-3 px-4 pb-4 pt-3">
        {overview.storefrontProblem && <div><Banner tone="warning">{overview.storefrontProblem}</Banner></div>}
        {overview.key ? (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <code className={`${code} break-all`}>{overview.key}</code>
              <CopyButton value={overview.key} label="IndexNow key" />
            </div>
            {overview.keyFileUrl && (
              <p className="text-[12px] text-surface-600">
                It must be readable at <code className={`${code} break-all`}>{overview.keyFileUrl}</code>
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              <Button
                variant="secondary"
                loading={busy === 'verify'}
                disabled={busy !== null}
                onClick={() => void run('verify', async () => setCheck(await verifyIndexNowKeyFile()))}
              >
                Check key file
              </Button>
              <Button variant="danger" disabled={busy !== null} onClick={() => setConfirmRemove(true)}>
                Remove key
              </Button>
            </div>
            {check && (
              <div>
                <Banner
                  key={check.checkedAt}
                  tone={check.verdict === 'ok' ? 'success' : check.usable ? 'warning' : 'critical'}
                  heading={check.verdict === 'ok' ? 'Key file verified' : check.usable ? 'Key file found through a redirect' : 'Key file not verified'}
                >
                  {check.explanation}
                </Banner>
              </div>
            )}
            <KeyFileSteps keyValue={overview.key} />
          </>
        ) : (
          <div className="space-y-2">
            <p className="text-[12px] text-surface-600">No key yet. Generate one, or use the one your store already has.</p>
            <div>
              <Button loading={busy === 'save'} disabled={busy !== null} onClick={() => void save()}>
                Generate key
              </Button>
            </div>
            <div className="flex flex-wrap items-end gap-2">
              <div className="min-w-[14rem] flex-1">
                <TextField label="Existing key" value={manual} onChange={setManual} placeholder="8 to 128 hexadecimal characters" />
              </div>
              <Button variant="secondary" disabled={busy !== null || !manual.trim()} onClick={() => void save(manual.trim())}>
                Save key
              </Button>
            </div>
          </div>
        )}
        <ActionError message={error} />
      </div>

      {confirmRemove && (
        <ConfirmDialog
          title="Remove the IndexNow key?"
          confirmLabel="Remove key"
          busy={busy === 'remove'}
          onCancel={() => setConfirmRemove(false)}
          onConfirm={() =>
            void run('remove', async () => {
              await removeIndexNowKey();
              setConfirmRemove(false);
              setCheck(null);
              toast('IndexNow key removed');
              onChanged();
            })
          }
        >
          Nothing can be submitted until a key is saved again. The file you published in Shopify stays where it is.
        </ConfirmDialog>
      )}
    </Panel>
  );
}

function SubmitPanel({ overview, onSubmitted }: { overview: IndexNowOverview; onSubmitted: () => void }) {
  const toast = useToast();
  const [busy, setBusy] = useState<SubmitRequest['mode'] | 'sitemap' | 'auto' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<SubmissionRecord | null>(null);
  const [sitemap, setSitemap] = useState<SitemapPreview | null>(null);
  const [chosen, setChosen] = useState('');
  const [confirmAll, setConfirmAll] = useState(false);
  const [autoSubmit, setAutoSubmit] = useState(overview.settings.autoSubmit);

  const { baselineAt, retryNotBefore } = overview.settings;
  const blocked = !overview.key || overview.waiting;
  const urls = chosen.split('\n').map((line) => line.trim()).filter(Boolean);
  const tooMany = urls.length > overview.maxSelectedUrls;

  const submit = async (request: SubmitRequest) => {
    setBusy(request.mode);
    setError(null);
    setResult(null);
    try {
      const record = await submitIndexNow(request);
      setResult(record);
      setConfirmAll(false);
      if (record.outcome === 'accepted' || record.outcome === 'pending') setChosen('');
      onSubmitted();
    } catch (cause) {
      setConfirmAll(false);
      setError(messageOf(cause));
    } finally {
      setBusy(null);
    }
  };

  const readSitemap = async () => {
    setBusy('sitemap');
    setError(null);
    try {
      setSitemap(await fetchSitemapPreview());
    } catch (cause) {
      setError(messageOf(cause));
    } finally {
      setBusy(null);
    }
  };

  const toggleAuto = async (next: boolean) => {
    setBusy('auto');
    setError(null);
    setAutoSubmit(next);
    try {
      await saveIndexNowAutoSubmit(next);
      toast(next ? 'Changed pages will be submitted after each analysis' : 'Automatic submission switched off');
      onSubmitted();
    } catch (cause) {
      setAutoSubmit(!next);
      setError(messageOf(cause));
    } finally {
      setBusy(null);
    }
  };

  return (
    <Panel title="Submit pages" subtitle="Tells Bing, Yandex, Naver, Seznam and Yep which pages changed. Google does not take part in IndexNow.">
      <div className="space-y-3 px-4 pb-4 pt-3">
        {!overview.key && <div><Banner tone="info">Save a key and publish its file before submitting.</Banner></div>}
        {overview.waiting && retryNotBefore && (
          <div><Banner tone="warning" heading="Waiting">IndexNow asked for no more requests until {when(retryNotBefore)}.</Banner></div>
        )}

        <div className="space-y-2">
          <p className="text-[12px] text-surface-600">
            {baselineAt
              ? `The last complete submission read your sitemap on ${when(baselineAt)}. "Changed" means a later date in the sitemap.`
              : 'Nothing has been submitted from here yet. Submit all pages once; after that you can submit only what changed.'}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              loading={busy === 'changed'}
              disabled={blocked || busy !== null || !baselineAt}
              onClick={() => void submit({ mode: 'changed' })}
            >
              Submit changed pages
            </Button>
            <Button variant="secondary" disabled={blocked || busy !== null} onClick={() => setConfirmAll(true)}>
              Submit all pages
            </Button>
            <Button variant="ghost" loading={busy === 'sitemap'} disabled={busy !== null} onClick={() => void readSitemap()}>
              See what the sitemap holds
            </Button>
          </div>
          {sitemap && (
            <div className="rounded-lg border border-surface-200 px-3 py-2 text-[12px] leading-[1.55] text-surface-700" role="status">
              <p>
                {sitemap.total.toLocaleString()} pages in the sitemap
                {sitemap.changed !== null && `, ${sitemap.changed.toLocaleString()} changed since the last submission`}
                {sitemap.undated > 0 && `, ${sitemap.undated.toLocaleString()} with no date`}.
              </p>
              {sitemap.skippedOtherHost > 0 && (
                <p>{sitemap.skippedOtherHost.toLocaleString()} addresses on another domain are left out.</p>
              )}
              {sitemap.truncated && <p className="text-warning-700">The sitemap is too large to read in one go; some pages are missing from this count.</p>}
              {sitemap.problems.map((problem) => (
                <p key={problem} className="break-all text-warning-700">{problem}</p>
              ))}
              {sitemap.changedSample.length > 0 && (
                <ul className="mt-1 list-disc pl-5 text-[11.5px] text-surface-500">
                  {sitemap.changedSample.map((url) => (
                    <li key={url} className="break-all">{url}</li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>

        <div className="space-y-2 border-t border-surface-200/70 pt-3">
          <div>
            <TextAreaField
              label="Submit chosen pages"
              value={chosen}
              onChange={setChosen}
              rows={4}
              placeholder="/products/name"
              details={`One address per line, paths or full addresses on your store. At most ${overview.maxSelectedUrls}.`}
              error={tooMany ? `That is ${urls.length} addresses. Submit at most ${overview.maxSelectedUrls} at a time.` : undefined}
            />
          </div>
          <Button
            variant="secondary"
            loading={busy === 'selected'}
            disabled={blocked || busy !== null || urls.length === 0 || tooMany}
            onClick={() => void submit({ mode: 'selected', urls })}
          >
            Submit these pages
          </Button>
        </div>

        <div className="border-t border-surface-200/70 pt-3">
          <SwitchField
            label="Submit changed pages after each analysis"
            details={baselineAt ? 'Each attempt is written to the log below.' : 'The first time, every page in the sitemap is submitted; after that only changed ones.'}
            checked={autoSubmit}
            disabled={busy !== null}
            onChange={(next) => void toggleAuto(next)}
          />
        </div>

        {result && (
          <div>
            <Banner key={result.id} tone={OUTCOMES[result.outcome].banner} heading={OUTCOMES[result.outcome].label}>
              {result.explanation}
            </Banner>
          </div>
        )}
        <ActionError message={error} />
      </div>

      {confirmAll && (
        <ConfirmDialog
          title="Submit every page?"
          confirmLabel="Submit all pages"
          busy={busy === 'all'}
          onCancel={() => setConfirmAll(false)}
          onConfirm={() => void submit({ mode: 'all' })}
        >
          IndexNow asks sites not to resubmit pages that have not changed. Submit everything the first time, or after a change to the
          whole store such as a new theme or domain.
        </ConfirmDialog>
      )}
    </Panel>
  );
}

function LogPanel({ log }: { log: SubmissionRecord[] }) {
  return (
    <Panel title="Submission log" subtitle="Every attempt, with the answer IndexNow gave. The last 50 are kept.">
      {log.length === 0 ? (
        <p className="px-4 py-8 text-center text-[12px] text-surface-500">Nothing has been submitted yet.</p>
      ) : (
        <ul className="divide-y divide-surface-200/60 px-4 pb-2 pt-1">
          {log.map((entry) => (
            <li key={entry.id} className="space-y-1 py-2.5">
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone={OUTCOMES[entry.outcome].tone}>{OUTCOMES[entry.outcome].label}</Badge>
                <span className="text-[12px] font-semibold text-surface-900">{MODES[entry.mode]}</span>
                <span className="text-[11.5px] text-surface-500">
                  {when(entry.at)} · {entry.trigger === 'after-analysis' ? 'after an analysis' : 'by hand'}
                  {entry.httpStatus !== null && ` · HTTP ${entry.httpStatus}`}
                  {entry.urlCount > 0 && ` · ${entry.receivedCount.toLocaleString()} of ${entry.urlCount.toLocaleString()} received`}
                </span>
              </div>
              <p className="text-[11.5px] leading-[1.5] text-surface-600">{entry.explanation}</p>
              {entry.responseDetail && <p className="break-all font-mono text-[10.5px] text-surface-500">{entry.responseDetail}</p>}
              {entry.sampleUrls.length > 0 && (
                <p className="break-all text-[11px] text-surface-500">
                  {entry.sampleUrls.join(', ')}
                  {entry.urlCount > entry.sampleUrls.length && ', and more'}
                </p>
              )}
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

export default function IndexNowPanel() {
  const { data, error, reload } = useLoad('indexnow', fetchIndexNow);

  if (error) return <LoadFailed heading="IndexNow could not be loaded" error={error} onRetry={reload} />;
  if (!data) return <Loading label="Loading IndexNow…" />;

  return (
    <div className="space-y-3">
      <div className="grid gap-3 @4xl:grid-cols-2">
        <KeyPanel overview={data} onChanged={reload} />
        <SubmitPanel overview={data} onSubmitted={reload} />
      </div>
      <LogPanel log={data.log} />
    </div>
  );
}
