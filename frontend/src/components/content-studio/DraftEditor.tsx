import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { TriangleAlert } from 'lucide-react';
import {
  checkPublished,
  createDraft,
  fetchBlogs,
  fetchDraft,
  fetchResource,
  previewBody,
  publishDraft,
  releaseDraft,
  reviewDraft,
  updateDraft,
  type AiDraft,
  type Capabilities,
  type Draft,
  type DraftType,
  type PublishReview,
  type StudioResource,
} from '../../data/contentStudio.repository';
import { ApiError } from '../../lib/api';
import Panel from '../dashboard/Panel';
import { formatDateTime } from '../dashboard/format';
import { cardClass } from '../dashboard/scoreTone';
import { ConfirmDialog } from '../fix-center/Modal';
import EmptyState from '../layout/EmptyState';
import AppPage from '../polaris/AppPage';
import Badge from '../polaris/Badge';
import Banner from '../polaris/Banner';
import Button from '../polaris/Button';
import { SelectField, TextAreaField, TextField } from '../polaris/fields';
import { useLoad } from '../reports/useLoad';
import { useToast } from '../Toast';
import Tabs from '../ui/Tabs';
import AiPanel from './AiPanel';
import HtmlPreview from './HtmlPreview';
import PublishReviewPanel from './PublishReviewPanel';
import SearchListingPanel from './SearchListingPanel';
import TargetFields from './TargetFields';
import {
  PAGE_KINDS,
  PAGE_KIND_LABEL,
  TYPE_HINT,
  TYPE_LABEL,
  blankForm,
  fieldsOf,
  formOf,
  hintClass,
  isRewrite,
  messageOf,
  sameForm,
  statusOf,
  type DraftForm,
} from './studio';
import { useUnsavedGuard } from './useUnsavedGuard';

interface AiNote { model: string; factsUsed: string[] }

/** What one editor passes to the next when a first save, or a copy, gives the draft its address. */
export interface EditorHandoff {
  draft: Draft;
  /** What is in the editor, which may have moved on while the save was on its way. */
  form: DraftForm;
  note: AiNote | null;
  /** The merchant asked to publish: open the review once the draft has its address. */
  review: boolean;
}

// A copy of unsaved work, for the ways of leaving that cannot be held (the admin's own menu).
const backupKey = (draftId: string | null, type: DraftType) => `rankvora:content-draft:${draftId ?? `new-${type}`}`;

function readBackup(key: string): DraftForm | null {
  try {
    const stored = JSON.parse(window.sessionStorage.getItem(key) ?? 'null') as DraftForm | null;
    return stored && typeof stored.body === 'string' && typeof stored.title === 'string' ? stored : null;
  } catch {
    return null;
  }
}

function writeBackup(key: string, form: DraftForm | null) {
  try {
    if (form) window.sessionStorage.setItem(key, JSON.stringify(form));
    else window.sessionStorage.removeItem(key);
  } catch {
    // Storage can be refused inside a frame; the warning before leaving still applies.
  }
}

const FORMAT_HELP = '## Heading, ### Subheading, - list, 1. numbered list, > quote, **bold**, *italic*, [link text](https://…), ![what it shows](https://image-address)';

export default function DraftEditor({
  draftId,
  newType,
  initialKeyword,
  initialTarget = null,
  wantsQa = false,
  capabilities,
  retryCapabilities,
  initial,
  onHandoff,
}: {
  draftId: string | null;
  newType: DraftType;
  initialKeyword: string;
  /** The product a new rewrite is for, when a link named one. */
  initialTarget?: string | null;
  /** Set when the merchant came here to add questions and answers. */
  wantsQa?: boolean;
  capabilities: Capabilities | null;
  /** Set when the studio's settings could not be read. */
  retryCapabilities: (() => void) | null;
  /** From the editor before this one, when it saved or copied the draft now being opened. */
  initial: EditorHandoff | null;
  onHandoff: (handoff: EditorHandoff | null) => void;
}) {
  const toast = useToast();
  const navigate = useNavigate();
  const [given] = useState(initial);
  // Taken once. Opening this draft again later must read what the server holds then.
  useEffect(() => { onHandoff(null); }, [onHandoff]);

  const [draft, setDraft] = useState<Draft | null>(given?.draft ?? null);
  const [form, setForm] = useState<DraftForm>(() => given?.form ?? blankForm(newType, initialKeyword.slice(0, 100)));
  const [saved, setSaved] = useState<DraftForm>(() => (given ? formOf(given.draft) : blankForm(newType, initialKeyword.slice(0, 100))));
  const [note, setNote] = useState<AiNote | null>(given?.note ?? null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [problem, setProblem] = useState<{ message: string; stale: boolean } | null>(null);
  const [recovered, setRecovered] = useState<DraftForm | null>(null);
  const [tab, setTab] = useState<'write' | 'preview'>('write');
  const [saving, setSaving] = useState(false);
  const [reviewing, setReviewing] = useState(false);
  const [review, setReview] = useState<{ data: PublishReview; version: string } | null>(null);
  const [publishing, setPublishing] = useState(false);
  const [publishError, setPublishError] = useState<string | null>(null);
  const [settling, setSettling] = useState(false);
  const [settleNote, setSettleNote] = useState<string | null>(null);
  const [releasing, setReleasing] = useState(false);
  const [replacement, setReplacement] = useState<StudioResource | null>(null);

  const latest = useRef(form);
  latest.current = form;
  const edited = useRef(Boolean(given && !sameForm(given.form, formOf(given.draft))));

  const ready = !draftId || draft?.id === draftId;
  const status = draft?.status ?? 'draft';
  const locked = status !== 'draft';
  const dirty = ready && !locked && !sameForm(form, saved);
  const type = form.type;
  const rewrite = isRewrite(type);
  const key = backupKey(draftId, newType);
  const bodyLimit = capabilities?.limits.body ?? 30_000;

  const guard = useUnsavedGuard(dirty, () => writeBackup(key, null));

  /** Shows what the server holds. */
  const show = (next: Draft) => {
    edited.current = false;
    setDraft(next);
    setForm(formOf(next));
    setSaved(formOf(next));
  };

  useEffect(() => {
    // A draft handed over is already here. A later reload still asks the server.
    if (!draftId || (given && attempt === 0)) return undefined;
    let current = true;
    setLoadError(null);
    fetchDraft(draftId).then(
      (loaded) => { if (current) show(loaded); },
      (error: unknown) => { if (current) setLoadError(messageOf(error)); },
    );
    return () => { current = false; };
  }, [draftId, attempt, given]);

  // Offered once, when what the server holds is first on screen.
  const offered = useRef(false);
  useEffect(() => {
    if (!ready || offered.current) return;
    offered.current = true;
    const stored = given ? null : readBackup(key);
    if (stored && stored.type === type && !sameForm(stored, saved)) setRecovered(stored);
  }, [ready, given, key, type, saved]);

  useEffect(() => {
    if (edited.current) writeBackup(key, dirty ? form : null);
  }, [dirty, form, key]);

  // A link that named a product starts with it chosen; choosing it is not an edit.
  const named = useLoad(!draftId && initialTarget ? `studio-target:${initialTarget}` : null, () => fetchResource('product', initialTarget!));
  useEffect(() => {
    const resource = named.data;
    if (!resource) return;
    const choose = (value: DraftForm) => (value.target
      ? value
      : { ...value, title: resource.title.slice(0, 255), target: { id: resource.id, title: resource.title.slice(0, 255), handle: resource.handle } });
    setForm(choose);
    setSaved(choose);
  }, [named.data]);

  const blogs = useLoad(type === 'blog' && !locked ? 'studio-blogs' : null, fetchBlogs);

  // A new post starts in the first blog, under the store's own name: neither counts as an edit.
  useEffect(() => {
    if (draft || type !== 'blog') return;
    const blogId = blogs.data?.[0]?.id ?? null;
    const author = capabilities?.author ?? '';
    const fill = (value: DraftForm) => ({ ...value, blogId: value.blogId ?? blogId, author: value.author || author });
    setForm(fill);
    setSaved(fill);
  }, [blogs.data, capabilities, draft, type]);

  const preview = useLoad(ready && tab === 'preview' ? `preview:${form.body}` : null, () => previewBody(form.body));

  const edit = (changes: Partial<DraftForm>) => {
    edited.current = true;
    setForm((current) => ({ ...current, ...changes }));
    setReview(null);
    setPublishError(null);
  };

  const failed = (error: unknown) => setProblem({
    message: messageOf(error),
    stale: error instanceof ApiError && (error.code === 'DRAFT_CHANGED' || error.code === 'DRAFT_LOCKED'),
  });

  /** Returns the saved draft, or null when there is nothing more for the caller to do here. */
  const save = async (thenReview = false): Promise<Draft | null> => {
    const sent = latest.current;
    setSaving(true);
    setProblem(null);
    try {
      const next = draft
        ? await updateDraft(draft.id, draft.updatedAt, fieldsOf(sent))
        : await createDraft(sent.type, fieldsOf(sent));
      writeBackup(key, null);
      toast('Draft saved');
      if (!draft) {
        onHandoff({ draft: next, form: latest.current, note, review: thenReview });
        navigate(`/content-studio?draft=${next.id}`, { replace: true });
        return null;
      }
      setDraft(next);
      setSaved(sent);
      return next;
    } catch (error) {
      failed(error);
      return null;
    } finally {
      setSaving(false);
    }
  };

  const loadReview = async (id: string, version: string) => {
    setReviewing(true);
    setProblem(null);
    try {
      setReview({ data: await reviewDraft(id), version });
    } catch (error) {
      failed(error);
    } finally {
      setReviewing(false);
    }
  };

  useEffect(() => {
    if (given?.review && sameForm(given.form, formOf(given.draft))) void loadReview(given.draft.id, given.draft.updatedAt);
  }, [given]);

  const startReview = async () => {
    setPublishError(null);
    let current = draft;
    if (!current || dirty) current = await save(true);
    if (current) await loadReview(current.id, current.updatedAt);
  };

  const publish = async (visibility: 'hidden' | 'visible') => {
    if (!draft || !review) return;
    setPublishing(true);
    setPublishError(null);
    try {
      const next = await publishDraft(draft.id, {
        version: review.version,
        visibility,
        ...(review.data.currentHash ? { currentHash: review.data.currentHash } : {}),
      });
      show(next);
      setReview(null);
      toast(next.published?.visible ? 'Published to your store' : 'Saved to Shopify, hidden');
    } catch (error) {
      const code = error instanceof ApiError ? error.code : undefined;
      setPublishError(messageOf(error));
      // What happened is whatever the server now says about this draft, not what the error suggests.
      const fresh = await fetchDraft(draft.id).catch(() => null);
      if (fresh) show(fresh);
      if (!fresh || fresh.status !== 'draft' || code === 'DRAFT_CHANGED') setReview(null);
      else if (code === 'CURRENT_CHANGED') await loadReview(fresh.id, fresh.updatedAt);
      else setReview((current) => current && { ...current, version: fresh.updatedAt });
    } finally {
      setPublishing(false);
    }
  };

  const check = async () => {
    if (!draft) return;
    setSettling(true);
    setSettleNote(null);
    try {
      const result = await checkPublished(draft.id);
      show(result.draft);
      if (result.found) {
        setPublishError(null);
        toast('Found in Shopify');
      } else {
        setSettleNote('Shopify has nothing from that attempt. Look in your Shopify admin; if it is not there, you can publish again.');
      }
    } catch (error) {
      setSettleNote(messageOf(error));
    } finally {
      setSettling(false);
    }
  };

  const release = async () => {
    if (!draft) return;
    setSettling(true);
    try {
      show(await releaseDraft(draft.id));
      setReleasing(false);
      setSettleNote(null);
      setPublishError(null);
    } catch (error) {
      setReleasing(false);
      setSettleNote(messageOf(error));
    } finally {
      setSettling(false);
    }
  };

  const duplicate = async () => {
    if (!draft) return;
    setSaving(true);
    setProblem(null);
    try {
      const copy = await createDraft(draft.type, fieldsOf(formOf(draft)));
      onHandoff({ draft: copy, form: formOf(copy), note: null, review: false });
      toast('Copied into a new draft');
      navigate(`/content-studio?draft=${copy.id}`);
    } catch (error) {
      failed(error);
    } finally {
      setSaving(false);
    }
  };

  const applyAiDraft = (result: AiDraft) => {
    edit({
      ...(rewrite ? {} : { title: result.title.slice(0, 255) || latest.current.title }),
      body: result.body.slice(0, bodyLimit),
      seoTitle: result.seoTitle,
      seoDescription: result.seoDescription,
      aiModel: result.model,
    });
    setNote({ model: result.model, factsUsed: result.factsUsed });
    setTab('write');
  };

  const startFromCurrent = (resource: StudioResource) => {
    edit({ body: resource.markup.slice(0, bodyLimit) });
    setReplacement(null);
    setTab('write');
    if (resource.markup.length > bodyLimit) toast('The current description is longer than the editor holds. Its end was left out.', { tone: 'info' });
  };

  if (!ready) {
    return (
      <AppPage heading="Content studio" actions={<Button variant="ghost" icon="chevron-left" to="/content-studio">All drafts</Button>}>
        {loadError ? (
          <div role="alert">
            <EmptyState
              icon={TriangleAlert}
              tone="critical"
              title="The draft could not be opened"
              action={<Button variant="secondary" onClick={() => setAttempt((value) => value + 1)}>Try again</Button>}
            >
              {loadError}
            </EmptyState>
          </div>
        ) : (
          <div className={`${cardClass} space-y-3 p-4`} role="status" aria-busy="true">
            <span className="sr-only">Opening the draft…</span>
            <div className="skeleton h-3.5 w-40" />
            <div className="skeleton h-8 w-full rounded-lg" />
            <div className="skeleton h-48 w-full rounded-lg" />
          </div>
        )}
      </AppPage>
    );
  }

  const badge = statusOf(status, draft?.published?.visible ?? null);
  const saveState = locked ? '' : saving ? 'Saving…' : dirty ? 'Unsaved changes' : draft ? 'All changes saved' : 'Not saved yet';
  const gate = capabilities ? (rewrite ? capabilities.publish.products : capabilities.publish.content) : null;
  const heading = `${draft ? 'Edit' : 'New'} ${TYPE_LABEL[type].toLowerCase()}`;
  const subject = rewrite ? form.target?.title ?? '' : form.title;

  return (
    <AppPage
      heading={heading}
      description={locked ? 'This draft is locked.' : 'A draft stays in Rankvora AI until you publish it.'}
      // Held by the guard like every other way out, so unsaved work is asked about before it is left.
      actions={(
        <>
          <Button variant="ghost" icon="chevron-left" onClick={() => guard.go('/content-studio')}>All drafts</Button>
          <p className="text-[11.5px] text-surface-500" role="status">{saveState}</p>
          <Badge tone={badge.tone}>{badge.label}</Badge>
        </>
      )}
      primaryAction={locked ? undefined : { label: 'Save draft', onClick: () => void save(), loading: saving, disabled: Boolean(draft) && !dirty }}
    >
      <div className="space-y-3">
        {retryCapabilities && (
          <div>
            <Banner tone="warning" heading="Some settings could not be loaded">
              AI drafting and your store’s publishing permissions are unknown until they load. You can still write and save.
              <s-button slot="secondary-actions" onClick={retryCapabilities}>Try again</s-button>
            </Banner>
          </div>
        )}
        {named.error && <div><Banner tone="critical" heading="That product could not be opened">{named.error.message}</Banner></div>}
        {wantsQa && type === 'product' && !locked && (
          <div>
            <Banner tone="info" heading="Add questions and answers to this description">
              Select “Add Q&amp;A from product facts” under the product’s name, or, with AI drafting, tick the questions and answers option. Check
              the text, then review and publish.
            </Banner>
          </div>
        )}
        {recovered && !locked && (
          <div>
            <Banner tone="info" heading="You have changes from earlier that were not saved">
              <s-button slot="secondary-actions" onClick={() => { edit(recovered); setRecovered(null); }}>Restore them</s-button>
              <s-button slot="secondary-actions" onClick={() => { writeBackup(key, null); setRecovered(null); }}>Discard them</s-button>
            </Banner>
          </div>
        )}
        {problem && (
          <div>
            <Banner tone="critical" heading={problem.message}>
              {problem.stale && <s-button slot="secondary-actions" onClick={() => { writeBackup(key, null); setProblem(null); setAttempt((value) => value + 1); setDraft(null); }}>Load the saved version</s-button>}
            </Banner>
          </div>
        )}
        {publishError && !review && status === 'draft' && <div><Banner key={publishError} tone="critical" heading="It was not published">{publishError}</Banner></div>}
        {!publishError && status === 'draft' && draft?.lastError && (
          <div><Banner key={draft.lastError} tone="warning" heading="The last attempt to publish did not happen">{draft.lastError}</Banner></div>
        )}

        {status === 'unconfirmed' && draft && (
          <Panel title="Shopify did not confirm this" subtitle={draft.attempt ? `Sent ${formatDateTime(draft.attempt.at)}` : undefined}>
            <div className="flex flex-col gap-2 px-4 pb-4 pt-2">
              <p className="text-[12px] leading-relaxed text-surface-700">
                The request may or may not have gone through, so nothing is sent again until it is clear. Editing is locked until then.
              </p>
              {settleNote && <p role="alert" className="text-[12px] text-critical-700">{settleNote}</p>}
              <div className="flex flex-wrap gap-2">
                <Button loading={settling} onClick={() => void check()}>Check Shopify</Button>
                <Button variant="secondary" disabled={settling} onClick={() => setReleasing(true)}>It is not there</Button>
              </div>
            </div>
          </Panel>
        )}

        {status === 'published' && draft?.published && (
          <Panel title={draft.published.visible ? 'Live on your store' : 'Saved in Shopify as hidden'} subtitle={`Confirmed by Shopify, ${formatDateTime(draft.published.at)}`}>
            <div className="flex flex-col gap-2 px-4 pb-4 pt-2">
              <p className="text-[12px] leading-relaxed text-surface-700">
                {draft.published.visible
                  ? 'This draft is finished and locked. Duplicate it to write a new version.'
                  : 'Shoppers cannot see it until you make it visible in your Shopify admin. This draft is locked.'}
              </p>
              <div className="flex flex-wrap gap-2">
                <Button variant="secondary" href={draft.published.adminUrl} newTab>Open in Shopify admin</Button>
                {draft.published.publicUrl && <Button variant="secondary" href={draft.published.publicUrl} newTab>View on your store</Button>}
                <Button variant="ghost" loading={saving} onClick={() => void duplicate()}>Duplicate as a new draft</Button>
              </div>
            </div>
          </Panel>
        )}

        <div className="grid gap-3 @4xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
          <Panel title={TYPE_LABEL[type]} subtitle={TYPE_HINT[type]}>
            <div className="flex flex-col gap-2.5 px-4 pb-4 pt-3">
              {rewrite && (
                <TargetFields
                  type={type}
                  form={form}
                  locked={locked}
                  onChange={edit}
                  onUseCurrent={(resource) => (form.body.trim() ? setReplacement(resource) : startFromCurrent(resource))}
                  bodyLimit={bodyLimit}
                  onTab={setTab}
                />
              )}
              {type === 'page' && (
                <SelectField
                  label="Kind of page"
                  value={form.pageKind ?? 'other'}
                  options={PAGE_KINDS}
                  optionLabel={(kind) => PAGE_KIND_LABEL[kind]}
                  onChange={(pageKind) => edit({ pageKind })}
                  disabled={locked}
                />
              )}
              {!rewrite && (
                <TextField label="Title" value={form.title} onChange={(value) => edit({ title: value.slice(0, 255) })} disabled={locked} />
              )}
              {type === 'blog' && (
                <div className="grid gap-2.5 @md:grid-cols-2">
                  <SelectField
                    label="Blog"
                    value={form.blogId ?? ''}
                    options={['', ...(blogs.data ?? []).map((blog) => blog.id)]}
                    optionLabel={(id) => (id ? blogs.data?.find((blog) => blog.id === id)?.title ?? 'The blog chosen before' : 'Choose a blog')}
                    onChange={(blogId) => edit({ blogId: blogId || null })}
                    error={blogs.error?.message}
                    details={blogs.data?.length === 0 ? 'Your store has no blog yet. Add one in Shopify first.' : undefined}
                    disabled={locked}
                  />
                  <TextField label="Author" value={form.author} onChange={(value) => edit({ author: value.slice(0, 80) })} disabled={locked} />
                </div>
              )}
              <TextField
                label="Keyword to write for (optional)"
                value={form.keyword}
                onChange={(value) => edit({ keyword: value.slice(0, 100) })}
                disabled={locked}
              />

              <Tabs<'write' | 'preview'>
                label="Write or preview"
                active={tab}
                onChange={setTab}
                tabs={[{ id: 'write', label: 'Write' }, { id: 'preview', label: 'Preview' }]}
                className="self-start"
              />
              {tab === 'write' ? (
                <TextAreaField
                  label={rewrite ? 'New description' : 'Content'}
                  rows={18}
                  value={form.body}
                  onChange={(value) => edit({ body: value.slice(0, bodyLimit) })}
                  details={`${form.body.length.toLocaleString()} of ${bodyLimit.toLocaleString()} characters. ${FORMAT_HELP}`}
                  disabled={locked}
                />
              ) : preview.error ? (
                <p role="alert" className="text-[12px] text-critical-700">{preview.error.message}</p>
              ) : preview.data ? (
                <HtmlPreview html={preview.data.html} title="Preview" className="h-96" />
              ) : (
                <p className={hintClass} role="status">Preparing the preview…</p>
              )}
              {form.aiModel && (
                <div className="rounded-lg border border-surface-200 bg-surface-50 px-3 py-2 text-[11.5px] leading-snug text-surface-600">
                  <p>Drafted with {form.aiModel}. Check every claim before publishing.</p>
                  {note && note.factsUsed.length > 0 && <p className="mt-0.5">It was given: {note.factsUsed.join(', ')}.</p>}
                </div>
              )}
            </div>
          </Panel>

          {/* The last card takes what is left, so the two columns end on one line. */}
          <div className="flex min-w-0 flex-col gap-3 [&>*:last-child]:flex-1">
            {!locked && <AiPanel form={form} capabilities={capabilities} onDraft={applyAiDraft} wantsQa={wantsQa} />}
            <SearchListingPanel form={form} capabilities={capabilities} locked={locked} onChange={edit} />
            {!locked && (
              <Panel title="Publish" subtitle="You see exactly what changes before anything is sent.">
                <div className="flex flex-col gap-2 px-4 pb-3.5 pt-3">
                  {gate && !gate.allowed && <p className="text-[12px] leading-snug text-surface-600">{gate.reason}</p>}
                  <div>
                    <Button loading={reviewing} disabled={saving} onClick={() => void startReview()}>Review and publish</Button>
                  </div>
                </div>
              </Panel>
            )}
          </div>
        </div>

        {review && !locked && (
          <PublishReviewPanel
            type={type}
            title={subject}
            review={review.data}
            busy={publishing}
            error={publishError}
            onPublish={(visibility) => void publish(visibility)}
            onClose={() => { setReview(null); setPublishError(null); }}
          />
        )}
      </div>

      {guard.pending && (
        <ConfirmDialog title="Leave without saving?" confirmLabel="Leave" onConfirm={guard.leave} onCancel={guard.stay}>
          What you changed since the last save will be lost.
        </ConfirmDialog>
      )}
      {replacement && (
        <ConfirmDialog title="Replace what you have written?" confirmLabel="Replace" onConfirm={() => startFromCurrent(replacement)} onCancel={() => setReplacement(null)}>
          The current description takes the place of the text in the editor.
        </ConfirmDialog>
      )}
      {releasing && (
        <ConfirmDialog title="Publish again?" confirmLabel="It is not there" busy={settling} onConfirm={() => void release()} onCancel={() => setReleasing(false)}>
          Only continue if you looked in your Shopify admin and it is not there. If it is, publishing again would make a second copy.
        </ConfirmDialog>
      )}
    </AppPage>
  );
}
