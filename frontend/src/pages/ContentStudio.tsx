import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import DraftEditor, { type EditorHandoff } from '../components/content-studio/DraftEditor';
import DraftList from '../components/content-studio/DraftList';
import { draftTypeOf } from '../components/content-studio/studio';
import { useLoad } from '../components/reports/useLoad';
import { fetchCapabilities } from '../data/contentStudio.repository';

/**
 * Drafting and publishing content. What is open is in the address: ?draft=<id> for a saved draft,
 * ?new=<type>&keyword=<words> for one being started (keyword research links here), and nothing for
 * the list. Product readiness links with ?new=product&target=<id>&qa=1, which starts a rewrite of that
 * product with questions and answers in mind.
 */
export default function ContentStudio() {
  const [params] = useSearchParams();
  const draftId = params.get('draft');
  const newType = draftTypeOf(params.get('new'));
  const target = params.get('target') ?? '';
  const [handoff, setHandoff] = useState<EditorHandoff | null>(null);
  const capabilities = useLoad('studio-capabilities', fetchCapabilities);

  if (!draftId && !newType) return <DraftList maxDrafts={capabilities.data?.limits.drafts ?? null} />;

  return (
    <DraftEditor
      // Each draft gets an editor of its own, so nothing typed for one can end up in another.
      key={draftId ?? `new-${newType}-${target}`}
      draftId={draftId}
      newType={newType ?? 'blog'}
      initialKeyword={params.get('keyword') ?? ''}
      initialTarget={newType === 'product' && /^\d{1,20}$/.test(target) ? target : null}
      wantsQa={params.get('qa') === '1'}
      capabilities={capabilities.data}
      retryCapabilities={capabilities.error ? capabilities.reload : null}
      initial={handoff && handoff.draft.id === draftId ? handoff : null}
      onHandoff={setHandoff}
    />
  );
}
