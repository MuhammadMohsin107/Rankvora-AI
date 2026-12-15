import { createContext, useCallback, useContext, useEffect, useMemo, useReducer, useRef, useState, type ReactNode } from 'react';
import { useOptionalAuth } from '../context/AuthContext';
import { createEmptyLiveState, hydrateLiveStateDetailed, backendActionFor, isLocalFormAction, describeFailure, NOT_CONNECTED_MESSAGE } from './backendSync';
import { suppressSuccessToastsThisTick, useOptionalToast } from '../host/Toast';
import type { DemoState, ScenarioId, ActionCategory, ChangeLine, ChangeBatch, ApprovalItem, GuidedSetup, Permissions, Schedule, NotificationPrefs, BillingState, ArticleTopic, ResourceType, ScoreSnapshot, IssueResult, PillarId, FeatureState, StudioAutomation, QaItem } from './types';
import { buildInitialState, STATE_VERSION, measuredAreas } from './initial';
import { affectedFor } from '../fixtures/results';
import { buildTraffic, buildPrompts } from '../fixtures/tracking';
import { scanPhases } from '../fixtures/automation';
import { clusterFor } from '../fixtures/extras';
import { buildChangeLines, resourceOf, aiAnswerFor, type FixSource, articleDraftFor, seoDescriptionFor, altTextFor, seoTitleFor, descriptionFor, collectionIntroFor, collectionSeoFor, articleSeoFor } from './generators';
import { overallScore } from './scoring';
import { areaEligible } from './selectors';
import { areaConfig, featureState } from './rules';
import { uid, isoDate } from '../fixtures/util';
import { blockedCrawlers, policyFor } from '../fixtures/crawlers';

const STORAGE_KEY = 'rankvora.demo.state.v' + STATE_VERSION;

export type Action =
  | { type: 'HYDRATE_LIVE'; state: DemoState }
  | { type: 'RESET'; scenario: ScenarioId }
  | { type: 'SET_FLAG'; key: keyof DemoState['flags']; value: boolean }
  | { type: 'SETUP_SET'; patch: Partial<GuidedSetup> }
  | { type: 'ONBOARDING_STEP'; step: number }
  | { type: 'ONBOARDING_COMPLETE' }
  | { type: 'ONBOARDING_SAVE' }
  | { type: 'SET_PERMISSIONS'; patch: Partial<Permissions> }
  | { type: 'SET_SCHEDULE'; patch: Partial<Schedule> }
  | { type: 'SET_NOTIFICATIONS'; patch: Partial<NotificationPrefs> }
  | { type: 'FIX_NOW'; items: { issueId: string; resourceIds?: string[] }[]; source?: FixSource; overrides?: Record<string, string>; ref?: string }
  | { type: 'DRAFT_PREPARE'; resourceType: ResourceType; resourceId: string; field: string }
  | { type: 'DRAFT_SUBMIT'; draftId: string }
  | { type: 'DRAFT_REJECT'; draftId: string }
  | { type: 'DRAFT_KEEP_CURRENT'; draftId: string }
  | { type: 'APPROVE'; approvalId: string; apply?: boolean }
  | { type: 'REJECT'; approvalId: string }
  | { type: 'APPLY'; batchId: string }
  | { type: 'RETRY'; batchId: string }
  | { type: 'UNDO'; batchId: string }
  | { type: 'UNDO_REF'; ref: string }
  | { type: 'TICK'; now: string }
  | { type: 'START_SCAN'; trigger: 'manual' | 'scheduled' | 'onboarding' }
  | { type: 'CONNECT'; id: string; propertyId: string }
  | { type: 'DISCONNECT'; id: string }
  | { type: 'SKIP_CONNECTION'; id: string }
  | { type: 'CONNECTION_ENABLE'; id: string; enabled: boolean }
  | { type: 'CONNECTION_SETTINGS'; id: string; settings: Record<string, string | boolean>; propertyId?: string }
  | { type: 'SYNC_SHOPIFY' }
  | { type: 'CHANGE_PLAN'; planId: BillingState['planId'] }
  | { type: 'CONFIRM_PLAN' }
  | { type: 'CANCEL_PLAN_CHANGE' }
  | { type: 'ARTICLE_PLAN'; title: string; topic: ArticleTopic; scheduledFor?: string; id?: string }
  | { type: 'ARTICLE_PREPARE'; id: string }
  | { type: 'ARTICLE_SET_OUTLINE'; id: string; outline: string[] }
  | { type: 'ARTICLE_REQUEST_APPROVAL'; id: string }
  | { type: 'ARTICLE_SCHEDULE'; id: string; date: string }
  | { type: 'ARTICLE_UNSCHEDULE'; id: string }
  | { type: 'ARTICLE_PUBLISH'; ids: string[]; date?: string }
  | { type: 'ARTICLE_TO_DRAFT'; ids: string[] }
  | { type: 'RESOURCE_SAVE'; resourceType: ResourceType; id: string; patch: { title?: string; text?: string; html?: string; seoTitle?: string; seoDescription?: string; imageAlt?: string }; focusKeyword?: string; ref?: string }
  | { type: 'STUDIO_SAVE'; settings: StudioAutomation }
  | { type: 'CRAWLERS_SAVE'; blocked: string[] }
  | { type: 'QA_SAVE'; item: { id?: string; question: string; answer: string; resourceType: QaItem['resourceType']; resourceId: string; onPage: boolean; source?: QaItem['source'] } }
  | { type: 'QA_DELETE'; ids: string[] }
  | { type: 'QA_SHOW'; ids: string[]; onPage: boolean }
  | { type: 'QA_AI'; ids: string[] }
  | { type: 'PROMPT_ADD'; question: string; brand: string }
  | { type: 'PROMPT_REMOVE'; id: string }
  | { type: 'PROMPT_RUN'; id: string }
  | { type: 'PROMPT_SET_FREQUENCY'; id: string; frequency: 'Weekly' | 'Monthly' | 'Daily' }
  | { type: 'RUN_SPEED_TEST'; templateId: string }
  | { type: 'INSPECT_URLS'; count: number }
  | { type: 'BOT_TEST'; crawler: string; path: string }
  | { type: 'CHECK_PRODUCT_READINESS' }
  | { type: 'AI_GENERATE_INDEXNOW_KEY' }
  | { type: 'AI_SET_INDEXNOW_PUBLISHED'; published: boolean }
  | { type: 'AI_GENERATE_LLMS' }
  | { type: 'AI_SET_LLMS_PUBLISHED'; published: boolean }
  | { type: 'AREA_SAVE'; areaId: string; features: Record<string, FeatureState>; apply?: boolean; ref?: string }
  | { type: 'KEYWORDS_TRACK'; keywords: string[] }
  | { type: 'KEYWORDS_UNTRACK'; keywords: string[] }
  | { type: 'TRUTH_RESOLVE'; key: string; source: string }
  | { type: 'TICKET_CREATE'; topic: string; subject: string; message: string }
  | { type: 'PLAN_CREATE'; keyword: string }
  | { type: 'PLAN_REMOVE'; id: string }
  | { type: 'PLAN_LINK'; planId: string; title: string; articleId: string };

const now = () => new Date().toISOString();

export function categorySetting(p: Permissions, cat: ActionCategory): 'off' | 'review' | 'auto' { if (p.mode === 'autopilot') return 'auto'; if (p.mode === 'analysis') return 'review'; return p.categories[cat]; }
export function canApply(state: DemoState, cat?: ActionCategory): { ok: boolean; reason: string } {
  if (cat && state.permissions.mode === 'hybrid' && state.permissions.categories[cat] === 'off') return { ok: false, reason: `The ${categoryLabel(cat)} category is switched off, so this change cannot be applied.` };
  return { ok: true, reason: '' };
}
export const categoryLabel = (c: ActionCategory) => ({ metadata: 'metadata', 'approved-content': 'approved content', 'image-descriptions': 'image descriptions', 'factual-fields': 'factual fields', 'structured-data': 'owned structured data', redirects: 'approved redirects' }[c]);

function setField(state: DemoState, line: ChangeLine, value: string) {
  const f = line.field;
  if (line.resourceType === 'product') { const p = state.products.find((x) => x.id === line.resourceId); if (!p) return; if (f === 'seoDescription' || f === 'seoTitle' || f === 'imageAlt' || f === 'description' || f === 'category') { p[f] = value; p.updatedAt = now(); } }
  else if (line.resourceType === 'collection') { const c = state.collections.find((x) => x.id === line.resourceId); if (!c) return; if (f === 'description' || f === 'seoDescription' || f === 'seoTitle' || f === 'imageAlt') { c[f] = value; c.updatedAt = now(); } }
  else if (line.resourceType === 'page') { const p = state.pages.find((x) => x.id === line.resourceId); if (!p) return; if (f === 'body' || f === 'seoDescription' || f === 'seoTitle' || f === 'imageAlt') { p[f] = value; p.updatedAt = now(); } if (f === 'redirect') { p.status = value.startsWith('301') ? 'draft' : 'active'; } }
  else if (line.resourceType === 'article') { const a = state.articles.find((x) => x.id === line.resourceId); if (!a) return; if (f === 'seoDescription' || f === 'seoTitle' || f === 'body' || f === 'imageAlt') { a[f] = value; a.updatedAt = now(); } if (f === 'status') { a.status = value as typeof a.status; if (value === 'published') a.publishedAt = now(); a.updatedAt = now(); } }
}

function pushSnapshot(state: DemoState, note: string) {
  const o = overallScore(state);
  const resolved = state.batches.filter((b) => b.status === 'verified' && b.kind === 'change').length;
  const snap: ScoreSnapshot = { date: isoDate(now()), overall: o.score, seo: o.pillars.seo.score, content: o.pillars.content.score, speed: o.pillars.speed.score, ai: o.pillars.ai.score, note, issuesOpen: o.open, issuesResolved: resolved };
  const last = state.scoreHistory[state.scoreHistory.length - 1];
  if (last && last.date === snap.date && !last.note?.startsWith('Audit')) state.scoreHistory[state.scoreHistory.length - 1] = snap; else state.scoreHistory.push(snap);
}

/** Re-evaluate one issue from the current catalogue (or the resolved set for store-level issues). */
function reevaluate(state: DemoState, issueId: string, t: string) {
  const issue = state.issueTypes.find((x) => x.id === issueId); const idx = state.results.findIndex((r) => r.issueId === issueId);
  if (!issue || idx < 0) return;
  const prev = state.results[idx];
  if (prev.status === 'unknown') return;
  const catalogDerived = !['backlink-404', 'canonical-404', 'noindex', 'sitemap-stale', 'internal-404', 'redirect-chains', 'offer-conflict', 'metafields-coverage', 'lcp-slow', 'app-embeds', 'heavy-scripts', 'heavy-css', 'llms-missing', 'crawler-blocked', 'large-images'].includes(issueId);
  const ids = state.resolvedIssueIds.includes(issueId) ? [] : affectedFor(issueId, state);
  const n = ids.length;
  state.results[idx] = n === 0
    ? { ...prev, status: 'passed', affectedIds: [], affectedCount: 0, findingStatus: 'resolved', fixAvailable: false, observed: `0 ${issue.unit} affected after re-verification on ${t.slice(0, 10)}.`, lastAssessedAt: t, verifiedAt: t, evidence: [...prev.evidence.slice(0, 1), `Re-fetched affected ${issue.unit} on ${t.slice(0, 10)}: condition met.`] }
    : { ...prev, status: 'open', affectedIds: catalogDerived ? ids : prev.affectedIds, affectedCount: catalogDerived ? n : prev.affectedCount, findingStatus: 'open', fixAvailable: issue.supportedAction !== 'none', observed: issue.summary.replace('{n}', String(n)).replace('{m}', String(Math.min(9, n))), lastAssessedAt: t };
}

/** Re-checks an issue and the other checks of its area, since one saved value can clear several of them. */
function reevaluateArea(state: DemoState, issueId: string, t: string) {
  reevaluate(state, issueId, t); const area = state.issueTypes.find((x) => x.id === issueId)?.subArea;
  state.issueTypes.filter((i) => i.subArea === area && i.id !== issueId).forEach((i) => { const r = state.results.find((x) => x.issueId === i.id); if (r && ['open', 'resolved'].includes(r.findingStatus)) reevaluate(state, i.id, t); });
}

function createBatch(state: DemoState, opts: { pillar: PillarId; title: string; summary: string; lines: ChangeLine[]; cat: ActionCategory; issueId?: string; draftIds: string[]; evidence: string[]; actor: string }): { batch: ChangeBatch; approval: ApprovalItem } {
  const setting = categorySetting(state.permissions, opts.cat); const auto = setting === 'auto'; const t = now();
  const batchId = uid('cb'); const approvalId = uid('ap');
  const policy = `${categoryLabel(opts.cat)[0].toUpperCase()}${categoryLabel(opts.cat).slice(1)}: ${state.permissions.mode === 'analysis' ? 'Analysis only' : auto ? 'Automatic when supported' : 'Prepare for review'}`;
  const approval: ApprovalItem = { id: approvalId, pillar: opts.pillar, actionCategory: opts.cat, title: opts.title, summary: opts.summary, changes: opts.lines, status: auto ? 'approved' : 'waiting', createdAt: t, decidedAt: auto ? t : undefined, policy, issueId: opts.issueId, batchId, draftIds: opts.draftIds, evidence: opts.evidence, permissionNote: `Requires the ${categoryLabel(opts.cat)} category set to Prepare for review or Automatic. Current mode: ${state.permissions.mode}.` };
  const batch: ChangeBatch = { id: batchId, kind: 'change', title: opts.title, pillar: opts.pillar, status: auto ? 'applying' : 'awaiting-approval', actor: opts.actor, policy, createdAt: t, updatedAt: t, changes: opts.lines, evidence: opts.evidence, undoEligible: true, approvalId, issueId: opts.issueId, draftIds: opts.draftIds, actionCategory: opts.cat, transitionAt: auto ? new Date(Date.now() + 1800).toISOString() : null, timeline: [{ at: t, status: 'created', note: `Batch created (${opts.lines.length} change${opts.lines.length === 1 ? '' : 's'}).`, actor: opts.actor }, auto ? { at: t, status: 'applying', note: 'Automatic policy: applying without approval.', actor: 'Policy' } : { at: t, status: 'awaiting-approval', note: 'Waiting for merchant approval.', actor: 'Policy' }] };
  if (auto) opts.lines.forEach((l) => setField(state, l, l.after));
  state.approvals.unshift(approval); state.batches.unshift(batch);
  state.drafts.forEach((d) => { if (opts.draftIds.includes(d.id)) { d.status = auto ? 'applying' : 'awaiting-approval'; d.approvalId = approvalId; d.batchId = batchId; d.updatedAt = t; d.history.push({ id: uid('r'), at: t, actor: 'Policy', note: auto ? 'Automatic policy: applying.' : 'Queued for approval.', status: d.status }); } });
  if (opts.issueId) { const r = state.results.find((x) => x.issueId === opts.issueId); if (r) r.findingStatus = auto ? 'applying' : 'awaiting-approval'; }
  return { batch, approval };
}

function startApplying(state: DemoState, batch: ChangeBatch, actor: string, note: string) {
  const t = now();
  batch.status = 'applying'; batch.updatedAt = t; batch.transitionAt = new Date(Date.now() + 1800).toISOString();
  batch.timeline.push({ at: t, status: 'applying', note, actor });
  batch.changes.forEach((l) => setField(state, l, l.after));
  state.drafts.forEach((d) => { if (batch.draftIds.includes(d.id)) { d.status = 'applying'; d.updatedAt = t; d.history.push({ id: uid('r'), at: t, actor, note, status: 'applying' }); } });
  if (batch.issueId) { const r = state.results.find((x) => x.issueId === batch.issueId); if (r) r.findingStatus = 'applying'; }
}

function proposedFor(state: DemoState, resourceType: ResourceType, resourceId: string, field: string): { current: string; proposed: string; label: string; sources: string[]; issueId?: string } | null {
  if (resourceType === 'product') {
    const p = state.products.find((x) => x.id === resourceId); if (!p) return null;
    if (field === 'seoDescription') return { current: p.seoDescription, proposed: seoDescriptionFor(p), label: 'Meta description', sources: ['Product title and type', 'Material attribute', 'Shipping policy page'], issueId: 'meta-missing' };
    if (field === 'seoTitle') return { current: p.seoTitle, proposed: seoTitleFor(p), label: 'Title tag', sources: ['Product title', 'Brand name'], issueId: p.seoTitle.length > 60 ? 'title-long' : 'title-duplicate' };
    if (field === 'imageAlt') return { current: p.imageAlt, proposed: altTextFor(p), label: 'Featured image alt text', sources: ['Product title', 'Material attribute'], issueId: 'alt-missing' };
    if (field === 'description') return { current: p.description, proposed: descriptionFor(p), label: 'Description', sources: ['Product attributes and metafields', 'Variants', 'Care guide page', 'Shipping policy page', 'Returns policy page'], issueId: !p.description ? 'no-description' : 'near-identical' };
    if (field === 'category') return { current: p.category, proposed: p.category || 'Furniture', label: 'Product category', sources: ['Product type'], issueId: 'no-category' };
  }
  if (resourceType === 'collection') {
    const c = state.collections.find((x) => x.id === resourceId); if (!c) return null;
    if (field === 'description') return { current: c.description, proposed: collectionIntroFor(c.title, c.productIds.length), label: 'Description', sources: ['Collection products', 'Shipping policy page', 'Returns policy page'], issueId: 'collection-no-desc' };
    if (field === 'seoDescription') return { current: c.seoDescription, proposed: collectionSeoFor(c.title, c.productIds.length), label: 'Meta description', sources: ['Collection title', 'Product count'], issueId: 'meta-missing' };
    if (field === 'seoTitle') return { current: c.seoTitle, proposed: `${c.title} | Northline Home`, label: 'Title tag', sources: ['Collection title'] };
  }
  if (resourceType === 'page') {
    const p = state.pages.find((x) => x.id === resourceId); if (!p) return null;
    if (field === 'seoDescription') return { current: p.seoDescription, proposed: `${p.title} at Northline Home. ${p.body.split('. ')[0]}.`.slice(0, 155), label: 'Meta description', sources: ['Page body'], issueId: 'meta-missing' };
    if (field === 'body') return { current: p.body, proposed: `${p.body} Questions? Email hello@northline.example.`, label: 'Body', sources: ['Page body', 'Contact page'] };
  }
  if (resourceType === 'article') {
    const a = state.articles.find((x) => x.id === resourceId); if (!a) return null;
    if (field === 'seoDescription') return { current: a.seoDescription, proposed: articleSeoFor(a), label: 'Meta description', sources: ['Article title'], issueId: 'meta-missing' };
    if (field === 'body') return { current: a.body, proposed: `${a.body}\n\nUpdated ${isoDate(now())}: prices, sizes and delivery times checked against the current catalogue and policies.`, label: 'Body (refresh)', sources: ['Product specifications', 'Shipping policy page'], issueId: 'articles-stale' };
  }
  return null;
}

/**
 * Saves a fix straight away: writes the new values, re-checks the issue and keeps a record with the previous values so the
 * save can be undone. There is no approval step; the merchant confirmed in the dialog (or a rule that is on did it).
 */
function fixNow(state: DemoState, issueId: string, resourceIds: string[] | undefined, source: FixSource, overrides: Record<string, string> | undefined, actor: string, t: string, ref?: string): number {
  const issue = state.issueTypes.find((r) => r.id === issueId); const result = state.results.find((r) => r.issueId === issueId);
  if (!issue || !result || result.status !== 'open' || issue.supportedAction === 'none') return 0;
  const prepared = buildChangeLines(state, issue, result, resourceIds, source); if (!prepared.lines.length) return 0;
  // The dialog sends the exact text it showed, keyed by page and field, so what was previewed is what is saved.
  if (overrides) prepared.lines.forEach((l) => { const o = (overrides[`${l.resourceId}:${l.field}`] ?? overrides[l.resourceId])?.trim(); if (o) l.after = o; });
  const n = prepared.lines.length; const previousResult = structuredClone(result);
  prepared.lines.forEach((l) => setField(state, l, l.after));
  const how = actor === 'Rule' ? 'Saved automatically by a rule in Settings' : source === 'ai' ? 'Saved by you · AI rewrite' : 'Saved by you';
  state.batches.unshift({ id: uid('cb'), kind: 'change', title: prepared.title, pillar: issue.pillar, status: 'verified', actor: actor === 'Rule' ? 'Rule in Settings' : 'Merchant', policy: how, createdAt: t, updatedAt: t, changes: prepared.lines, evidence: result.evidence, undoEligible: true, issueId: issue.id, draftIds: [], actionCategory: issue.actionCategory ?? undefined, transitionAt: null, previousResult, ref,
    verificationNote: `Saved and checked on ${isoDate(t)}: all ${n} change${n === 1 ? '' : 's'} present in Shopify.`, timeline: [{ at: t, status: 'created', note: `${n} change${n === 1 ? '' : 's'} confirmed and saved.`, actor: actor === 'Rule' ? 'Rule in Settings' : 'Merchant' }, { at: t, status: 'verified', note: 'Values re-read from Shopify: all present.', actor: 'Verifier' }] });
  const catalogDerived = ['product', 'collection', 'article'].includes(issue.resourceType) && !['offer-conflict', 'large-images', 'canonical-404', 'noindex'].includes(issue.id) || issue.id === 'meta-missing';
  if (!catalogDerived) { const remaining = result.affectedIds.filter((id) => !prepared.lines.some((c) => c.resourceId === id || c.field === id)); if (remaining.length === 0) state.resolvedIssueIds.push(issue.id); else { result.affectedIds = remaining; result.affectedCount = remaining.length; } }
  reevaluateArea(state, issue.id, t);
  return n;
}
/** Fixes every open issue in an area that its switched-on rules cover. */
function fixArea(state: DemoState, areaId: string, t: string, ref?: string) {
  let n = 0;
  // Eligibility is re-read before each issue: one saved value can clear a second check on the same page.
  state.issueTypes.filter((i) => i.subArea === areaId).forEach((i) => { const e = areaEligible(state, areaId).find((x) => x.issueId === i.id); if (e) n += fixNow(state, e.issueId, e.ids, 'saved', undefined, 'Rule', t, ref); });
  if (n) pushSnapshot(state, `Rules applied: ${state.subAreas.find((a) => a.id === areaId)?.name ?? areaId}`);
}
/** Checks that pass for as long as a setting is on (schema types, share tags, hreflang and the like). */
function syncSettingChecks(state: DemoState, areaId: string, t: string) {
  areaConfig(areaId).features.forEach((f) => { if (!f.resolves) return; const on = featureState(state, areaId, f).on;
    f.resolves.forEach((issueId) => { const has = state.resolvedIssueIds.includes(issueId); if (on && !has) state.resolvedIssueIds.push(issueId); else if (!on && has) state.resolvedIssueIds = state.resolvedIssueIds.filter((x) => x !== issueId); else return; reevaluate(state, issueId, t); }); });
}

function undoBatch(state: DemoState, b: ChangeBatch, t: string) {
  if (b.status !== 'verified' || !b.undoEligible) return;
  b.changes.forEach((l) => { setField(state, l, l.before); if (l.field === 'description' || l.field === 'body') delete state.html[l.resourceId]; });
  b.status = 'rolled-back'; b.undoEligible = false; b.updatedAt = t;
  b.timeline.push({ at: t, status: 'undo-requested', note: 'Undo requested by the merchant.', actor: 'Merchant' }, { at: t, status: 'rolled-back', note: `Previous values restored on ${b.changes.length} resource${b.changes.length === 1 ? '' : 's'} and re-verified.`, actor: 'Verifier' });
  state.drafts.forEach((d) => { if (b.draftIds.includes(d.id)) { d.status = 'rolled-back'; d.updatedAt = t; d.history.push({ id: uid('r'), at: t, actor: 'Merchant', note: 'Undone; previous value restored.', status: 'rolled-back' }); } });
  if (b.issueId) { state.resolvedIssueIds = state.resolvedIssueIds.filter((x) => x !== b.issueId); if (b.previousResult) { const idx = state.results.findIndex((r) => r.issueId === b.issueId); if (idx >= 0) state.results[idx] = { ...b.previousResult, findingStatus: 'open', lastAssessedAt: t }; } reevaluateArea(state, b.issueId, t); }
  state.articles.forEach((ar) => { if (b.changes.some((c) => c.resourceType === 'article' && c.resourceId === ar.id && c.field === 'status')) { ar.status = 'draft'; ar.publishedAt = undefined; } });
  pushSnapshot(state, `Undo: ${b.title}`);
}

/** Topics AI proposes when automation may look beyond the tracked keywords. Fixture list. */
const AI_TOPICS = ['how to choose a dining table size', 'linen vs cotton sofa covers', 'best wood for a bookshelf', 'how to style a small living room', 'how to care for ceramic lamps', 'walnut vs oak furniture', 'what size rug for a living room', 'how to mix wood tones in one room'];
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
export const articleTitleFor = (kw: string) => { const c = kw[0].toUpperCase() + kw.slice(1); return /^(how|what|why|which|best)\b/.test(kw) ? c : / vs /.test(kw) ? `${c}: which should you choose?` : `${c}: a buying guide`; };
/**
 * Automation: for the next four weeks, every chosen publishing day gets an article. AI picks the keyword, writes the
 * draft from store facts and gives it that date. Review mode leaves it as a dated draft; otherwise it is scheduled.
 */
function fillStudioQueue(state: DemoState, t: string) {
  const st = state.studio; if (!st.on || !st.days.length) return;
  const pool = [...(st.keywordSource !== 'ai' ? state.trackedKeywords.map((k) => k.keyword) : []), ...(st.keywordSource !== 'tracked' ? AI_TOPICS : [])].filter((k, i, all) => all.indexOf(k) === i && !k.includes(state.store.name.toLowerCase()) && !state.articles.some((a) => a.keyword === k));
  const today = new Date(t);
  for (let d = 1; d <= 28 && pool.length; d++) {
    const day = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() + d, 14)); if (!st.days.includes(WEEKDAYS[day.getUTCDay()])) continue;
    const iso = day.toISOString(); if (state.articles.some((a) => a.auto && a.scheduledFor?.slice(0, 10) === iso.slice(0, 10))) continue;
    const keyword = pool.shift()!; const title = articleTitleFor(keyword); const topic: ArticleTopic = /care/.test(keyword) ? 'product-care' : / vs /.test(keyword) ? 'comparison' : 'product-guide'; const draft = articleDraftFor(title, topic);
    const article = { id: uid('a'), handle: title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''), title, topic, status: (st.publish === 'auto' ? 'scheduled' : 'draft') as 'scheduled' | 'draft', scheduledFor: iso, outline: draft.outline, body: draft.body, seoTitle: `${title} | Northline Home`.slice(0, 68), seoDescription: '', locale: 'en' as const, updatedAt: t, sources: draft.sources, wordCount: st.length === 'short' ? 600 : st.length === 'long' ? 1800 : draft.wordCount, keyword, auto: true, imageAlt: st.images ? title : '' };
    article.seoDescription = articleSeoFor(article); state.articles.unshift(article);
  }
}

export function reducer(prev: DemoState, action: Action): DemoState {
  if (action.type === 'HYDRATE_LIVE') return action.state;
  if (action.type === 'RESET') return buildInitialState(action.scenario);
  const state = structuredClone(prev); const t = now();
  switch (action.type) {
    case 'SET_FLAG': state.flags[action.key] = action.value; break;
    case 'SETUP_SET': Object.assign(state.onboarding.setup, action.patch); break;
    case 'ONBOARDING_STEP': state.onboarding.step = action.step; break;
    case 'ONBOARDING_COMPLETE': state.onboarding.completed = true; state.onboarding.completedAt = t; state.onboarding.step = 5; break;
    case 'ONBOARDING_SAVE': break; // Connected store only: re-saves the answers of a finished setup on the server. The demo keeps them in the browser already.
    case 'SET_PERMISSIONS': Object.assign(state.permissions, action.patch); break;
    case 'SET_SCHEDULE': Object.assign(state.schedule, action.patch); break;
    case 'SET_NOTIFICATIONS': Object.assign(state.notifications, action.patch); break;
    case 'FIX_NOW': { let n = 0; action.items.forEach((it) => { n += fixNow(state, it.issueId, it.resourceIds, action.source ?? 'saved', action.overrides, 'Merchant', t, action.ref); }); if (n) pushSnapshot(state, `Saved: ${n} change${n === 1 ? '' : 's'}`); break; }
    case 'DRAFT_PREPARE': {
      const p = proposedFor(state, action.resourceType, action.resourceId, action.field); if (!p) break;
      if (state.drafts.some((d) => d.resourceType === action.resourceType && d.resourceId === action.resourceId && d.field === action.field && ['proposed', 'awaiting-approval', 'approved', 'applying', 'verifying'].includes(d.status))) break;
      state.drafts.unshift({ id: uid('d'), resourceType: action.resourceType, resourceId: action.resourceId, field: action.field, fieldLabel: p.label, current: p.current, proposed: p.proposed, status: 'proposed', sources: p.sources, validation: [{ check: 'Length within limits', ok: action.field !== 'seoDescription' || p.proposed.length <= 160, note: `${p.proposed.length} characters` }, { check: 'Facts traced to sources', ok: true, note: 'Only facts from the listed sources' }, { check: `Tone: ${state.onboarding.setup.tone || 'clear'}`, ok: true, note: 'Short sentences, no superlatives' }], createdAt: t, updatedAt: t, history: [{ id: uid('r'), at: t, actor: 'Merchant', note: 'Draft prepared on request.', status: 'proposed' }], issueId: p.issueId });
      break;
    }
    case 'DRAFT_SUBMIT': {
      const d = state.drafts.find((x) => x.id === action.draftId); if (!d || d.status !== 'proposed') break;
      const cat: ActionCategory = d.field === 'imageAlt' ? 'image-descriptions' : d.field === 'category' ? 'factual-fields' : d.field === 'seoDescription' || d.field === 'seoTitle' ? 'metadata' : 'approved-content';
      const title = state.products.find((p) => p.id === d.resourceId)?.title ?? state.collections.find((c) => c.id === d.resourceId)?.title ?? state.pages.find((p) => p.id === d.resourceId)?.title ?? state.articles.find((a) => a.id === d.resourceId)?.title ?? d.resourceId;
      const pillar: PillarId = cat === 'metadata' || cat === 'image-descriptions' ? 'seo' : cat === 'factual-fields' ? 'ai' : 'content';
      createBatch(state, { pillar, title: `Update ${d.fieldLabel.toLowerCase()}: ${title}`, summary: `Single ${d.fieldLabel.toLowerCase()} change prepared from the ${d.resourceType} page.`, lines: [{ resourceType: d.resourceType, resourceId: d.resourceId, resourceTitle: title, field: d.field, fieldLabel: d.fieldLabel, before: d.current, after: d.proposed }], cat, issueId: d.issueId, draftIds: [d.id], evidence: d.sources.map((s) => `Source: ${s}`), actor: 'Merchant' });
      break;
    }
    case 'DRAFT_REJECT': { const d = state.drafts.find((x) => x.id === action.draftId); if (d) { d.status = 'rejected'; d.updatedAt = t; d.history.push({ id: uid('r'), at: t, actor: 'Merchant', note: 'Rejected.', status: 'rejected' }); } break; }
    case 'DRAFT_KEEP_CURRENT': { const d = state.drafts.find((x) => x.id === action.draftId); if (d) { d.status = 'kept-current'; d.updatedAt = t; d.history.push({ id: uid('r'), at: t, actor: 'Merchant', note: 'Kept the current content.', status: 'kept-current' }); } break; }
    case 'APPROVE': {
      const a = state.approvals.find((x) => x.id === action.approvalId); if (!a || a.status !== 'waiting') break;
      a.status = 'approved'; a.decidedAt = t;
      const b = state.batches.find((x) => x.id === a.batchId);
      if (b) { b.status = 'approved'; b.updatedAt = t; b.timeline.push({ at: t, status: 'approved', note: 'Approved by the merchant.', actor: 'Merchant' }); }
      state.drafts.forEach((d) => { if (a.draftIds.includes(d.id)) { d.status = 'approved'; d.updatedAt = t; d.history.push({ id: uid('r'), at: t, actor: 'Merchant', note: 'Approved.', status: 'approved' }); } });
      if (action.apply && b && canApply(state, a.actionCategory).ok) startApplying(state, b, 'Merchant', 'Approved and applied by the merchant.');
      break;
    }
    case 'REJECT': {
      const a = state.approvals.find((x) => x.id === action.approvalId); if (!a || a.status !== 'waiting') break;
      a.status = 'rejected'; a.decidedAt = t;
      const b = state.batches.find((x) => x.id === a.batchId);
      if (b) { b.status = 'rolled-back'; b.undoEligible = false; b.updatedAt = t; b.timeline.push({ at: t, status: 'rolled-back', note: 'Rejected by the merchant; nothing was applied.', actor: 'Merchant' }); }
      state.drafts.forEach((d) => { if (a.draftIds.includes(d.id)) { d.status = 'rejected'; d.updatedAt = t; d.history.push({ id: uid('r'), at: t, actor: 'Merchant', note: 'Rejected.', status: 'rejected' }); } });
      if (a.issueId) { const r = state.results.find((x) => x.issueId === a.issueId); if (r && r.status === 'open') r.findingStatus = 'open'; }
      state.articles.forEach((ar) => { if (ar.approvalId === a.id) { ar.status = 'draft'; ar.approvalId = undefined; } });
      break;
    }
    case 'APPLY': { const b = state.batches.find((x) => x.id === action.batchId); if (!b || b.status !== 'approved' || !canApply(state, b.actionCategory).ok) break; startApplying(state, b, 'Merchant', 'Applied by the merchant.'); break; }
    case 'RETRY': { const b = state.batches.find((x) => x.id === action.batchId); if (!b || b.status !== 'failed' || !canApply(state, b.actionCategory).ok) break; b.failureReason = undefined; b.timeline.push({ at: t, status: 'retry', note: 'Retry requested by the merchant.', actor: 'Merchant' }); startApplying(state, b, 'Merchant', 'Retrying the change.'); break; }
    case 'UNDO': { const b = state.batches.find((x) => x.id === action.batchId); if (b) undoBatch(state, b, t); break; }
    case 'UNDO_REF': state.batches.filter((b) => b.ref === action.ref).forEach((b) => undoBatch(state, b, t)); break;
    case 'TICK': {
      const nowMs = new Date(action.now).getTime(); let changed = false;
      state.batches.forEach((b) => {
        if (!b.transitionAt || new Date(b.transitionAt).getTime() > nowMs) return;
        changed = true;
        if (b.status === 'applying') {
          b.status = 'verifying'; b.updatedAt = t; b.transitionAt = new Date(nowMs + 2200).toISOString();
          b.timeline.push({ at: t, status: 'verifying', note: `Re-fetching ${b.changes.length} affected URL${b.changes.length === 1 ? '' : 's'} to confirm the change.`, actor: 'Verifier' });
          state.drafts.forEach((d) => { if (b.draftIds.includes(d.id)) { d.status = 'verifying'; d.updatedAt = t; } });
          if (b.issueId) { const r = state.results.find((x) => x.issueId === b.issueId); if (r) r.findingStatus = 'verifying'; }
        } else if (b.status === 'verifying') {
          b.transitionAt = null; b.updatedAt = t;
          if (state.flags.forceVerificationFailure) {
            state.flags.forceVerificationFailure = false; b.status = 'failed';
            b.failureReason = `Verification failed: ${b.changes[0]?.resourceTitle ?? 'the first resource'} still showed the previous value when re-fetched. The change was reverted so the store matches what was verified.`;
            b.timeline.push({ at: t, status: 'failed', note: b.failureReason, actor: 'Verifier' });
            b.changes.forEach((l) => setField(state, l, l.before));
            state.drafts.forEach((d) => { if (b.draftIds.includes(d.id)) { d.status = 'failed'; d.updatedAt = t; d.history.push({ id: uid('r'), at: t, actor: 'Verifier', note: 'Verification failed; previous value restored.', status: 'failed' }); } });
            if (b.issueId) { const r = state.results.find((x) => x.issueId === b.issueId); if (r) r.findingStatus = 'failed'; }
            const a = state.approvals.find((x) => x.id === b.approvalId); if (a) a.status = 'approved';
          } else {
            b.status = 'verified'; b.verificationNote = `Verified on ${isoDate(t)}: all ${b.changes.length} change${b.changes.length === 1 ? '' : 's'} present when re-fetched.`;
            b.timeline.push({ at: t, status: 'verified', note: b.verificationNote, actor: 'Verifier' });
            state.drafts.forEach((d) => { if (b.draftIds.includes(d.id)) { d.status = 'verified'; d.updatedAt = t; d.history.push({ id: uid('r'), at: t, actor: 'Verifier', note: 'Applied and verified.', status: 'verified' }); } });
            const a = state.approvals.find((x) => x.id === b.approvalId); if (a) a.status = 'applied';
            state.articles.forEach((ar) => { if (ar.approvalId === a?.id) ar.approvalId = undefined; });
            if (b.issueId) {
              const prevRes = state.results.find((r) => r.issueId === b.issueId); b.previousResult = prevRes ? structuredClone(prevRes) : null;
              const issue = state.issueTypes.find((x) => x.id === b.issueId)!;
              const catalogDerived = ['product', 'collection', 'article'].includes(issue.resourceType) && !['offer-conflict', 'large-images', 'canonical-404', 'noindex'].includes(issue.id) || issue.id === 'meta-missing';
              if (!catalogDerived) { const remaining = prevRes ? prevRes.affectedIds.filter((id) => !b.changes.some((c) => c.resourceId === id || c.field === id)) : []; if (remaining.length === 0) state.resolvedIssueIds.push(b.issueId); else if (prevRes) { prevRes.affectedIds = remaining; prevRes.affectedCount = remaining.length; } }
              reevaluate(state, b.issueId, t);
            }
            pushSnapshot(state, `Verified: ${b.title}`);
          }
        }
      });
      const scan = state.scans.find((s) => s.status === 'running');
      if (scan) {
        changed = true;
        const cur = scan.phases.find((p) => p.status === 'running') ?? scan.phases.find((p) => p.status === 'pending');
        if (cur) { cur.status = 'running'; cur.progress = Math.min(100, cur.progress + 14); if (cur.id === 'crawl') scan.urlsCrawled = Math.round((cur.progress / 100) * scan.urlsPlanned); if (cur.progress >= 100) { cur.status = 'done'; scan.areasMeasured = Math.min(scan.areasTotal, scan.areasMeasured + 4); } }
        else {
          scan.status = 'complete'; scan.finishedAt = t; scan.urlsCrawled = scan.urlsPlanned;
          state.subAreas = measuredAreas(state);
          const measured = new Set(state.subAreas.filter((a) => a.status === 'measured').map((a) => a.id));
          state.results = state.issueTypes.map((issue) => {
            const current = state.results.find((r) => r.issueId === issue.id)!;
            if (!measured.has(issue.subArea)) return { ...current, status: 'unknown', affectedIds: [], affectedCount: 0, observed: 'Not assessed: the sub-area was not measured.', evidence: [], findingStatus: 'resolved', fixAvailable: false, lastAssessedAt: null };
            if (['awaiting-approval', 'applying', 'verifying'].includes(current.findingStatus)) return { ...current, lastAssessedAt: t };
            const ids = state.resolvedIssueIds.includes(issue.id) ? [] : affectedFor(issue.id, state);
            const open = ids.length > 0;
            return { issueId: issue.id, status: open ? 'open' : 'passed', affectedIds: ids, affectedCount: ids.length, observed: open ? issue.summary.replace('{n}', String(ids.length)).replace('{m}', String(Math.min(9, ids.length))) : `Checked on this audit: no ${issue.unit} affected.`, expected: issue.why, evidence: open ? [`Found on the audit of ${t.slice(0, 10)}: ${ids.length} ${issue.unit} affected.`, 'Evidence rows list every affected resource with the value read from Shopify.'] : [`Assessed on ${t.slice(0, 10)}.`], findingStatus: open ? 'open' : 'resolved', fixAvailable: open && issue.supportedAction !== 'none', lastAssessedAt: t, severityOverride: current.severityOverride };
          });
          const o = overallScore(state);
          scan.areasMeasured = o.measured; scan.notes = state.subAreas.filter((a) => a.status !== 'measured').map((a) => `${a.name} not measured: ${a.statusNote ?? ''}`);
          scan.scoresAfter = { overall: o.score, seo: o.pillars.seo.score, content: o.pillars.content.score, speed: o.pillars.speed.score, ai: o.pillars.ai.score };
          const sb = state.batches.find((b) => b.id === scan.id); if (sb) { sb.status = 'verified'; sb.updatedAt = t; sb.timeline.push({ at: t, status: 'verified', note: 'Audit complete.', actor: 'Scan' }); sb.evidence = [`${scan.urlsCrawled} URLs crawled.`, `${o.measured} of ${o.total} sub-areas measured.`]; }
          pushSnapshot(state, `Audit ${scan.id}`); state.scoreHistory[state.scoreHistory.length - 1].note = `Audit ${scan.id}`;
          // Autopilot: rules that are switched on fix what the audit just found. In Audit only mode nothing changes by itself.
          if (state.permissions.mode === 'autopilot') Object.keys(state.areaSettings).forEach((areaId) => fixArea(state, areaId, t));
        }
      }
      if (!changed) return prev;
      break;
    }
    case 'START_SCAN': {
      if (state.scans.some((s) => s.status === 'running')) break;
      const id = `scan-${String(state.scans.length + 15).padStart(3, '0')}`;
      state.scans.unshift({ id, startedAt: t, finishedAt: null, status: 'running', trigger: action.trigger, urlsPlanned: state.store.counts.publicUrls, urlsCrawled: 0, phases: scanPhases(false), areasMeasured: 0, areasTotal: state.subAreas.length, notes: [] });
      state.batches.unshift({ id, kind: 'scan', title: action.trigger === 'onboarding' ? 'First audit' : `${action.trigger === 'manual' ? 'Manual' : 'Scheduled'} audit`, pillar: 'seo', status: 'applying', actor: action.trigger === 'manual' ? 'Merchant' : 'Schedule', policy: 'Audit', createdAt: t, updatedAt: t, changes: [], evidence: [], undoEligible: false, draftIds: [], timeline: [{ at: t, status: 'created', note: 'Audit started.', actor: action.trigger === 'manual' ? 'Merchant' : 'Schedule' }] });
      break;
    }
    case 'CONNECT': {
      const c = state.connections.find((x) => x.id === action.id); if (!c) break;
      const prop = c.availableProperties.find((p) => p.id === action.propertyId);
      c.status = 'connected'; c.account = c.id === 'psi' ? 'Rankvora quota' : 'ops@northline.example'; c.property = prop?.label ?? action.propertyId; c.lastSync = t; c.error = undefined; c.paused = false;
      if (c.id === 'gsc' || c.id === 'ga4') { if (state.connections.filter((x) => x.id === 'gsc' || x.id === 'ga4').every((x) => x.status === 'connected')) { state.traffic = buildTraffic(); state.trafficPartialFrom = null; } }
      if (c.id === 'psi') { state.subAreas = measuredAreas(state); }
      break;
    }
    case 'DISCONNECT': { const c = state.connections.find((x) => x.id === action.id); if (!c || c.builtIn) break; c.status = 'disconnected'; c.lastSync = undefined; c.error = undefined; c.paused = false; c.account = undefined; c.property = undefined; if (c.id === 'psi') { state.subAreas = measuredAreas(state); state.results = state.results.map((r) => (state.issueTypes.find((x) => x.id === r.issueId)!.subArea === 'core-web-vitals' ? { ...r, status: 'unknown', affectedIds: [], affectedCount: 0, observed: 'Not assessed: PageSpeed Insights is disconnected.', findingStatus: 'resolved', fixAvailable: false, lastAssessedAt: null } : r)); } break; }
    // Switching an integration off keeps the account and property; its data simply stops being used until it is switched on again.
    case 'CONNECTION_ENABLE': { const c = state.connections.find((x) => x.id === action.id); if (!c || c.builtIn || !c.account) break; c.paused = !action.enabled; c.status = action.enabled ? 'connected' : 'disconnected'; if (action.enabled) c.lastSync = t; if (c.id === 'gsc' || c.id === 'ga4') { const both = state.connections.filter((x) => x.id === 'gsc' || x.id === 'ga4').every((x) => x.status === 'connected'); if (both) { state.traffic = buildTraffic(); state.trafficPartialFrom = null; } } break; }
    case 'CONNECTION_SETTINGS': { const c = state.connections.find((x) => x.id === action.id); if (!c) break; c.settings = { ...action.settings }; if (action.propertyId) { const prop = c.availableProperties.find((p) => p.id === action.propertyId); if (prop) c.property = prop.label; } break; }
    case 'SKIP_CONNECTION': { const c = state.connections.find((x) => x.id === action.id); if (c && !c.builtIn) { c.status = 'skipped'; c.error = undefined; } break; }
    case 'SYNC_SHOPIFY': { const c = state.connections.find((x) => x.id === 'shopify'); if (c) c.lastSync = t; break; }
    case 'CHANGE_PLAN': state.billing.pendingPlanId = action.planId; break;
    case 'CANCEL_PLAN_CHANGE': state.billing.pendingPlanId = undefined; break;
    case 'CONFIRM_PLAN': { if (!state.billing.pendingPlanId) break; const limits: Record<BillingState['planId'], number[]> = { free: [300, 25, 60, 40, 100], growth: [1000, 200, 300, 120, 500], scale: [5000, 1000, 1500, 400, 2000] }; state.billing.planId = state.billing.pendingPlanId; state.billing.pendingPlanId = undefined; state.billing.allowances.forEach((a, i) => { a.limit = limits[state.billing.planId][i]; }); break; }
    case 'ARTICLE_PLAN': { const id = action.id ?? uid('a'); state.articles.unshift({ id, handle: action.title.toLowerCase().replace(/[^a-z0-9]+/g, '-'), title: action.title, topic: action.topic, status: 'planned', scheduledFor: action.scheduledFor, outline: [], body: '', seoTitle: `${action.title} | Northline Home`, seoDescription: '', locale: 'en', updatedAt: t, sources: [], wordCount: 0 }); break; }
    case 'ARTICLE_SET_OUTLINE': { const a = state.articles.find((x) => x.id === action.id); if (!a) break; a.outline = a.outline.filter((h) => action.outline.includes(h)); a.body = a.body.split('\n\n').filter((para) => a.outline.some((h) => para.startsWith(h + '.'))).join('\n\n'); a.wordCount = a.body.split(/\s+/).length * 4 + 180; break; }
    case 'ARTICLE_PREPARE': { const a = state.articles.find((x) => x.id === action.id); if (!a) break; const d = articleDraftFor(a.title, a.topic); a.outline = d.outline; a.body = d.body; a.wordCount = d.wordCount; a.sources = d.sources; a.status = 'draft'; a.seoDescription = articleSeoFor(a); a.updatedAt = t; break; }
    case 'ARTICLE_REQUEST_APPROVAL': { const a = state.articles.find((x) => x.id === action.id); if (!a || a.status !== 'draft') break; const { approval } = createBatch(state, { pillar: 'content', title: `Publish article: ${a.title}`, summary: a.scheduledFor ? `Publication scheduled for ${a.scheduledFor.slice(0, 10)} once approved.` : 'Publication is set to “After approval”.', lines: [{ resourceType: 'article', resourceId: a.id, resourceTitle: a.title, field: 'status', fieldLabel: 'Status', before: 'draft', after: a.scheduledFor ? 'scheduled' : 'published' }], cat: 'approved-content', draftIds: [], evidence: ['Draft passed validation: facts traced to product specifications and policy pages.'], actor: 'Merchant' }); a.status = approval.status === 'approved' ? (a.scheduledFor ? 'scheduled' : 'published') : 'awaiting-approval'; a.approvalId = approval.id; a.updatedAt = t; break; }
    case 'ARTICLE_SCHEDULE': { const a = state.articles.find((x) => x.id === action.id); if (a) { a.scheduledFor = action.date; if (a.status === 'published') a.status = 'scheduled'; a.updatedAt = t; } break; }
    case 'ARTICLE_UNSCHEDULE': { const a = state.articles.find((x) => x.id === action.id); if (a) { a.scheduledFor = undefined; if (a.status === 'scheduled') a.status = 'draft'; a.updatedAt = t; } break; }
    case 'ARTICLE_PUBLISH': action.ids.forEach((id) => { const a = state.articles.find((x) => x.id === id); if (!a || !a.body) return; const later = action.date && new Date(action.date).getTime() > Date.now(); a.status = later ? 'scheduled' : 'published'; a.scheduledFor = later ? action.date : undefined; if (!later) a.publishedAt = t; a.approvalId = undefined; a.updatedAt = t; }); break;
    case 'ARTICLE_TO_DRAFT': action.ids.forEach((id) => { const a = state.articles.find((x) => x.id === id); if (!a || a.status === 'planned') return; a.status = 'draft'; a.publishedAt = undefined; a.updatedAt = t; }); break;
    case 'CRAWLERS_SAVE': { state.aiSettings.blockedCrawlers = [...action.blocked]; const policy = policyFor(action.blocked); if (policy) state.onboarding.setup.crawlerPolicy = policy; break; }
    case 'STUDIO_SAVE': state.studio = { ...action.settings, perWeek: action.settings.days.length }; fillStudioQueue(state, t); break;
    case 'QA_SAVE': { const it = action.item; const onPage = it.onPage && !!it.answer.trim() && !!it.resourceId; const cur = it.id ? state.qa.find((x) => x.id === it.id) : undefined;
      if (cur) Object.assign(cur, { question: it.question.trim(), answer: it.answer.trim(), resourceType: it.resourceType, resourceId: it.resourceId, onPage, source: it.source ?? cur.source, updatedAt: t });
      else state.qa.unshift({ id: uid('qa'), question: it.question.trim(), answer: it.answer.trim(), resourceType: it.resourceType, resourceId: it.resourceId, onPage, source: it.source ?? 'you', updatedAt: t });
      reevaluate(state, 'questions-unanswered', t); break; }
    case 'QA_DELETE': state.qa = state.qa.filter((x) => !action.ids.includes(x.id)); reevaluate(state, 'questions-unanswered', t); break;
    case 'QA_SHOW': state.qa.forEach((x) => { if (action.ids.includes(x.id) && (!action.onPage || (x.answer && x.resourceId))) { x.onPage = action.onPage; x.updatedAt = t; } }); break;
    case 'QA_AI': state.qa.forEach((x) => { if (action.ids.includes(x.id) && !x.answer) { const text = aiAnswerFor(state, x.question, x.resourceType, x.resourceId); if (text) { x.answer = text; x.source = 'ai'; x.updatedAt = t; } } }); reevaluate(state, 'questions-unanswered', t); break;
    case 'RESOURCE_SAVE': {
      // Saved straight to the store from the editor. Changed fields are kept as a verified batch so the save can be undone.
      const { resourceType: type, id, patch } = action; const r = resourceOf(state, id); if (!r) break;
      const cur = type === 'product' ? state.products.find((x) => x.id === id) : type === 'collection' ? state.collections.find((x) => x.id === id) : type === 'article' ? state.articles.find((x) => x.id === id) : state.pages.find((x) => x.id === id); if (!cur) break;
      const textField = type === 'product' || type === 'collection' ? 'description' : 'body'; const before = cur as unknown as Record<string, string | undefined>;
      const lines: ChangeLine[] = [];
      const push = (field: string, label: string, value: string | undefined) => { if (value !== undefined && value !== (before[field] ?? '')) lines.push({ resourceType: type, resourceId: id, resourceTitle: r.title, field, fieldLabel: label, before: before[field] ?? '', after: value }); };
      push(textField, type === 'article' ? 'Article text' : 'Description', patch.text); push('seoTitle', 'Meta title', patch.seoTitle); push('seoDescription', 'Meta description', patch.seoDescription); push('imageAlt', 'Image alt text', patch.imageAlt);
      lines.forEach((l) => setField(state, l, l.after));
      if (patch.html !== undefined) state.html[id] = patch.html;
      if (action.focusKeyword !== undefined) state.focusKeywords[id] = action.focusKeyword;
      if (type === 'article') { const a = state.articles.find((x) => x.id === id)!; if (patch.title && patch.title.trim()) a.title = patch.title.trim(); if (patch.text !== undefined) a.wordCount = patch.text.trim() ? patch.text.trim().split(/\s+/).length : 0; if (a.status === 'planned' && a.body) a.status = 'draft'; a.updatedAt = t; }
      if (lines.length) {
        state.batches.unshift({ id: uid('cb'), kind: 'change', title: `Edit ${r.title}`, pillar: 'content', status: 'verified', actor: 'Merchant', policy: 'Saved by you in the editor', createdAt: t, updatedAt: t, changes: lines, evidence: [], undoEligible: true, draftIds: [], transitionAt: null, ref: action.ref, verificationNote: `Saved and checked on ${isoDate(t)}.`, timeline: [{ at: t, status: 'created', note: `${lines.length} field${lines.length === 1 ? '' : 's'} saved from the editor.`, actor: 'Merchant' }, { at: t, status: 'verified', note: 'Values re-read from Shopify: all present.', actor: 'Verifier' }] });
        state.issueTypes.forEach((i) => { const res = state.results.find((x) => x.issueId === i.id); if (res && res.status !== 'unknown' && ['open', 'resolved'].includes(res.findingStatus)) reevaluate(state, i.id, t); });
        pushSnapshot(state, `Edited: ${r.title}`);
      }
      break;
    }
    case 'PROMPT_ADD': { if (state.prompts.length >= 25) break; state.prompts.push({ id: uid('q'), question: action.question, brand: action.brand || state.store.name, intent: 'Shopper question', market: 'US', language: 'en', frequency: 'Weekly', observations: [], trend: [], lastRunAt: '', runs: 0 }); break; }
    case 'PROMPT_REMOVE': state.prompts = state.prompts.filter((p) => p.id !== action.id); state.subAreas = measuredAreas(state); break;
    case 'PROMPT_SET_FREQUENCY': { const p = state.prompts.find((x) => x.id === action.id); if (p) p.frequency = action.frequency; break; }
    case 'PROMPT_RUN': {
      const p = state.prompts.find((x) => x.id === action.id); if (!p) break;
      const template = buildPrompts()[0].observations.slice(0, 4);
      const fresh = (p.observations.length ? p.observations.slice(0, 4) : template.map((o) => ({ ...o, brandMentioned: Math.random() < 0.4, excerpt: `Answer sampled for “${p.question}”.`, productsRecommended: [], citedUrls: [], competitors: o.competitors }))).map((o) => ({ ...o, id: uid('o'), date: t }));
      p.observations = [...fresh, ...p.observations]; p.lastRunAt = t; p.runs += 1;
      const rate = Math.round((fresh.filter((o) => o.brandMentioned).length / fresh.length) * 100);
      p.trend.push({ date: isoDate(t), mentionRate: rate, citations: fresh.reduce((a, o) => a + o.citedUrls.filter((u) => u.includes('northline')).length, 0) });
      const allowance = state.billing.allowances.find((a) => a.key === 'prompts'); if (allowance) allowance.used += fresh.length;
      state.subAreas = measuredAreas(state);
      break;
    }
    case 'RUN_SPEED_TEST': { const latest = state.speedTests.filter((s) => s.templateId === action.templateId && s.device === 'mobile')[0]; if (!latest) break; state.speedTests.unshift({ ...latest, id: uid('st'), runAt: t, lab: { ...latest.lab, lcp: +(latest.lab.lcp - 0.1).toFixed(1), tbt: latest.lab.tbt - 15 } }); const allowance = state.billing.allowances.find((a) => a.key === 'speed'); if (allowance) allowance.used += 1; break; }
    case 'INSPECT_URLS': {
      const known = new Set(state.indexInspections.map((i) => i.url));
      const candidates = [...state.products.slice(0, 40).map((p) => `/products/${p.handle}`), ...state.collections.map((c) => `/collections/${c.handle}`)].filter((u) => !known.has(u)).slice(0, action.count);
      candidates.forEach((url, i) => state.indexInspections.unshift({ url, verdict: i % 7 === 3 ? 'Crawled, not indexed' : 'Indexed', lastCrawl: new Date(Date.now() - (i + 1) * 86400000 * 2).toISOString(), canonical: url }));
      const allowance = state.billing.allowances.find((a) => a.key === 'inspections'); if (allowance) allowance.used += candidates.length;
      break;
    }
    case 'BOT_TEST': { const off = blockedCrawlers(state.aiSettings.blockedCrawlers, state.onboarding.setup.crawlerPolicy).includes(action.crawler.split(' — ')[0]); const blocked = off || (state.results.find((r) => r.issueId === 'crawler-blocked')?.status === 'open' && action.path.startsWith('/products')); state.botTests.unshift({ crawler: action.crawler, path: action.path, status: blocked ? 403 : 200, allowed: !blocked, title: blocked ? '' : 'Northline Home', bytes: blocked ? 1_200 : 140_000 + Math.round(Math.random() * 20000), note: blocked ? 'robots.txt disallows this path for the crawler.' : 'Full page returned, including Product markup.', at: t }); break; }
    case 'CHECK_PRODUCT_READINESS': state.productReadiness.checkedAt = t; break;
    case 'AI_GENERATE_INDEXNOW_KEY': state.aiSettings.indexNowKey = Array.from({ length: 32 }, () => '0123456789abcdef'[Math.floor(Math.random() * 16)]).join(''); state.aiSettings.indexNowPublished = false; state.subAreas = measuredAreas(state); break;
    case 'AI_SET_INDEXNOW_PUBLISHED': state.aiSettings.indexNowPublished = action.published; state.subAreas = measuredAreas(state); break;
    case 'AI_GENERATE_LLMS': state.aiSettings.llmsGeneratedAt = t; break;
    case 'AREA_SAVE': { state.areaSettings[action.areaId] = { features: structuredClone(action.features) }; syncSettingChecks(state, action.areaId, t); if (action.apply) fixArea(state, action.areaId, t, action.ref); break; }
    case 'KEYWORDS_TRACK': action.keywords.forEach((k) => { if (!state.trackedKeywords.some((x) => x.keyword === k)) state.trackedKeywords.unshift({ keyword: k, addedAt: t }); }); break;
    case 'KEYWORDS_UNTRACK': state.trackedKeywords = state.trackedKeywords.filter((x) => !action.keywords.includes(x.keyword)); break;
    case 'TRUTH_RESOLVE': state.truthResolutions[action.key] = action.source; break;
    case 'TICKET_CREATE': state.tickets.unshift({ id: `RV-${1043 + state.tickets.length}`, subject: action.subject, topic: action.topic, status: 'open', createdAt: t, updatedAt: t, messages: [{ from: 'you', text: action.message, at: t }] }); break;
    case 'PLAN_CREATE': state.plans.unshift({ id: uid('plan'), keyword: action.keyword, createdAt: t, topics: clusterFor(action.keyword) }); break;
    case 'PLAN_REMOVE': state.plans = state.plans.filter((p) => p.id !== action.id); break;
    case 'PLAN_LINK': { const pl = state.plans.find((p) => p.id === action.planId); const tp = pl?.topics.find((x) => x.title === action.title); if (tp) tp.articleId = action.articleId; break; }
    case 'AI_SET_LLMS_PUBLISHED': { state.aiSettings.llmsPublished = action.published; state.aiSettings.agentsPublished = action.published; const idx = state.results.findIndex((r) => r.issueId === 'llms-missing'); if (idx >= 0) { if (action.published) { state.resolvedIssueIds.push('llms-missing'); state.results[idx] = { ...state.results[idx], status: 'passed', affectedIds: [], affectedCount: 0, findingStatus: 'resolved', fixAvailable: false, observed: 'llms.txt and agents.md returned 200 from the storefront root.', verifiedAt: t, lastAssessedAt: t }; } else { state.resolvedIssueIds = state.resolvedIssueIds.filter((x) => x !== 'llms-missing'); state.results[idx] = { ...state.results[idx], status: 'open', affectedIds: ['llms.txt', 'agents.md'], affectedCount: 2, findingStatus: 'open', observed: 'GET /llms.txt and GET /agents.md both returned 404 from the storefront root.' }; } } break; }
  }
  return state;
}

type SyncStatus = 'idle' | 'loading' | 'ready' | 'error';
/** `silent` keeps the store from announcing the outcome, for an action the merchant did not ask for by name. */
export interface DispatchOptions { silent?: boolean }
interface Ctx {
  state: DemoState;
  dispatch: (a: Action, opts?: DispatchOptions) => void;
  isLive: boolean;
  syncStatus: SyncStatus;
  /** Why what is on screen may not be the whole store, or null. Only set for a connected store. */
  loadProblem: string | null;
  refreshLive: () => void;
}
const StoreContext = createContext<Ctx | null>(null);
function load(): DemoState | null { try { const raw = localStorage.getItem(STORAGE_KEY); if (!raw) return null; const parsed = JSON.parse(raw) as DemoState; return parsed.version === STATE_VERSION ? parsed : null; } catch { return null; } }

export function StoreProvider({ children }: { children: ReactNode }) {
  const auth = useOptionalAuth();
  const toast = useOptionalToast();
  const isLive = auth?.status === 'authenticated' && !!auth.user;
  const [syncStatus, setSyncStatus] = useState<SyncStatus>(isLive ? 'loading' : 'idle');
  const [loadProblem, setLoadProblem] = useState<string | null>(null);
  const [refreshTick, setRefreshTick] = useState(0);
  const [state, rawDispatch] = useReducer(reducer, null, () => (isLive ? createEmptyLiveState(auth?.user) : (load() ?? buildInitialState('returning'))));
  const stateRef = useRef(state);
  stateRef.current = state;
  const toastRef = useRef(toast);
  toastRef.current = toast;
  /** Whose data is on screen. A refresh for the same merchant keeps it there while the new data loads. */
  const loadedFor = useRef<number | null>(null);
  const userId = auth?.user?.id ?? null;

  const refreshLive = useCallback(() => {
    setRefreshTick((n) => n + 1);
  }, []);

  useEffect(() => {
    if (!isLive || !auth?.user) return;
    let active = true;
    const first = loadedFor.current !== auth.user.id;
    if (first) {
      setSyncStatus('loading');
      rawDispatch({ type: 'HYDRATE_LIVE', state: createEmptyLiveState(auth.user) });
    }
    hydrateLiveStateDetailed(auth.user)
      .then(({ state: live, problem }) => {
        if (!active) return;
        // A refresh that could not read the store must not replace what is already shown with an empty store.
        if (problem && !first) { setLoadProblem(problem); return; }
        // Only a successful first load counts as having the merchant's data on screen; a failed one is retried from scratch.
        if (!problem) loadedFor.current = auth.user!.id;
        rawDispatch({ type: 'HYDRATE_LIVE', state: live });
        setLoadProblem(problem);
        setSyncStatus(problem ? 'error' : 'ready');
      })
      .catch((error) => {
        if (!active) return;
        setLoadProblem(`Rankvora could not load your store: ${describeFailure(error)}`);
        if (first) setSyncStatus('error');
      });
    return () => { active = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isLive, userId, refreshTick]);

  useEffect(() => {
    if (isLive) return;
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch { /* storage unavailable */ }
  }, [state, isLive]);

  const dispatch = useCallback((action: Action, opts?: DispatchOptions) => {
    // The demo (no connected store) is a self-contained simulation: the reducer is the whole truth.
    if (!isLive) { rawDispatch(action); return; }
    if (isLocalFormAction(action)) { rawDispatch(action); return; }
    if (action.type === 'TICK') return;

    // A connected store: the server decides. Anything the page says about the outcome in the same event handler is
    // dropped, and the outcome is reported here once it is known.
    suppressSuccessToastsThisTick();
    const say = (text: string, error = false) => { if (!opts?.silent || error) toastRef.current?.(text, { error, force: true }); };
    const op = backendActionFor(action, () => reducer(stateRef.current, action));
    if (!op) {
      if (!unsupportedReportedThisTick) {
        unsupportedReportedThisTick = true;
        window.setTimeout(() => { unsupportedReportedThisTick = false; }, 0);
        say(NOT_CONNECTED_MESSAGE, true);
      }
      return;
    }
    if (op.optimistic) rawDispatch(action);
    if (op.pending) say(op.pending);
    op.run()
      .then((message) => { if (message) say(message); })
      .catch((error) => { say(describeFailure(error), true); })
      .finally(() => { refreshLive(); });
  }, [isLive, refreshLive]);

  const active = !isLive && (state.batches.some((b) => b.transitionAt) || state.scans.some((s) => s.status === 'running'));
  useEffect(() => { if (!active) return; const id = window.setInterval(() => rawDispatch({ type: 'TICK', now: new Date().toISOString() }), 450); return () => window.clearInterval(id); }, [active]);
  const value = useMemo(() => ({ state, dispatch, isLive, syncStatus, loadProblem, refreshLive }), [state, dispatch, isLive, syncStatus, loadProblem, refreshLive]);
  return <StoreContext.Provider value={value}>{children}</StoreContext.Provider>;
}
/** One "not connected yet" notice per event handler, however many actions it dispatches. */
let unsupportedReportedThisTick = false;
export function useStore(): Ctx { const ctx = useContext(StoreContext); if (!ctx) throw new Error('useStore outside StoreProvider'); return ctx; }
export type { IssueResult };
