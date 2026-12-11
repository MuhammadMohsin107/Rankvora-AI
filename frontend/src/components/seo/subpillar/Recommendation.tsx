import { useId } from 'react';
import { Lightbulb } from 'lucide-react';
import Button from '../../polaris/Button';
import { card, cardTitle } from './tone';

/** What the audit says to do first, with the way to the rows behind it. */
export default function Recommendation({ text, onReview }: { text: string; onReview: () => void }) {
  const titleId = useId();
  return (
    <section className={`${card} flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3`} aria-labelledby={titleId}>
      <span className="flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-md bg-brand-50 text-brand-700" aria-hidden="true">
        <Lightbulb size={14} />
      </span>
      <div className="min-w-0 flex-1 basis-56">
        <h2 id={titleId} className={cardTitle}>Recommendation</h2>
        <p className="mt-0.5 text-[12px] leading-relaxed text-surface-700">{text}</p>
      </div>
      <Button variant="secondary" onClick={onReview}>
        Review evidence
      </Button>
    </section>
  );
}
