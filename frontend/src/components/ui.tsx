import type { ReactNode } from 'react';
import { Card, Notice } from './viz';
import { PageSkeleton, type SkeletonVariant } from './Skeleton';
import type { Severity, BatchStatus, ApprovalStatus, DraftStatus, ConnectionStatus } from '../state/types';
import { severityTone, severityLabel } from '../state/scoring';
import { useStore } from '../state/store';
export type CheckStatus = 'pass' | 'fail' | 'partial' | 'unknown' | 'not-applicable';
import { fmtDate } from '../lib/format';

type Tone = 'info' | 'success' | 'warning' | 'critical' | 'neutral' | 'caution' | 'auto';

export function SeverityBadge({ severity }: { severity: Severity }) {
  return <s-badge tone={severityTone[severity]}>{severityLabel(severity)}</s-badge>;
}

const resultMap: Record<CheckStatus, [Tone, string, string]> = {
  pass: ['success', 'Passed', 'check'], fail: ['critical', 'Failed', 'x-circle'], partial: ['warning', 'Partial', 'partially-complete'], unknown: ['neutral', 'Unknown', 'question-circle'], 'not-applicable': ['neutral', 'Not applicable', 'minus-circle'],
};
export function ResultBadge({ status }: { status: CheckStatus }) { const [tone, label] = resultMap[status]; return <s-badge tone={tone}>{label}</s-badge>; }

const batchMap: Record<BatchStatus, [Tone, string]> = {
  proposed: ['info', 'Proposed'], 'awaiting-approval': ['warning', 'Awaiting approval'], approved: ['info', 'Approved'], applying: ['info', 'Applying'], verifying: ['info', 'Verifying'], verified: ['success', 'Verified'], failed: ['critical', 'Failed'], 'rolled-back': ['neutral', 'Rolled back'],
};
export function BatchBadge({ status }: { status: BatchStatus }) { const [tone, label] = batchMap[status]; return <s-badge tone={tone}>{label}</s-badge>; }

const approvalMap: Record<ApprovalStatus, [Tone, string]> = { waiting: ['warning', 'Waiting'], approved: ['info', 'Approved'], rejected: ['neutral', 'Rejected'], applied: ['success', 'Applied'], expired: ['neutral', 'Expired'] };
export function ApprovalBadge({ status }: { status: ApprovalStatus }) { const [tone, label] = approvalMap[status]; return <s-badge tone={tone}>{label}</s-badge>; }

const draftMap: Record<DraftStatus, [Tone, string]> = {
  proposed: ['info', 'Proposed'], 'awaiting-approval': ['warning', 'Awaiting approval'], approved: ['info', 'Approved'], applying: ['info', 'Applying'], verifying: ['info', 'Verifying'], applied: ['info', 'Applied'], verified: ['success', 'Verified'], rejected: ['neutral', 'Rejected'], 'kept-current': ['neutral', 'Kept current'], failed: ['critical', 'Failed'], 'rolled-back': ['neutral', 'Rolled back'],
};
export function DraftBadge({ status }: { status: DraftStatus }) { const [tone, label] = draftMap[status]; return <s-badge tone={tone}>{label}</s-badge>; }

const connMap: Record<ConnectionStatus, [Tone, string]> = { connected: ['success', 'Connected'], skipped: ['neutral', 'Skipped'], expired: ['warning', 'Expired'], failed: ['critical', 'Failed'], disconnected: ['neutral', 'Disconnected'] };
export function ConnectionBadge({ status }: { status: ConnectionStatus }) { const [tone, label] = connMap[status]; return <s-badge tone={tone}>{label}</s-badge>; }

export function PublishBadge({ status }: { status: string }) {
  const map: Record<string, [Tone, string]> = { active: ['success', 'Active'], published: ['success', 'Published'], draft: ['info', 'Draft'], scheduled: ['info', 'Scheduled'], planned: ['neutral', 'Planned'], 'awaiting-approval': ['warning', 'Awaiting approval'] };
  const [tone, label] = map[status] ?? ['neutral', status];
  return <s-badge tone={tone}>{label}</s-badge>;
}

export function ScoreTile({ label, score, provisional, coverage, status, href, detail, tone: toneIn }: { label: string; score: number | null; provisional?: boolean; coverage?: number; status?: string; href?: string; detail?: string; tone?: Tone }) {
  const tone: Tone = toneIn ?? 'neutral';
  const statusLabel = status ?? '';
  return (
    <s-box padding="base" borderWidth="base" borderColor="base" borderRadius="base" background="base">
      <s-stack direction="block" gap="small-200">
        <s-stack direction="inline" justifyContent="space-between" alignItems="center" gap="small">
          <s-text fontWeight="semibold">{href ? <s-link href={href}>{label}</s-link> : label}</s-text>
          {status && <s-badge tone={tone}>{statusLabel}</s-badge>}
        </s-stack>
        <s-stack direction="inline" alignItems="baseline" gap="small-200">
          <s-heading>{score === null ? (coverage && coverage > 0 && coverage < 50 ? 'Not scored' : 'Not measured') : `${score}`}</s-heading>
          {score !== null && <s-text color="subdued">/ 100</s-text>}
          {provisional && <s-badge tone="caution">Provisional</s-badge>}
        </s-stack>
        {coverage !== undefined && <s-text color="subdued">{coverage}% of areas measured</s-text>}
        {detail && <s-text color="subdued">{detail}</s-text>}
      </s-stack>
    </s-box>
  );
}

export { PageSub } from './viz';

/** Responsive grid: one breakpoint on the nearest query container, single column below it. */
export function RGrid({ cols, bp = 720, gap = 'base', children, narrowCols = '1fr' }: { cols: string; bp?: number; gap?: 'base' | 'small' | 'large'; children: ReactNode; narrowCols?: string }) {
  return (
    <s-query-container>
      <s-grid gridTemplateColumns={`@container (inline-size > ${bp}px) ${cols}, ${narrowCols}`} gap={gap}>{children}</s-grid>
    </s-query-container>
  );
}

export function Stat({ label, value, sub, tone }: { label: string; value: ReactNode; sub?: ReactNode; tone?: Tone }) {
  return (
    <s-box padding="base" borderWidth="base" borderColor="base" borderRadius="base" background="base">
      <s-stack direction="block" gap="small-300">
        <s-text color="subdued">{label}</s-text>
        <s-text fontWeight="semibold" fontSize="large" tone={tone}>{value}</s-text>
        {sub && <s-text color="subdued">{sub}</s-text>}
      </s-stack>
    </s-box>
  );
}

export function KeyValue({ items }: { items: [string, ReactNode][] }) {
  return (
    <s-grid gridTemplateColumns="minmax(120px, 180px) 1fr" gap="small-200 base">
      {items.flatMap(([k, v], i) => [
        <s-grid-item key={`k${i}`}><s-text color="subdued">{k}</s-text></s-grid-item>,
        <s-grid-item key={`v${i}`}><s-text>{v}</s-text></s-grid-item>,
      ])}
    </s-grid>
  );
}

export function Empty({ heading, children, action }: { heading: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <Card><div className="rv-empty"><div className="rv-h3" style={{ color: '#303030' }}>{heading}</div>{children && <p style={{ margin: '6px auto 0', maxWidth: '60ch' }}>{children}</p>}{action && <div style={{ marginTop: 12 }}>{action}</div>}</div></Card>
  );
}

/** A page's own loading state: placeholders shaped like it, under the heading the page already shows. */
export function Loading({ label = 'Loading', variant = 'table' }: { label?: string; variant?: SkeletonVariant }) {
  return <PageSkeleton variant={variant} label={label} header={false} />;
}

export function ErrorState({ heading, children, onRetry }: { heading: string; children?: ReactNode; onRetry?: () => void }) {
  return (
    <Notice tone="critical" heading={heading}>
      {children && <s-paragraph>{children}</s-paragraph>}
      {onRetry && <s-button slot="secondary-actions" onClick={onRetry}>Try again</s-button>}
    </Notice>
  );
}

export function Disconnected({ provider, feature, href = '/integrations' }: { provider: string; feature: string; href?: string }) {
  return (
    <Notice tone="warning" heading={`${provider} is not connected`}>
      <s-paragraph>{feature} needs an active {provider} connection. Nothing is shown until it is connected.</s-paragraph>
      <s-button slot="primary-action" href={href}>Open connections</s-button>
    </Notice>
  );
}

export function PolicyNote({ children }: { children: ReactNode }) {
  return <s-box padding="small" background="subdued" borderRadius="base"><s-text color="subdued">{children}</s-text></s-box>;
}

/** Word-level before/after diff rendered in the light DOM. */
export function Diff({ before, after }: { before: string; after: string }) {
  const a = before.split(/(\s+)/), b = after.split(/(\s+)/);
  const n = a.length, m = b.length; const dp: number[][] = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  const out: ReactNode[] = []; let i = 0, j = 0, k = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) { out.push(<span key={k++}>{a[i]}</span>); i++; j++; }
    else if (dp[i + 1][j] >= dp[i][j + 1]) { out.push(<del key={k++}>{a[i]}</del>); i++; }
    else { out.push(<ins key={k++}>{b[j]}</ins>); j++; }
  }
  while (i < n) { out.push(<del key={k++}>{a[i++]}</del>); }
  while (j < m) { out.push(<ins key={k++}>{b[j++]}</ins>); }
  return <div className="diff-block" aria-label="Changes: removed text is struck through, added text is highlighted">{before ? out : <ins>{after}</ins>}</div>;
}

export function BeforeAfter({ label, before, after, emptyLabel = '(empty)' }: { label: string; before: string; after: string; emptyLabel?: string }) {
  return (
    <s-stack direction="block" gap="small-200">
      <s-text fontWeight="semibold">{label}</s-text>
      <RGrid cols="1fr 1fr" bp={560}>
        <s-box padding="small" background="subdued" borderRadius="base"><s-stack direction="block" gap="small-300"><s-text color="subdued">Before</s-text><s-text>{before || <s-text color="subdued">{emptyLabel}</s-text>}</s-text></s-stack></s-box>
        <s-box padding="small" background="subdued" borderRadius="base"><s-stack direction="block" gap="small-300"><s-text color="subdued">After</s-text><s-text>{after || <s-text color="subdued">{emptyLabel}</s-text>}</s-text></s-stack></s-box>
      </RGrid>
      <Diff before={before} after={after} />
    </s-stack>
  );
}

export function SerpPreview({ url, title, description }: { url: string; title: string; description: string }) {
  const { state } = useStore();
  const host = state.store.domain || state.store.myshopifyDomain;
  return (
    <div className="preview-serp" aria-label="Search result preview">
      <div className="url">{host} › {url.replace(/^\//, '').replace(/\//g, ' › ')}</div>
      <div className="title">{title}</div>
      <div className="desc">{description || <em>No description set: search engines will generate one from page text.</em>}</div>
    </div>
  );
}

export function PagePreview({ title, meta, paragraphs }: { title: string; meta?: string; paragraphs: string[] }) {
  return (
    <div className="preview-page" aria-label="Rendered page preview">
      <h3>{title}</h3>
      {meta && <p className="meta">{meta}</p>}
      {paragraphs.filter(Boolean).map((p, i) => <p key={i}>{p}</p>)}
    </div>
  );
}

export function Timeline({ items }: { items: { at: string; title: string; note?: string; actor?: string }[] }) {
  return (
    <s-stack direction="block" gap="small">
      {items.map((i, idx) => (
        <s-stack key={idx} direction="block" gap="small-400">
          <s-stack direction="inline" gap="small" alignItems="baseline"><s-text fontWeight="semibold">{i.title}</s-text><s-text color="subdued">{fmtDate(i.at, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}{i.actor ? ` · ${i.actor}` : ''}</s-text></s-stack>
          {i.note && <s-text color="subdued">{i.note}</s-text>}
        </s-stack>
      ))}
    </s-stack>
  );
}
