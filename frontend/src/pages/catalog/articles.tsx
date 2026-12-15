import { useState } from 'react';
import { Page, Section, Notice } from '../../components/viz';
import { useNavigate } from 'react-router-dom';
import { useStore } from '../../state/store';
import { articleTitlesByTopic } from '../../state/generators';
import type { ArticleTopic } from '../../state/types';
import { Crumb } from '../../components/nav';
import { PageSub, KeyValue, PublishBadge } from '../../components/ui';
import { useToast } from '../../host/Toast';
import { NotConnectedNotice } from '../../components/NotConnected';
import { fmtDate } from '../../fixtures/util';

const topicLabel: Record<ArticleTopic, string> = { 'product-guide': 'Product guide', 'collection-guide': 'Collection buying guide', 'product-care': 'Product care', comparison: 'Comparison of owned products', 'policy-explanation': 'Policy explanation' };

export function NewArticle() {
  const { state, dispatch, isLive } = useStore(); const navigate = useNavigate(); const toast = useToast();
  const allowed = state.onboarding.setup.articleTopics.filter((t) => t !== 'none') as ArticleTopic[];
  const topics = allowed.length ? allowed : (Object.keys(topicLabel) as ArticleTopic[]);
  const [topic, setTopic] = useState<ArticleTopic | ''>(''); const [title, setTitle] = useState(''); const [date, setDate] = useState(''); const [step, setStep] = useState(1); const [error, setError] = useState('');
  const titles = topic ? articleTitlesByTopic[topic].filter((t) => !state.articles.some((a) => a.title === t)) : [];
  return (
    <Page heading="Plan a new article">
      <Crumb href="/content/articles">Articles</Crumb>
      <NotConnectedNotice>Planning an article is not connected to your store yet, so nothing would be created.</NotConnectedNotice>
      <PageSub>Selection only: pick a topic from your content preferences, then one of the titles the app can write from store facts.</PageSub>
      <Section heading={`Step ${step} of 3`}>
        <s-stack direction="block" gap="base">
          {step === 1 && <s-choice-list label="Topic" name="topic" values={topic ? [topic] : []} onChange={(e) => { setTopic(e.currentTarget.values[0] as ArticleTopic); setTitle(''); setError(''); }}>{topics.map((t) => <s-choice key={t} value={t}>{topicLabel[t]}</s-choice>)}</s-choice-list>}
          {step === 2 && <s-choice-list label="Title" name="title" values={title ? [title] : []} error={error || undefined} onChange={(e) => { setTitle(e.currentTarget.values[0]); setError(''); }}>{titles.map((t) => <s-choice key={t} value={t}>{t}</s-choice>)}{titles.length === 0 && <s-choice value="" disabled>All prepared titles for this topic already exist</s-choice>}</s-choice-list>}
          {step === 3 && <s-stack direction="block" gap="base"><KeyValue items={[['Topic', topic ? topicLabel[topic] : '—'], ['Title', title || '—'], ['Publication policy', state.schedule.articlePublication.replace(/-/g, ' ')]]} /><s-date-field label="Planned publication date (optional)" value={date} onChange={(e) => setDate(e.currentTarget.value)} details="Used by the calendar. Publication still follows the article policy." /><s-text color="subdued">After planning, open the article and choose Write with AI. Nothing is published until you publish it.</s-text></s-stack>}
          {error && step !== 2 && <Notice tone="critical" heading={error} />}
          <s-stack direction="inline" gap="small-200">{step > 1 && <s-button onClick={() => setStep(step - 1)}>Back</s-button>}{step < 3 && <s-button variant="primary" onClick={() => { if (step === 1 && !topic) { setError('Choose a topic.'); return; } if (step === 2 && !title) { setError('Choose a title.'); return; } setError(''); setStep(step + 1); }}>Continue</s-button>}{step === 3 && <s-button variant="primary" disabled={isLive} onClick={() => { if (!topic || !title) { setError('Choose a topic and a title.'); return; } dispatch({ type: 'ARTICLE_PLAN', title, topic, scheduledFor: date ? `${date}T14:00:00.000Z` : undefined }); toast('Article planned'); navigate('/content/articles'); }}>Plan article</s-button>}</s-stack>
        </s-stack>
      </Section>
    </Page>
  );
}

export function ArticleCalendar() {
  const { state } = useStore();
  const [month, setMonth] = useState(() => { const d = new Date(); return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`; });
  const [y, m] = month.split('-').map(Number); const first = new Date(Date.UTC(y, m - 1, 1)); const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate(); const offset = first.getUTCDay();
  const cells = Array.from({ length: offset + daysInMonth }, (_, i) => (i < offset ? null : i - offset + 1));
  const dated = state.articles.map((a) => ({ a, date: (a.publishedAt ?? a.scheduledFor ?? '').slice(0, 10) })).filter((x) => x.date);
  const shift = (n: number) => { const d = new Date(Date.UTC(y, m - 1 + n, 1)); setMonth(`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`); };
  const label = first.toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });
  return (
    <Page heading="Article calendar">
      <PageSub>Published and scheduled articles by date.</PageSub>
      <s-button slot="primary-action" variant="primary" href="/studio/generator">Plan article</s-button>
      <s-button slot="secondary-actions" href="/content/articles">List view</s-button>
      <Section heading={label}>
        <s-stack direction="inline" gap="small-200" alignItems="center"><s-button icon="chevron-left" accessibilityLabel="Previous month" onClick={() => shift(-1)} /><s-button icon="chevron-right" accessibilityLabel="Next month" onClick={() => shift(1)} /><s-text color="subdued">{dated.filter((x) => x.date.startsWith(month)).length} articles this month</s-text></s-stack>
        <s-box paddingBlockStart="base"><div className="calendar" role="grid" aria-label={`Article calendar for ${label}`}>{['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d) => <div key={d} className="dow" role="columnheader">{d}</div>)}{cells.map((d, i) => { const iso = d ? `${month}-${String(d).padStart(2, '0')}` : ''; const items = d ? dated.filter((x) => x.date === iso) : []; return <div key={i} className={`day${d ? '' : ' muted'}`} role="gridcell">{d && <span className="n">{d}</span>}{items.map((x) => <s-link key={x.a.id} href={`/content/articles/${x.a.id}`}><span className={x.a.status === 'published' ? 'published' : x.a.status === 'awaiting-approval' ? 'awaiting' : ''}>{x.a.title.length > 28 ? x.a.title.slice(0, 27) + '…' : x.a.title}</span></s-link>)}</div>; })}</div></s-box>
      </Section>
      <Section heading="Upcoming"><s-stack direction="block" gap="small">{state.articles.filter((a) => a.scheduledFor || ['awaiting-approval', 'planned', 'draft'].includes(a.status)).map((a) => <s-stack key={a.id} direction="inline" justifyContent="space-between" gap="small" alignItems="center"><s-link href={`/content/articles/${a.id}`}>{a.title}</s-link><s-stack direction="inline" gap="small-200" alignItems="center"><s-text color="subdued">{a.scheduledFor ? fmtDate(a.scheduledFor) : 'No date'}</s-text><PublishBadge status={a.status} /></s-stack></s-stack>)}</s-stack></Section>
    </Page>
  );
}
