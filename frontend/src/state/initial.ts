import type { DemoState, ScenarioId, SubArea } from './types';
import { storeProfile } from '../fixtures/store';
import { buildProducts, buildCollections, buildArticles, pagesFixture } from '../fixtures/catalog';
import { subAreasFixture, issueTypesFixture } from '../fixtures/pillars';
import { buildResults } from '../fixtures/results';
import { buildPrompts, buildTraffic } from '../fixtures/tracking';
import { speedTemplates, buildSpeedTests } from '../fixtures/speed';
import { connectionsFixture } from '../fixtures/connections';
import { buildAutomation, buildScans, scheduleFixture, permissionsFixture, billingFixture, notificationsFixture, onboardingFixture, scoreHistoryFixture, indexInspectionsFixture, botTestsFixture } from '../fixtures/automation';
import { backlinksFixture, buildClarity, queriesFixture, ticketsFixture, plansFixture, buildAreaHistory, buildQa } from '../fixtures/extras';
import { NOW } from '../fixtures/util';
import { applyScenario } from './scenarios';
import { overallScore } from './scoring';

export const STATE_VERSION = 40;

/** Which sub-areas can be measured given connections and settings. */
export function measuredAreas(state: Pick<DemoState, 'subAreas' | 'connections' | 'aiSettings' | 'prompts'>): SubArea[] {
  const psi = state.connections.find((c) => c.id === 'psi')?.status === 'connected';
  return state.subAreas.map((a) => {
    if (a.status === 'error') return a;
    if (a.id === 'core-web-vitals') return { ...a, status: psi ? 'measured' : 'not-measured', statusNote: psi ? undefined : 'Connect PageSpeed Insights to measure Core Web Vitals.' };
    if (a.id === 'indexnow') return { ...a, status: state.aiSettings.indexNowPublished ? 'measured' : 'not-measured', statusNote: state.aiSettings.indexNowPublished ? undefined : 'No IndexNow key is published. Generate one in Settings › AI Discovery.' };
    if (a.id === 'prompt-tracking') { const ready = state.prompts.filter((p) => p.runs >= 5).length; return { ...a, analyzed: ready, status: ready ? 'measured' : 'not-measured', statusNote: ready ? undefined : 'Track at least one shopper question; a rate is reported after five checks.' }; }
    return { ...a, status: 'measured', statusNote: undefined };
  });
}

export function buildBaseState(): DemoState {
  const products = buildProducts(); const collections = buildCollections(products); const articles = buildArticles(); const pages = structuredClone(pagesFixture);
  const { drafts, approvals, batches } = buildAutomation(products, collections);
  const partial: Pick<DemoState, 'subAreas' | 'connections' | 'aiSettings' | 'prompts'> = { subAreas: structuredClone(subAreasFixture), connections: structuredClone(connectionsFixture), aiSettings: { indexNowKey: null, indexNowPublished: false, llmsGeneratedAt: null, llmsPublished: false, agentsPublished: false }, prompts: buildPrompts() };
  const subAreas = measuredAreas(partial);
  const results = buildResults(issueTypesFixture, { products, collections, pages, articles }, new Set(subAreas.filter((a) => a.status === 'measured').map((a) => a.id)));
  const state: DemoState = {
    version: STATE_VERSION, scenario: 'returning', store: structuredClone(storeProfile), onboarding: structuredClone(onboardingFixture), permissions: structuredClone(permissionsFixture), schedule: structuredClone(scheduleFixture),
    subAreas, issueTypes: structuredClone(issueTypesFixture), results, resolvedIssueIds: [], products, collections, pages, articles, drafts, approvals, batches, scans: buildScans(),
    prompts: partial.prompts, traffic: buildTraffic(), trafficPartialFrom: null, speedTemplates: structuredClone(speedTemplates), speedTests: buildSpeedTests(),
    indexInspections: structuredClone(indexInspectionsFixture), botTests: structuredClone(botTestsFixture), productReadiness: { checkedAt: null },
    backlinks: structuredClone(backlinksFixture), clarity: buildClarity(), queries: structuredClone(queriesFixture), truthResolutions: {}, qa: buildQa(products, collections, pages, articles), html: {}, focusKeywords: {}, studio: { on: false, perWeek: 2, days: ['Tuesday', 'Friday'], keywordSource: 'both', length: 'standard', tone: 'match', publish: 'review', internalLinks: true, images: true }, trackedKeywords: queriesFixture.slice(0, 9).map((q, i) => ({ keyword: q.query, addedAt: new Date(Date.now() - (40 - i * 3) * 86400000).toISOString() })), areaSettings: {}, areaHistory: buildAreaHistory(products, collections), tickets: structuredClone(ticketsFixture), plans: structuredClone(plansFixture),
    connections: partial.connections, billing: structuredClone(billingFixture), notifications: structuredClone(notificationsFixture), aiSettings: partial.aiSettings,
    scoreHistory: structuredClone(scoreHistoryFixture), flags: { forceVerificationFailure: false, loadingDemo: false, errorDemo: false }, clock: { now: NOW },
  };
  // Keep the last snapshot consistent with the computed scores.
  const o = overallScore(state); const last = state.scoreHistory[state.scoreHistory.length - 1];
  // Earlier audits trail the current scores by a steady, believable amount so the trend ends where the dashboard is.
  const steps = [[11, 9, 12, 6, 14], [9, 7, 10, 4, 12], [6, 5, 7, 3, 8], [3, 2, 4, -2, 4]];
  steps.forEach(([ov, se, co, sp, ai], i) => { const h = state.scoreHistory[i]; if (!h || o.score === null) return; const sub = (v: number | null, d: number) => (v === null ? null : Math.max(0, v - d)); h.overall = sub(o.score, ov); h.seo = sub(o.pillars.seo.score, se); h.content = sub(o.pillars.content.score, co); h.speed = sub(o.pillars.speed.score, sp); h.ai = sub(o.pillars.ai.score, ai); });
  Object.assign(last, { overall: o.score, seo: o.pillars.seo.score, content: o.pillars.content.score, speed: o.pillars.speed.score, ai: o.pillars.ai.score, issuesOpen: o.open });
  state.scans[0].scoresAfter = { overall: o.score, seo: o.pillars.seo.score, content: o.pillars.content.score, speed: o.pillars.speed.score, ai: o.pillars.ai.score };
  state.scans[0].areasMeasured = o.measured;
  state.scans.slice(1).forEach((sc, i) => { const h = state.scoreHistory[state.scoreHistory.length - 2 - i]; if (h && sc.scoresAfter) sc.scoresAfter = { overall: h.overall, seo: h.seo, content: h.content, speed: h.speed, ai: h.ai }; });
  return state;
}
export function buildInitialState(scenario: ScenarioId): DemoState { return applyScenario(buildBaseState(), scenario); }
