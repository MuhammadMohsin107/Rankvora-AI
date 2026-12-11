import { fetchResource, type ResourceType, type StudioResource } from '../../data/contentStudio.repository';
import Button from '../polaris/Button';
import { useLoad } from '../reports/useLoad';
import HtmlPreview from './HtmlPreview';
import ResourcePicker from './ResourcePicker';
import { lostWords, hintClass, type DraftForm } from './studio';

/** Which product or collection is being rewritten, and what it says today. */
export default function TargetFields({
  type,
  form,
  locked,
  onChange,
  onUseCurrent,
  bodyLimit,
  onTab,
}: {
  type: ResourceType;
  form: DraftForm;
  locked: boolean;
  onChange: (changes: Partial<DraftForm>) => void;
  onUseCurrent: (resource: StudioResource) => void;
  bodyLimit: number;
  onTab: (tab: 'write') => void;
}) {
  const target = form.target;
  const current = useLoad(target && !locked ? `resource:${type}:${target.id}` : null, () => fetchResource(type, target!.id));

  if (!target) {
    return (
      <ResourcePicker
        type={type}
        label={`Search for the ${type}`}
        onPick={(hit) => onChange({ target: { id: hit.id, title: hit.title.slice(0, 255), handle: hit.handle }, title: hit.title.slice(0, 255) })}
      />
    );
  }

  const lost = current.data ? lostWords(current.data.lost) : [];
  const qa = type === 'product' ? current.data?.qa ?? null : null;
  const hasQa = form.body.includes('## Questions and answers');
  // Added after what is written, or after the current description when nothing is yet, so publishing
  // does not replace the description with the questions alone.
  const withQa = qa ? [form.body.trim() || current.data!.markup.trim(), qa.markup].filter(Boolean).join('\n\n') : '';
  const addQa = () => {
    onChange({ body: withQa });
    onTab('write');
  };
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="min-w-0 text-[12.5px] text-surface-800">
          Rewriting <span className="font-semibold text-surface-950">{target.title}</span>
        </p>
        {!locked && <Button variant="ghost" onClick={() => onChange({ target: null, title: '' })}>Choose another</Button>}
      </div>
      {current.error ? (
        <p role="alert" className="text-[12px] text-critical-700">{current.error.message}</p>
      ) : current.loading ? (
        <p className={hintClass} role="status">Reading the current description…</p>
      ) : current.data ? (
        <>
          {type === 'product' && (
            <div className="flex flex-col gap-1">
              <div>
                <Button variant="secondary" disabled={!qa || hasQa || withQa.length > bodyLimit} onClick={addQa}>Add Q&amp;A from product facts</Button>
              </div>
              <p className={hintClass}>
                {!qa
                  ? 'This product’s record has no options, brand, type or fact fields to answer questions from. Add them in Shopify, or write the answers yourself.'
                  : hasQa
                    ? 'The description in the editor already has a questions and answers section.'
                    : withQa.length > bodyLimit
                      ? 'There is not enough room left in the editor for the questions and answers.'
                      : `${qa.questions} ${qa.questions === 1 ? 'question' : 'questions'}, answered only from this product’s record. No AI is used.`}
              </p>
            </div>
          )}
          <details>
            <summary className="cursor-pointer text-[12px] font-medium text-surface-700">What it says now</summary>
            <div className="mt-1.5 flex flex-col gap-1.5">
              <HtmlPreview html={current.data.descriptionHtml} title={`Current description of ${target.title}`} className="h-44" />
              {lost.length > 0 && <p className={hintClass}>This editor cannot keep: {lost.join(', ')}. Publishing a new description removes them.</p>}
              <div>
                <Button variant="secondary" disabled={!current.data.markup} onClick={() => onUseCurrent(current.data!)}>Start from the current text</Button>
              </div>
            </div>
          </details>
        </>
      ) : null}
    </div>
  );
}
