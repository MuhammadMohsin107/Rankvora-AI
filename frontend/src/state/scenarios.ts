import type { DemoState, ScenarioId, IssueResult } from './types';
import { emptyOnboarding, scanPhases } from '../fixtures/automation';
import { daysAgo, minutesAgo, isoDate } from '../fixtures/util';

export const SCENARIOS: { id: ScenarioId; label: string; description: string }[] = [
  { id: 'returning', label: 'Returning merchant', description: 'Populated dashboard, Audit only mode.' },
  { id: 'first-install', label: 'First installation', description: 'Guided setup not completed; nothing audited yet.' },
  { id: 'scan-running', label: 'Audit running', description: 'A full audit is in progress.' },
  { id: 'assessment-incomplete', label: 'Assessment incomplete', description: 'Speed and AI areas unmeasured; provisional scores.' },
  { id: 'measurement-failure', label: 'Measurement failure', description: 'sitemap.xml returned 429; the area is Unknown, not failed.' },
  { id: 'critical-finding', label: 'Critical finding', description: 'robots.txt blocks product URLs for every crawler.' },
  { id: 'connection-expired', label: 'Connection expired', description: 'Search Console expired, analytics failed, PageSpeed rate-limited.' },
  { id: 'no-approvals', label: 'No approvals waiting', description: 'Queue is empty.' },
  { id: 'failed-verification', label: 'Failed verification', description: 'The next applied change fails verification; retry succeeds.' },
];

const unknown = (r: IssueResult, why: string): IssueResult => ({ ...r, status: 'unknown', observed: `Not assessed. ${why}`, evidence: [], affectedIds: [], affectedCount: 0, findingStatus: 'resolved', fixAvailable: false, lastAssessedAt: null });

export function applyScenario(s: DemoState, scenario: ScenarioId): DemoState {
  s.scenario = scenario;
  const areasOf = (ids: string[], status: 'not-measured' | 'error', note: string) => { s.subAreas = s.subAreas.map((a) => (ids.includes(a.id) ? { ...a, status, statusNote: note } : a)); const set = new Set(ids); s.results = s.results.map((r) => { const t = s.issueTypes.find((x) => x.id === r.issueId)!; return set.has(t.subArea) ? unknown(r, note) : r; }); };
  switch (scenario) {
    case 'first-install':
      s.onboarding = structuredClone(emptyOnboarding);
      s.subAreas = s.subAreas.map((a) => ({ ...a, status: 'not-measured', statusNote: 'No audit has run yet.' }));
      s.results = s.results.map((r) => unknown(r, 'No audit has run yet.'));
      s.scans = []; s.approvals = []; s.batches = []; s.drafts = []; s.scoreHistory = []; s.areaHistory = []; s.areaSettings = {}; s.trackedKeywords = []; s.traffic = []; s.speedTests = []; s.indexInspections = []; s.botTests = [];
      s.connections = s.connections.map((c) => (c.builtIn ? c : { ...c, status: 'skipped', account: undefined, property: undefined, lastSync: undefined }));
      s.prompts = []; s.backlinks = null; s.tickets = []; s.plans = s.plans.filter((p) => p.sample); s.articles = s.articles.map((a) => (a.status === 'awaiting-approval' ? { ...a, status: 'draft', approvalId: undefined } : a));
      break;
    case 'scan-running': {
      const phases = scanPhases(false); phases[0] = { ...phases[0], status: 'done', progress: 100 }; phases[1] = { ...phases[1], status: 'done', progress: 100 }; phases[2] = { ...phases[2], status: 'running', progress: 35 };
      s.scans.unshift({ id: 'scan-015', startedAt: minutesAgo(6), finishedAt: null, status: 'running', trigger: 'manual', urlsPlanned: 285, urlsCrawled: 285, phases, areasMeasured: 8, areasTotal: 25, notes: [] });
      break;
    }
    case 'assessment-incomplete':
      areasOf(['core-web-vitals', 'image-optimization', 'app-script-bloat', 'theme-weight', 'agentic-attributes', 'answerable-qa', 'catalog-feed', 'realtime-indexing', 'agents-llms'], 'not-measured', 'The audit stopped after the crawl was rate-limited (HTTP 429) for 8 minutes.');
      s.scans[0] = { ...s.scans[0], status: 'partial', urlsCrawled: 162, areasMeasured: 14, notes: ['Crawl stopped at 162 of 285 URLs: the storefront returned 429 (rate limited) for 8 minutes.', 'Speed and AI Discovery areas were not reached.', 'Scores shown are provisional and based only on measured areas.'], scoresAfter: {} };
      s.scans[0].phases = s.scans[0].phases.map((p) => (['speed', 'ai'].includes(p.id) ? { ...p, status: 'skipped', progress: 20 } : p));
      break;
    case 'measurement-failure':
      areasOf(['sitemap-indexability'], 'error', 'GET /sitemap.xml returned HTTP 429 (rate limited) during the audit. Recorded as Unknown, not as a failure; the area is re-measured on the next audit.');
      s.scans[0] = { ...s.scans[0], notes: ['sitemap.xml returned HTTP 429 during the audit. Sitemap & indexability is recorded as Unknown and excluded from the SEO score.'] };
      break;
    case 'critical-finding':
      s.results = s.results.map((r) => r.issueId === 'crawler-blocked' ? { ...r, status: 'open', findingStatus: 'open', fixAvailable: false, affectedIds: ['Googlebot', 'Bingbot', 'GPTBot', 'OAI-SearchBot', 'ClaudeBot', 'PerplexityBot'], affectedCount: 6, severityOverride: 'critical', observed: 'robots.txt now contains “Disallow: /products/”. It was changed 2 days ago by a theme app update, so every product URL is blocked for all 6 search and assistant crawlers you selected.', evidence: ['Fetched /robots.txt: Disallow: /products/ on line 7.', 'Search Console reports 212 product URLs as “Blocked by robots.txt” since the change.', 'Product crawl requests from Googlebot dropped 94% in server logs.'] } : r);
      s.scoreHistory.push({ ...s.scoreHistory[s.scoreHistory.length - 1], date: isoDate(daysAgo(0)), note: 'Critical finding detected' });
      break;
    case 'connection-expired':
      s.connections = s.connections.map((c) => c.id === 'gsc' ? { ...c, status: 'expired', error: `The Google authorization expired on ${isoDate(daysAgo(4))}. Reconnect to resume Search Console data.` } : c.id === 'ga4' ? { ...c, status: 'failed', error: 'The last three sync attempts returned 403 (permission removed). Reconnect with an account that has viewer access.' } : c.id === 'psi' ? { ...c, status: 'failed', error: 'Google rate-limited the last measurement. Rankvora retries automatically on the next audit.' } : c.id === 'clarity' ? { ...c, status: 'disconnected', lastSync: undefined } : c);
      s.trafficPartialFrom = isoDate(daysAgo(4));
      s.traffic = s.traffic.map((d) => (d.date >= isoDate(daysAgo(4)) ? { ...d, search: 0, referral: 0, aiReferral: 0, direct: 0, engagedSessions: 0, conversions: 0, revenue: 0, organicClicks: 0, impressions: 0 } : d));
      areasOf(['core-web-vitals'], 'not-measured', 'PageSpeed Insights was rate-limited; Core Web Vitals were not measured.');
      break;
    case 'no-approvals':
      s.approvals = s.approvals.map((a) => ({ ...a, status: a.id === 'ap-article-a22' ? 'rejected' : 'applied', decidedAt: daysAgo(1) }));
      s.batches = s.batches.map((b) => (b.status === 'awaiting-approval' ? { ...b, status: b.id === 'cb-article-a22' ? 'rolled-back' : 'verified', updatedAt: daysAgo(1), timeline: [...b.timeline, { at: daysAgo(1), status: b.id === 'cb-article-a22' ? 'rolled-back' : 'verified', note: b.id === 'cb-article-a22' ? 'Rejected by Dana.' : 'Approved by Dana, applied and verified.', actor: 'Merchant' }] } : b));
      s.drafts = s.drafts.map((d) => ({ ...d, status: 'verified' }));
      s.articles = s.articles.map((a) => (a.id === 'a22' ? { ...a, status: 'draft', approvalId: undefined } : a));
      break;
    case 'failed-verification':
      s.flags.forceVerificationFailure = true;
      break;
    default: break;
  }
  return s;
}
