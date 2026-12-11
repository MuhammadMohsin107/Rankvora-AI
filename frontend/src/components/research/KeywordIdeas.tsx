import { useState, type KeyboardEvent } from 'react';
import { fetchIdeas, normalizeKeyword, type KeywordIdea } from '../../data/keywords.repository';
import Panel from '../dashboard/Panel';
import Badge from '../polaris/Badge';
import Button from '../polaris/Button';
import { TextField } from '../polaris/fields';
import { TrackButton, WriteLink, formatPosition } from './keywordShared';

export interface Ideas { ideas: KeywordIdea[]; model: string }

/**
 * Phrases a model suggests. They are shown as exactly that: no volume, difficulty or score, because
 * there is none to show. The one figure that can appear is the store's own, for a phrase Google has
 * already shown it for.
 */
export default function KeywordIdeas({
  aiConfigured,
  result,
  onResult,
  tracked,
  onTrack,
}: {
  aiConfigured: boolean;
  /** Held by the panel, so switching views does not throw the ideas away. */
  result: Ideas | null;
  onResult: (result: Ideas) => void;
  tracked: Set<string>;
  onTrack: (keyword: string) => void;
}) {
  const [topic, setTopic] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const ask = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      onResult(await fetchIdeas(topic.trim()));
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Please try again.');
    } finally {
      setBusy(false);
    }
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      void ask();
    }
  };

  return (
    <Panel title="Keyword ideas" subtitle="AI suggestions to check, not search data. Nobody here knows how often they are searched.">
      {!aiConfigured ? (
        <p className="px-4 pb-4 pt-3 text-[12px] text-surface-600">AI ideas are not set up on this server. You can still add keywords yourself under Tracked.</p>
      ) : (
        <>
          <div className="flex flex-wrap items-end gap-2 px-4 pt-3">
            <div role="presentation" className="min-w-0 flex-1 basis-56" onKeyDown={onKeyDown}>
              <TextField label="Topic (optional)" value={topic} onChange={(value) => setTopic(value.slice(0, 100))} placeholder="Leave empty to use your catalogue and setup answers" />
            </div>
            <Button variant="secondary" loading={busy} onClick={() => void ask()}>Suggest ideas</Button>
          </div>
          {error && <p role="alert" className="px-4 pt-2 text-[12px] text-critical-700">{error}</p>}
          {!result ? (
            <p className="px-4 py-8 text-center text-[12px] text-surface-500" role="status">{busy ? 'Thinking of ideas…' : 'No ideas yet.'}</p>
          ) : (
            <ul className="px-4 pb-2 pt-2">
              {result.ideas.map((idea) => (
                <li key={idea.keyword} className="flex flex-wrap items-center justify-between gap-2 border-b border-surface-200/60 py-2 last:border-0">
                  <div className="min-w-0 flex-1 basis-64">
                    <p className="flex flex-wrap items-center gap-1.5 text-[12px] font-medium text-surface-950">
                      {idea.keyword}
                      <Badge>{idea.intent}</Badge>
                    </p>
                    {idea.reason && <p className="text-[11.5px] leading-snug text-surface-500">{idea.reason}</p>}
                    {idea.seen && (
                      <p className="text-[11.5px] leading-snug text-surface-700">
                        Already measured on your store: {idea.seen.impressions.toLocaleString()} impressions at position {formatPosition(idea.seen.position)} (last 90 days).
                      </p>
                    )}
                  </div>
                  <div className="flex gap-1">
                    <TrackButton keyword={idea.keyword} tracked={tracked.has(normalizeKeyword(idea.keyword))} onTrack={() => onTrack(idea.keyword)} />
                    <WriteLink keyword={idea.keyword} />
                  </div>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </Panel>
  );
}
