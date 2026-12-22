import { useState } from 'react';
import { Page, Section } from '../../components/viz';
import { useStore } from '../../state/store';
import { PageSub, PublishBadge } from '../../components/ui';
import { fmtDate } from '../../lib/format';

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
