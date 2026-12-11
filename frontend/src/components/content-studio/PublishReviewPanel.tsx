import { useEffect, useRef, useState } from 'react';
import type { DraftType, PublishReview } from '../../data/contentStudio.repository';
import Panel from '../dashboard/Panel';
import { ConfirmDialog } from '../fix-center/Modal';
import Banner from '../polaris/Banner';
import Button from '../polaris/Button';
import SerpPreview from '../ui/SerpPreview';
import TextDiff from '../ui/TextDiff';
import HtmlPreview from './HtmlPreview';
import { isRewrite, lostWords } from './studio';

type Visibility = 'hidden' | 'visible';

function Listing({ label, before, after }: { label: string; before: string; after: string }) {
  const unchanged = !after || after === before;
  return (
    <div>
      <p className="text-[11px] font-semibold text-surface-500">{label}</p>
      {unchanged
        ? <p className="text-[12px] text-surface-600">{before || 'Shopify’s default'} <span className="text-surface-500">(unchanged)</span></p>
        : <TextDiff before={before} after={after} />}
    </div>
  );
}

/**
 * Everything that is about to happen, before it does: what will be written, what it replaces, and
 * what stands in the way. The server checks all of it again when the button is pressed.
 */
export default function PublishReviewPanel({
  type,
  title,
  review,
  busy,
  error,
  onPublish,
  onClose,
}: {
  type: DraftType;
  title: string;
  review: PublishReview;
  busy: boolean;
  error: string | null;
  onPublish: (visibility: Visibility) => void;
  onClose: () => void;
}) {
  const [confirming, setConfirming] = useState<Visibility | null>(null);
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    ref.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
  }, []);
  // A refusal belongs in the panel, where it can be read in full, not behind the dialog.
  useEffect(() => {
    if (error) setConfirming(null);
  }, [error]);

  const rewrite = isRewrite(type);
  const ready = review.problems.length === 0 && !review.blocked;
  const lost = review.lost ? lostWords(review.lost) : [];
  const needsConnection = review.blocked?.code === 'SHOPIFY_NOT_CONNECTED' || review.blocked?.code === 'MISSING_WRITE_SCOPE';

  return (
    <Panel ref={ref} title="Review before publishing" subtitle="Nothing has been sent to Shopify yet." actions={<Button variant="ghost" onClick={onClose} disabled={busy}>Close review</Button>}>
      <div className="flex flex-col gap-3 px-4 pb-4 pt-3">
        {review.blocked && (
          <Banner tone="warning" heading="This cannot be published yet">
            {review.blocked.reason}
            {needsConnection && <Button slot="secondary-actions" variant="secondary" to="/integrations">Open Integrations</Button>}
          </Banner>
        )}
        {review.problems.length > 0 && (
          <Banner tone="critical" heading="Fix these first">
            <ul className="list-disc pl-4">{review.problems.map((problem) => <li key={problem}>{problem}</li>)}</ul>
          </Banner>
        )}
        {lost.length > 0 && (
          <Banner tone="warning" heading="Replacing the description removes things it holds now">
            {lost.join(', ')}.
          </Banner>
        )}
        {error && <p role="alert" className="rounded-md bg-critical-50 px-2.5 py-2 text-[12px] text-critical-700">{error}</p>}

        <div className={`grid gap-3 ${rewrite ? '@2xl:grid-cols-2' : ''}`}>
          {rewrite && (
            <div className="min-w-0">
              <h3 className="mb-1 text-[12px] font-semibold text-surface-950">In your store now</h3>
              <HtmlPreview html={review.current?.html ?? ''} title="Current description" className="h-80" />
            </div>
          )}
          <div className="min-w-0">
            <h3 className="mb-1 text-[12px] font-semibold text-surface-950">{rewrite ? 'After publishing' : 'What will be published'}</h3>
            <HtmlPreview html={review.newHtml} title={rewrite ? 'New description' : 'New content'} className="h-80" />
          </div>
        </div>

        <div className="flex flex-col gap-2">
          <h3 className="text-[12px] font-semibold text-surface-950">Search listing</h3>
          <Listing label="Title" before={review.current?.seoTitle ?? ''} after={review.newSeoTitle} />
          <Listing label="Description" before={review.current?.seoDescription ?? ''} after={review.newSeoDescription} />
          <SerpPreview
            title={review.newSeoTitle || review.current?.seoTitle || title}
            description={review.newSeoDescription || review.current?.seoDescription || undefined}
          />
        </div>

        <div className="flex flex-wrap items-center gap-2 border-t border-surface-200 pt-3">
          {rewrite ? (
            <Button disabled={!ready} loading={busy} onClick={() => setConfirming('visible')}>Replace description</Button>
          ) : (
            <>
              <Button disabled={!ready} loading={busy} onClick={() => onPublish('hidden')}>Save to Shopify as hidden</Button>
              <Button variant="secondary" disabled={!ready || busy} onClick={() => setConfirming('visible')}>Publish now</Button>
              <p className="text-[11.5px] text-surface-500">Hidden means shoppers cannot see it until you make it visible in Shopify.</p>
            </>
          )}
        </div>
      </div>

      {confirming && (
        <ConfirmDialog
          title={rewrite ? 'Replace the description now?' : 'Publish to your store now?'}
          confirmLabel={rewrite ? 'Replace it' : 'Publish now'}
          busy={busy}
          onConfirm={() => onPublish(confirming)}
          onCancel={() => setConfirming(null)}
        >
          {rewrite
            ? `Shoppers see the new description of “${title}” straight away. The current one is not kept by Rankvora AI.`
            : `“${title}” becomes visible to shoppers and search engines straight away.`}
        </ConfirmDialog>
      )}
    </Panel>
  );
}
