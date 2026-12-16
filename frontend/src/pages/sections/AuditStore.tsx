import { useEffect, useRef, useState } from 'react';
import { Navigate } from 'react-router-dom';
import { useStore } from '../../state/store';
import { useAuditRun, useAuditCompletion } from '../../data/useAuditRun';
import { fetchOnboarding, firstAuditStatusOf, type FirstAuditStatus } from '../../data/onboarding.repository';
import { Page, Card, Notice, Bar, Steps } from '../../components/viz';
import { Loading } from '../../components/ui';

/** How often a run this page did not start (after a reload, or begun in another tab) is checked on. */
const POLL_MS = 3000;
/** A followed run that has not ended after this long is reported as taking too long, rather than polled for ever. */
const FOLLOW_LIMIT_MS = 20 * 60 * 1000;

/**
 * The first page a merchant sees once their Shopify store is connected: "Audit your store".
 *
 * Everything on it is the server's. Whether the store has been analysed is `firstAuditAt` (written only
 * when an audit finishes and is saved); whether one is running comes from the same snapshot; progress
 * is the audit job's own. Nothing is decided from a click, a timer or browser storage, so a reload
 * mid-audit shows the real run and never starts another, and the dashboard opens only once the server
 * reports a finished audit.
 */
export function AuditStore() {
  const { state, isLive, refreshLive } = useStore();
  const run = useAuditRun();
  const { state: runState, reset: resetRun } = run;
  /** The latest answer this page itself fetched, which is newer than the one the store loaded with. */
  const [seen, setSeen] = useState<FirstAuditStatus | null>(null);
  const [finishing, setFinishing] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const starting = useRef(false);
  const [tooLong, setTooLong] = useState(false);

  const server: FirstAuditStatus | null = seen ?? state.onboarding.audit ?? null;
  // A run exists on the server that this page is not the one tracking.
  const following = Boolean(server?.running) && !run.running;

  // Follow a run this page did not start, until it has a result or has ended without one.
  useEffect(() => {
    if (!isLive || !following) return;
    let alive = true;
    let idle = 0;
    const began = Date.now();
    const check = async () => {
      try {
        const status = firstAuditStatusOf(await fetchOnboarding());
        if (!alive) return;
        if (status.firstAuditAt) { setSeen(status); refreshLive(); return; }
        if (status.running) { idle = 0; setSeen(status); if (Date.now() - began > FOLLOW_LIMIT_MS) setTooLong(true); return; }
        // The server reads the finished audit and the running job separately, so one answer can land between them.
        // Only a second consecutive "neither" is believed.
        idle += 1;
        if (idle >= 2) { setSeen(status); setProblem('The audit stopped before it finished, and nothing was saved. Start it again.'); }
      } catch {
        // Asking how it is going failed; the run is not affected. The next check tries again.
      }
    };
    const timer = window.setInterval(() => void check(), POLL_MS);
    return () => { alive = false; window.clearInterval(timer); };
  }, [isLive, following, refreshLive]);

  // A start the server refused because a run is already going (begun in another tab) is not a failure:
  // pick that run up. A genuinely failed run stays on screen with its own message.
  useEffect(() => {
    if (runState !== 'error') return;
    let alive = true;
    fetchOnboarding()
      .then((snapshot) => {
        if (!alive) return;
        const status = firstAuditStatusOf(snapshot);
        if (status.running || status.firstAuditAt) {
          setSeen(status);
          resetRun();
          if (status.firstAuditAt) refreshLive();
        }
      })
      .catch(() => undefined);
    return () => { alive = false; };
  }, [runState, resetRun, refreshLive]);

  // The end of a run is handled here, not in a callback of the call that started it, so it still is when this page was left and come back to.
  useAuditCompletion(async () => {
    setFinishing(true);
    try {
      // Success is the server's word, not the end of a polling loop: the audit must exist before the dashboard opens.
      const status = firstAuditStatusOf(await fetchOnboarding());
      setSeen(status);
      if (status.firstAuditAt) refreshLive();
      else { setFinishing(false); setProblem('The audit finished, but Rankvora could not confirm its results yet. Wait a moment and reload this page.'); }
    } catch {
      setFinishing(false);
      setProblem('The audit finished, but Rankvora could not load its results. Reload this page in a moment.');
    }
  });

  if (!isLive) return <Navigate to="/dashboard" replace />;
  if (!state.onboarding.audit) return <Page heading="Audit your store"><Loading label="Checking your store" variant="form" /></Page>;
  // An audit exists: there is nothing to run first. This is also where a finished run ends up.
  if (state.onboarding.audit.firstAuditAt) return <Navigate to="/dashboard" replace />;

  const storeName = state.store.name || state.store.myshopifyDomain || 'your store';
  const busy = run.running || following || finishing;

  const start = async () => {
    // One click is one run: a second click in the same moment, or while a run is going, does nothing.
    if (starting.current || busy) return;
    starting.current = true;
    setProblem(null);
    try {
      await run.run();
    } finally {
      starting.current = false;
    }
  };

  const finished = Boolean(seen?.firstAuditAt);
  return (
    <Page heading="Audit your store" description={`${storeName} is connected. Run the first audit to see how it is doing in search, content, speed and AI discovery. Nothing in your store is changed.`}>
      {run.error && (
        <Notice tone="critical" heading="The audit could not finish">
          <s-paragraph>{run.error.message}</s-paragraph>
          {run.error.needsConnection && <s-button slot="primary-action" href="/integrations/shopify">Reconnect Shopify</s-button>}
        </Notice>
      )}
      {tooLong && following && (
        <Notice tone="warning" heading="This audit is taking longer than expected">
          <s-paragraph>It has been running for over 20 minutes. It may be stuck. If it does not finish, contact support.</s-paragraph>
          <s-button slot="primary-action" href="/support">Contact support</s-button>
        </Notice>
      )}
      {(run.error || problem) && !busy && <s-paragraph>Still stuck? <s-link href="/support">Contact support</s-link>.</s-paragraph>}
      {problem && !run.error && !busy && (
        <Notice tone="warning" heading="The audit did not complete">
          <s-paragraph>{problem}</s-paragraph>
        </Notice>
      )}
      <Card tint title={finished ? 'Audit finished' : busy ? 'Auditing your store' : 'Start your first audit'}>
        <div className="rv-col" style={{ gap: 14, maxWidth: '64ch' }}>
          <span className="rv-muted">
            {finished
              ? 'Your results are ready. Opening your dashboard…'
              : busy
                ? 'Rankvora is reading your real products, collections and pages. This takes a few minutes, and you can leave this page: the audit keeps running and the page returns to it.'
                : `Rankvora reads ${storeName}’s real products, collections and pages and checks them. The dashboard opens when the audit has finished.`}
          </span>
          {finished && <Loading label="Loading your results" variant="pillar" />}
          {finished && <div><s-button onClick={() => refreshLive()}>Open the dashboard</s-button></div>}
          {!finished && run.running && (
            <div className="rv-col" style={{ gap: 8 }} aria-live="polite">
              <Bar value={run.progress} label={`Audit progress ${Math.round(run.progress)}%`} />
              <span className="rv-muted">{run.stage ?? 'Starting…'} · {Math.round(run.progress)}%</span>
            </div>
          )}
          {!finished && !run.running && following && (
            <div className="rv-col" style={{ gap: 8 }} aria-live="polite">
              <s-stack direction="inline" gap="base" alignItems="center"><s-spinner accessibilityLabel="Audit running" size="base" /><s-text>{server?.stage ?? 'Starting…'}</s-text></s-stack>
              <span className="rv-muted">This audit is already running. Progress is checked every few seconds.</span>
            </div>
          )}
          {!finished && !busy && (
            <div><s-button variant="primary" disabled={busy} onClick={() => void start()}>{run.error || problem ? 'Start the audit again' : 'Start audit'}</s-button></div>
          )}
        </div>
      </Card>
      <Card title="What happens next"><Steps items={[{ title: 'Rankvora reads your store', text: 'Products, collections, pages and posts, straight from Shopify.', art: 'input' }, { title: 'Rankvora checks four areas', text: 'SEO, content, speed and AI discovery.', art: 'cluster' }, { title: 'You see your results', text: 'The dashboard opens with your scores and what to fix first.', art: 'verify' }]} /></Card>
    </Page>
  );
}
