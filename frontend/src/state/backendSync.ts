import { api, ApiError } from '../lib/api';
import { isoDate } from '../lib/format';
import { issueTypeCatalog, subAreaCatalog } from './catalog';
import { integrationCatalog } from '../data/integrationCatalog';
import { fetchDashboardData } from '../data/dashboard/dashboard.repository';
import { fetchAnalyses, type AnalysisList } from '../data/reports.repository';
import { fetchFindingRows, fetchFixVerdicts, type FixVerdicts } from '../data/findings.repository';
import { addVerdict, withLiveFix } from './liveFix';
import { fetchFixHistory, revertFix, type FixHistoryPage } from '../data/fixCenter.repository';
import { fetchOnboarding, fetchOnboardingSuggestions, saveOnboardingStep, completeOnboarding, firstAuditStatusOf, type OnboardingSnapshot, type OnboardingSuggestions } from '../data/onboarding.repository';
import { buildStepPayloads, countryNameFor, pillarFor } from './onboardingMapping';
import { fetchIntegrations, type IntegrationRecord } from '../data/integrations.repository';
import { fetchGoogleStatus, disconnectGoogle, startGoogleConnect, selectGoogleSite, type SearchConsoleStatus } from '../data/google.repository';
import { fetchMerchantStatus, selectMerchantAccount, type MerchantStatus } from '../data/merchant.repository';
import { fetchBusinessStatus, selectBusinessLocation, type BusinessStatus } from '../data/businessProfile.repository';
import { fetchAnalyticsStatus, fetchAnalyticsPerformance, selectAnalyticsProperty, type AnalyticsStatus } from '../data/analytics.repository';
import { fetchDashboardSignals } from '../data/dashboard/signals.repository';
import { fetchPageSpeedStatus, runPageSpeedMeasurement, type PageSpeedStatus } from '../data/pagespeed.repository';
import { fetchShopifyStatus, syncShopifyStore, disconnectShopify, type ShopifyStatus } from '../data/shopify.repository';
import {
  fetchAiDiscoverySettings,
  saveIndexNowKey,
  addPromptQuery,
  deletePromptQuery,
  runBotTest,
  fetchProductReadiness,
  fetchAiReferrals,
  type AiDiscoverySettings,
} from '../data/aiDiscovery.repository';
import { fetchVisibility, runPairs, type Visibility, type EngineId } from '../data/aiVisibility.repository';
import { fetchIndexNow, fetchAgentFileStatus, fetchAgentTemplates, verifyIndexNowKeyFile, type IndexNowOverview, type AgentFileStatus } from '../data/publishing.repository';
import { fetchIndexCoverage, startIndexCheck, runIndexBatch, type CoverageView } from '../data/indexCoverage.repository';
import { fetchTracked, fetchQueries, trackKeywords, untrackKeyword, type TrackedReport, type QueryReport } from '../data/keywords.repository';
import { fetchDrafts, type DraftSummary } from '../data/contentStudio.repository';
import { fetchProductFields, type ProductFieldsPage } from '../data/productFields.repository';
import { fetchNotifications } from '../data/notifications.repository';
import { startAuditRun, waitForAuditRun } from '../data/audits.repository';
import type { DashboardData, PriorityIssue } from '../data/dashboard/dashboard.types';
import type { FindingRow, StoreRow, UserRow } from '../data/api.types';
import type {
  AgentTemplateView,
  AiPrompt,
  BotTest,
  ChangeBatch,
  Connection,
  ConnectionProvider,
  StoreState,
  IssueResult,
  LiveFix,
  IssueType,
  LiveReadinessView,
  LiveScores,
  PillarId,
  Product,
  ScanRun,
  ScoreSnapshot,
  Severity,
  SpeedTest,
  SubArea,
} from './types';
import type { Action } from './store';

// ─── Helpers ──────────────────────────────────────────────────────────

function settled<T>(res: PromiseSettledResult<T> | undefined): T | null {
  return res && res.status === 'fulfilled' ? res.value : null;
}

/**
 * The audit engine's sub-pillar slug (audit_scores.sub_pillar, findings.sub_pillar) → the id of the
 * area the app's pages show it under. It lists EVERY check the engine registers
 * (backend/src/audit-engine/index.ts), keyed by the slug the check writes. The keys used to be the
 * app's own ids for six renamed areas (image-optimization, app-script-bloat, agents-llms,
 * agentic-attributes, realtime-indexing, copy-uniqueness), which no audit ever contains, so six
 * measured areas never reached the page. Areas with no key here have no check yet.
 */
export const BACKEND_SUBPILLAR_TO_UI: Record<string, string> = {
  // SEO
  'title-tags': 'title-tags',
  'meta-descriptions': 'meta-descriptions',
  'image-alt-text': 'image-alt',
  canonicals: 'canonicals',
  'handles-redirects': 'handles-redirects',
  sitemap: 'sitemap-indexability',
  'internal-links': 'internal-links',
  schema: 'schema',
  // Content
  'product-descriptions': 'product-descriptions',
  'collection-descriptions': 'collection-descriptions',
  'dup-templated': 'copy-uniqueness',
  'media-richness': 'media-richness',
  'blog-freshness': 'blog-freshness',
  metafields: 'metafields',
  // Speed
  cwv: 'core-web-vitals',
  'image-weight': 'image-optimization',
  'app-bloat': 'app-script-bloat',
  'theme-weight': 'theme-weight',
  // AI Discovery
  'agents-md': 'agents-llms',
  'agentic-attrs': 'agentic-attributes',
  'answerable-qa': 'answerable-qa',
  feed: 'catalog-feed',
  'indexing-freshness': 'realtime-indexing',
  indexnow: 'indexnow',
  'prompt-tracking': 'prompt-tracking',
};

/**
 * The areas the audit engine has a check for. A connected store has no other area: one without a check, and its
 * issue types, stay out of every page until it is added to the map above.
 */
const SUPPORTED_UI_AREAS: ReadonlySet<string> = new Set(Object.values(BACKEND_SUBPILLAR_TO_UI));

const PROVIDER_MAP: Record<string, ConnectionProvider> = {
  shopify: 'Shopify',
  clarity: 'Microsoft Clarity',
  microsoft_clarity: 'Microsoft Clarity',
  gsc: 'Google Search Console',
  google_search_console: 'Google Search Console',
  ga4: 'Google Analytics 4',
  google_analytics: 'Google Analytics 4',
  psi: 'PageSpeed Insights',
  pagespeed: 'PageSpeed Insights',
  bing: 'Bing Webmaster Tools',
  bing_webmaster: 'Bing Webmaster Tools',
  gmc: 'Google Merchant Center',
  google_merchant_center: 'Google Merchant Center',
  gbp: 'Google Business Profile',
  google_business_profile: 'Google Business Profile',
  ai: 'AI assistants',
  kw: 'Keyword and backlink data',
  // The ids the server and the integration catalog use.
  'search-console': 'Google Search Console',
  analytics: 'Google Analytics 4',
  'merchant-center': 'Google Merchant Center',
  'business-profile': 'Google Business Profile',
  'keyword-data': 'Keyword and backlink data',
};

/** The id the app's pages use for each connection, keyed by the id the server and the catalog use. */
const CONNECTION_ID_MAP: Record<string, string> = {
  'search-console': 'gsc',
  google_search_console: 'gsc',
  analytics: 'ga4',
  google_analytics: 'ga4',
  pagespeed: 'psi',
  'merchant-center': 'gmc',
  'business-profile': 'gbp',
  'keyword-data': 'kw',
};

export const connectionIdFor = (serverId: string): string => CONNECTION_ID_MAP[serverId] ?? serverId;

/**
 * The provider's own name, or null when it is not one the app knows. Never another provider's name:
 * a card that cannot be named is left out, not labelled "Shopify".
 */
export function mapConnectionProvider(key: string, fallbackName: string): ConnectionProvider | null {
  return PROVIDER_MAP[key] ?? PROVIDER_MAP[fallbackName.toLowerCase()] ?? null;
}

/** Why the storefront crawl read no page, as a sentence for the merchant. */
export function crawlReasonText(reason: string | null, refusedStatus: number | null = null): string {
  switch (reason) {
    case 'password_gated': return 'The storefront is password-protected, so no page could be read.';
    case 'unreachable': return 'The storefront could not be reached.';
    case 'disabled': return 'Reading the storefront is switched off.';
    case 'no_targets': return 'There were no published pages to read.';
    case 'temporarily_refused': return `The storefront answered “try again later”${refusedStatus ? ` (HTTP ${refusedStatus})` : ''}, so no page could be read.`;
    default: return 'No storefront page could be read.';
  }
}

function mapPillar(pillar: string): PillarId {
  if (pillar === 'seo' || pillar === 'content' || pillar === 'speed') return pillar;
  return 'ai';
}

function mapSeverity(sev: string): Severity {
  if (sev === 'critical' || sev === 'high' || sev === 'medium' || sev === 'low') return sev;
  return 'medium';
}

function mapAuditInterval(freq: string | null | undefined): StoreState['schedule']['auditInterval'] {
  if (freq === 'daily' || freq === 'weekly' || freq === 'monthly') return freq;
  if (freq === 'every_3_days' || freq === 'every-3-days') return 'every-3-days';
  return 'on-demand';
}

/** The markets the merchant saved, as country names. None saved is none: no market is assumed for them. */
function mapMarketList(countries: string[] | undefined): string[] {
  return [...new Set((countries ?? []).map(countryNameFor))];
}

// ─── Empty baseline: the store before the server has answered ─────────────

export function createEmptyLiveState(user?: UserRow | null): StoreState {
  const subAreas: SubArea[] = subAreaCatalog.filter((a) => SUPPORTED_UI_AREAS.has(a.id)).map((a) => ({
    ...a,
    related: a.related.filter((id) => SUPPORTED_UI_AREAS.has(id)),
    analyzed: 0,
    status: 'not-measured',
    statusNote: 'Not analyzed yet.',
  }));
  const issueTypes: IssueType[] = structuredClone(issueTypeCatalog.filter((t) => SUPPORTED_UI_AREAS.has(t.subArea)));
  const results: IssueResult[] = issueTypes.map((t) => ({
    issueId: t.id,
    status: 'unknown',
    affectedIds: [],
    affectedCount: 0,
    observed: 'Not assessed yet. Run an audit to measure this area.',
    expected: t.why,
    evidence: [],
    findingStatus: 'resolved',
    fixAvailable: false,
    lastAssessedAt: null,
  }));

  const connections: Connection[] = [];
  for (const cat of Object.values(integrationCatalog)) {
    const provider = mapConnectionProvider(cat.provider, cat.name);
    if (!provider) continue;
    const id = connectionIdFor(cat.provider);
    connections.push({
      id,
      provider,
      status: cat.available ? 'skipped' : 'disconnected',
      builtIn: id === 'shopify' || id === 'psi',
      unavailable: !cat.available || undefined,
      description: cat.data.join(', '),
      dependentFeatures: cat.data,
      availableProperties: [],
    });
  }

  return {
    store: {
      name: '',
      domain: '',
      myshopifyDomain: '',
      category: '',
      country: '',
      currency: 'USD',
      timezone: 'UTC',
      counts: { products: 0, collections: 0, pages: 0, articles: 0, publicUrls: 0 },
      theme: { name: '', version: '', appEmbeds: [] },
    },
    onboarding: {
      completed: false,
      step: 1,
      setup: {
        storeName: '',
        brandName: '',
        industries: [],
        // Nothing is pre-answered: these stay empty until the merchant's own answers arrive from the server.
        markets: [],
        language: '',
        improveFirst: [],
        targetKeywords: [],
        priorityPageIds: [],
        leaveAloneIds: [],
        audience: '',
        tone: '',
        shippingSource: '',
        returnsSource: '',
        articleTopics: [],
        brandDescription: '',
        brandVariants: [],
        socialProfiles: [],
        sellsFrom: '',
        locations: [],
        competitors: [],
        customerQuestions: [],
        assistants: [],
        crawlerPolicy: '',
        publishAiFiles: false,
        factSource: '',
        warrantySource: '',
        claims: [],
      },
    },
    permissions: {
      mode: 'analysis',
      scope: 'entire-store',
      selectedCollectionIds: [],
      excludedResourceIds: [],
      contentPolicy: 'propose-improvements',
      dailyLimit: 10,
      categories: {
        metadata: 'review',
        'approved-content': 'review',
        'image-descriptions': 'review',
        'factual-fields': 'review',
        'structured-data': 'review',
        redirects: 'review',
      },
    },
    schedule: {
      auditInterval: 'weekly',
      time: '03:00',
      timezone: 'UTC',
      weekday: 'Monday',
      monthDay: 1,
      aiPromptChecks: 'weekly',
      contentPreparation: 'weekly',
      articlePublication: 'after-approval',
      notifications: user?.notifyCriticalIssues ? 'both' : 'weekly-digest',
    },
    subAreas,
    issueTypes,
    results,
    products: [],
    collections: [],
    pages: [],
    articles: [],
    drafts: [],
    batches: [],
    scans: [],
    prompts: [],
    speedTemplates: [
      { id: 'tpl-home', name: 'Home page' },
      { id: 'tpl-product', name: 'Product page' },
      { id: 'tpl-collection', name: 'Collection page' },
    ],
    speedTests: [],
    analytics: null,
    indexInspections: [],
    botTests: [],
    productReadiness: { checkedAt: null },
    queries: [],
    html: {},
    trackedKeywords: [],
    connections,
    notifications: {
      events: {
        'critical-finding': user?.notifyCriticalIssues ?? true,
        'approval-waiting': true,
        'batch-verified': false,
        'batch-failed': true,
        'connection-expired': user?.notifyIntegrationAlerts ?? true,
        'scan-complete': user?.notifyAnalysisComplete ?? false,
        'ai-mention-change': false,
        'allowance-80': false,
      },
      digest: user?.notifyWeeklySummary ? 'weekly' : 'off',
      digestDay: 'Monday',
      recipients: user?.email ? [user.email] : [],
    },
    aiSettings: {
      indexNowKey: null,
      indexNowPublished: false,
      llmsGeneratedAt: null,
      llmsPublished: false,
      agentsPublished: false,
    },
    scoreHistory: [],
  };
}

// ─── Domain Mappers ───────────────────────────────────────────────────

function applyStoreAndShopify(state: StoreState, store: StoreRow | null, shopify: ShopifyStatus | null): void {
  const counts = shopify?.lastSyncSummary;
  const products = counts?.products ?? 0;
  const collections = counts?.collections ?? 0;
  const pages = counts?.pages ?? 0;
  const articles = counts?.articles ?? 0;

  const domain = (store?.url || shopify?.storeUrl || shopify?.shopDomain || '')
    .replace(/^https?:\/\//, '')
    .replace(/\/.*$/, '');

  state.store = {
    name: store?.name || shopify?.storeName || store?.workspaceName || '',
    domain,
    myshopifyDomain: store?.shopifyProfile?.shopDomain || shopify?.shopDomain || '',
    category: store?.industry || '',
    country: store?.country || store?.shopifyProfile?.country || '',
    currency: store?.currency || store?.shopifyProfile?.currency || 'USD',
    timezone: store?.timezone || store?.shopifyProfile?.timezone || 'UTC',
    counts: {
      products,
      collections,
      pages,
      articles,
      publicUrls: products + collections + pages + articles + 1,
    },
    theme: state.store.theme,
  };

  if (shopify) {
    const idx = state.connections.findIndex((c) => c.id === 'shopify');
    const conn: Connection = {
      id: 'shopify',
      provider: 'Shopify',
      builtIn: true,
      status:
        shopify.status === 'connected'
          ? 'connected'
          : shopify.status === 'reauthorization_required'
            ? 'expired'
            : shopify.status === 'error'
              ? 'failed'
              : 'skipped',
      account: shopify.shopDomain ?? undefined,
      property: shopify.storeName ?? shopify.shopDomain ?? undefined,
      lastSync: shopify.lastSyncedAt ?? undefined,
      error: shopify.lastSyncError ?? undefined,
      description: 'Reads products, collections, pages, blog posts, and storefront details.',
      dependentFeatures: ['SEO audit', 'Content Optimization', 'Fixes and edits'],
      availableProperties: shopify.shopDomain
        ? [{ id: shopify.shopDomain, label: `${shopify.storeName ?? shopify.shopDomain} (${shopify.shopDomain})` }]
        : [],
    };
    if (idx >= 0) state.connections[idx] = conn;
    else state.connections.unshift(conn);
  }
}

function applyOnboarding(state: StoreState, snap: OnboardingSnapshot | null): void {
  if (!snap) return;
  const a = snap.answers;
  const p = snap.preferences;

  state.onboarding = {
    completed: Boolean(snap.completedAt),
    step: snap.currentStep || (snap.completedAt ? 5 : 1),
    completedAt: snap.completedAt ?? undefined,
    audit: firstAuditStatusOf(snap),
    setup: {
      ...state.onboarding.setup,
      storeName: a.organizationName || a.brandName || state.store.name,
      brandName: a.brandName || a.organizationName || state.store.name,
      industries: a.industries ?? [],
      markets: mapMarketList(a.targetCountries),
      // What the merchant answered, and nothing else: an unanswered question stays empty instead of showing a guess.
      language: p.contentLanguage ?? '',
      improveFirst: (a.priorityPillars ?? []).filter((pillar) => pillarFor(pillar) !== null),
      targetKeywords: a.targetKeywords ?? [],
      competitors: a.competitorDomains ?? [],
      customerQuestions: snap.trackedQuestions.map((q) => q.query),
      crawlerPolicy: state.onboarding.setup.crawlerPolicy,
      automationConsent: a.automationConsent ?? '',
    },
    live: {
      industryOptions: snap.options?.industries ?? [],
      detection: { available: snap.detection?.available !== false, reason: snap.detection?.unavailableReason ?? null },
      suggestions: null,
    },
  };

  if (a.automationConsent) {
    state.permissions.mode = a.automationConsent === 'low_risk' ? 'autopilot' : 'analysis';
  }
  state.schedule.auditInterval = mapAuditInterval(snap.schedule.frequency);
  // Whether scheduled audits run, and when the next one starts, are the server's answer: it knows the store's timezone, preferred hour and last run. The page does not work them out.
  state.schedule.enabled = snap.schedule.enabled;
  state.schedule.nextScanAt = snap.schedule.nextScanAt;
  state.schedule.timezone = snap.schedule.timeZone || state.store.timezone || 'UTC';
}

type LiveSuggestions = NonNullable<NonNullable<StoreState['onboarding']['live']>['suggestions']>;

/** What the server derived from the merchant's own catalogue. Anything it did not return is left out, never filled in. */
function toLiveSuggestions(raw: Partial<OnboardingSuggestions> | null): LiveSuggestions {
  const available = raw?.available === true;
  return {
    available,
    reason: available ? null : raw?.unavailableReason ?? 'The server could not read your catalogue.',
    industry: raw?.industry?.value ? { value: raw.industry.value, basis: raw.industry.basis ?? '' } : null,
    keywords: (Array.isArray(raw?.keywords) ? raw.keywords : []).filter((k) => k && typeof k.value === 'string').map((k) => ({ value: k.value, source: k.source ?? '' })),
    languages: Array.isArray(raw?.languages) ? raw.languages.map((l) => ({ locale: l.locale, primary: Boolean(l.primary) })) : null,
    detectedCountry: raw?.detectedCountry ?? null,
  };
}

const SUGGESTIONS_TTL_MS = 5 * 60 * 1000;
let suggestionsCache: { userId: number; at: number; value: LiveSuggestions } | null = null;
export const clearOnboardingSuggestionsCache = (): void => { suggestionsCache = null; };

/**
 * Setup suggestions are read from Shopify on the server, so they are only asked for while setup is unfinished, and
 * kept for a few minutes so the refresh that follows every action does not ask again. A failed read is shown as
 * "unavailable" with the server's reason and is not kept.
 */
async function applyOnboardingSuggestions(state: StoreState, user: UserRow): Promise<void> {
  const live = state.onboarding.live;
  if (!live || state.onboarding.completed) return;
  if (suggestionsCache && suggestionsCache.userId === user.id && Date.now() - suggestionsCache.at < SUGGESTIONS_TTL_MS) {
    live.suggestions = suggestionsCache.value;
    return;
  }
  try {
    const value = toLiveSuggestions(await fetchOnboardingSuggestions());
    suggestionsCache = { userId: user.id, at: Date.now(), value };
    live.suggestions = value;
  } catch (error) {
    live.suggestions = { ...toLiveSuggestions(null), reason: describeFailure(error) };
  }
}

const GOOGLE_NOT_CONFIGURED_NOTE = 'Google sign-in is not set up on this Rankvora server yet, so it cannot be connected here.';

export function applyConnections(
  state: StoreState,
  integrations: IntegrationRecord[] | null,
  google: SearchConsoleStatus | null,
  ga4: AnalyticsStatus | null,
  psi: PageSpeedStatus | null,
  merchant: MerchantStatus | null = null,
  business: BusinessStatus | null = null,
): void {
  const byId = new Map(state.connections.map((c) => [c.id, { ...c }]));

  const mapIntStatus = (s: IntegrationRecord['status']): Connection['status'] => {
    if (s === 'Connected') return 'connected';
    if (s === 'Needs Attention') return 'failed';
    return 'skipped';
  };

  integrations?.forEach((rec) => {
    const id = connectionIdFor(rec.id);
    const provider = mapConnectionProvider(rec.id, rec.name);
    if (!provider) return; // a provider the app has no name for is left out, never shown as another one
    const prev = byId.get(id);
    // Shopify's own status (applyStoreAndShopify) is the authority on the store connection; its catalogue row is not.
    if (id === 'shopify' && prev?.account) return;
    byId.set(id, {
      id,
      provider,
      status: rec.available ? mapIntStatus(rec.status) : 'disconnected',
      account: rec.available && rec.detail !== 'No account connected' ? rec.detail : undefined,
      lastSync: rec.lastSynced !== 'Never synced' ? rec.lastSynced : undefined,
      error: rec.notice,
      builtIn: id === 'shopify' || id === 'psi',
      unavailable: !rec.available || undefined,
      description: prev?.description ?? rec.data.join(', '),
      dependentFeatures: rec.data,
      availableProperties: prev?.availableProperties ?? [],
    });
  });

  if (google) {
    const existing = byId.get('gsc');
    byId.set('gsc', {
      id: 'gsc',
      provider: 'Google Search Console',
      // Connected means Google answers for a property the merchant chose. A signed-in account with no property yet is not.
      status: google.lastError ? 'failed' : google.connected && google.siteUrl ? 'connected' : 'skipped',
      account: google.googleEmail ?? undefined,
      property: google.siteUrl ?? undefined,
      lastSync: google.lastSyncedAt ?? undefined,
      error: google.lastError ?? undefined,
      connectBlockedReason: google.configured ? undefined : GOOGLE_NOT_CONFIGURED_NOTE,
      description: existing?.description ?? 'Organic search clicks, queries, and index coverage.',
      dependentFeatures: ['Organic search clicks', 'Index coverage', 'Keyword queries'],
      availableProperties: google.siteUrl ? [{ id: google.siteUrl, label: google.siteUrl }] : [],
    });
  }

  if (ga4) {
    const existing = byId.get('ga4');
    byId.set('ga4', {
      id: 'ga4',
      provider: 'Google Analytics 4',
      status: ga4.lastError ? 'failed' : ga4.connected && ga4.scopeGranted && ga4.propertyId ? 'connected' : ga4.connected && !ga4.scopeGranted ? 'expired' : 'skipped',
      account: ga4.googleEmail ?? undefined,
      connectBlockedReason: ga4.configured ? undefined : GOOGLE_NOT_CONFIGURED_NOTE,
      property: ga4.propertyId ?? undefined,
      lastSync: ga4.lastSyncedAt ?? undefined,
      error: ga4.lastError ?? (!ga4.scopeGranted && ga4.connected ? 'Reconnect Google to grant Analytics scope.' : undefined),
      description: existing?.description ?? 'Traffic after the click, landing pages, and AI referral sessions.',
      dependentFeatures: ['AI referral traffic', 'Engagement and conversions'],
      availableProperties: ga4.propertyId ? [{ id: ga4.propertyId, label: ga4.propertyId }] : [],
    });
  }

  // Merchant Center and Business Profile share the Google sign-in but each needs its own permission. A sign-in without
  // it is NOT this connector's account: it has to go through Connect, so the signed-in address is shown only once
  // the permission is held, and "choose an account" is offered only then.
  if (merchant) {
    const existing = byId.get('gmc');
    const held = merchant.connected && merchant.scopeGranted;
    byId.set('gmc', {
      id: 'gmc',
      provider: 'Google Merchant Center',
      status: merchant.lastError ? 'failed' : held && merchant.accountId ? 'connected' : 'skipped',
      account: held ? merchant.googleEmail ?? undefined : undefined,
      property: held ? merchant.accountName ?? merchant.accountId ?? undefined : undefined,
      lastSync: merchant.lastSyncedAt ?? undefined,
      error: merchant.lastError ?? undefined,
      connectBlockedReason: merchant.configured ? undefined : GOOGLE_NOT_CONFIGURED_NOTE,
      description: existing?.description ?? 'Product feed status, availability and price, identifier coverage.',
      dependentFeatures: existing?.dependentFeatures ?? ['Product feed status', 'Availability and price', 'Identifier coverage'],
      availableProperties: held && merchant.accountId ? [{ id: merchant.accountId, label: merchant.accountName ?? merchant.accountId }] : [],
    });
  }

  if (business) {
    const existing = byId.get('gbp');
    const held = business.connected && business.scopeGranted;
    byId.set('gbp', {
      id: 'gbp',
      provider: 'Google Business Profile',
      status: business.lastError ? 'failed' : held && business.locationId ? 'connected' : 'skipped',
      account: held ? business.googleEmail ?? undefined : undefined,
      property: held ? business.locationName ?? business.locationId ?? undefined : undefined,
      lastSync: business.lastSyncedAt ?? undefined,
      error: business.lastError ?? undefined,
      connectBlockedReason: business.configured ? undefined : GOOGLE_NOT_CONFIGURED_NOTE,
      description: existing?.description ?? 'Ratings and reviews, profile views, listing details.',
      dependentFeatures: existing?.dependentFeatures ?? ['Ratings and reviews', 'Profile views', 'Listing details'],
      availableProperties: held && business.locationId ? [{ id: business.locationId, label: business.locationName ?? business.locationId }] : [],
    });
  }

  if (psi) {
    byId.set('psi', {
      id: 'psi',
      provider: 'PageSpeed Insights',
      builtIn: true,
      status: psi.lastError ? 'failed' : psi.reports.length > 0 ? 'connected' : 'skipped',
      account: psi.keyed ? 'Keyed quota' : 'Public quota',
      property: psi.storefrontUrl ?? undefined,
      lastSync: psi.lastMeasuredAt ?? undefined,
      error: psi.lastError ?? undefined,
      description: 'Core Web Vitals from real visitors and Lighthouse lab tests.',
      dependentFeatures: ['Core Web Vitals sub-area', 'Speed test reports'],
      availableProperties: psi.storefrontUrl ? [{ id: psi.storefrontUrl, label: psi.storefrontUrl }] : [],
    });

    const tests: SpeedTest[] = [];
    for (const rep of [...psi.reports, ...(psi.pageReports ?? [])]) {
      const tplId = rep.page === 'product' ? 'tpl-product' : rep.page === 'collection' ? 'tpl-collection' : 'tpl-home';
      tests.push({
        id: `${tplId}-${rep.strategy}`,
        templateId: tplId,
        url: rep.finalUrl || rep.requestedUrl,
        device: rep.strategy,
        runAt: rep.analyzedAt ?? rep.fetchedAt,
        field: rep.field
          ? {
              lcp: rep.field.lcp ? +(rep.field.lcp.p75 / 1000).toFixed(2) : null,
              inp: rep.field.inp ? Math.round(rep.field.inp.p75) : null,
              cls: rep.field.cls ? +rep.field.cls.p75.toFixed(3) : null,
            }
          : null,
        lab: {
          lcp: rep.lab.lcpMs !== null ? +(rep.lab.lcpMs / 1000).toFixed(2) : null,
          tbt: rep.lab.tbtMs !== null ? Math.round(rep.lab.tbtMs) : null,
          cls: rep.lab.cls !== null ? +rep.lab.cls.toFixed(3) : null,
          fcp: rep.lab.fcpMs !== null ? +(rep.lab.fcpMs / 1000).toFixed(2) : null,
          speedIndex: rep.lab.speedIndexMs !== null ? +(rep.lab.speedIndexMs / 1000).toFixed(2) : null,
          ttfb: rep.lab.serverResponseMs !== null ? Math.round(rep.lab.serverResponseMs) : null,
        },
        opportunities: rep.opportunities.map((o) => ({
          id: o.id,
          title: o.title,
          savingsMs: o.savingsMs,
          detail: o.displayValue ?? '',
          resource: rep.finalUrl || rep.requestedUrl,
        })),
        diagnostics: [],
        elementLcp: '',
        longTasks: [],
      });
    }
    if (tests.length > 0) state.speedTests = tests;
  }

  state.connections = [...byId.values()];
}

const ISSUE_KEYWORDS: Array<[string, RegExp, string]> = [
  ['title-tags', /\b(long|over 60|exceed|truncat)/i, 'title-long'],
  ['title-tags', /\b(short|under 30)/i, 'title-short'],
  ['title-tags', /\b(duplicate|same title)/i, 'title-duplicate'],
  ['meta-descriptions', /\b(missing|no meta)/i, 'meta-missing'],
  ['image-alt', /\b(product|alt)/i, 'alt-missing'],
  ['handles-redirects', /\bduplicate|handle/i, 'dup-handles'],
  ['handles-redirects', /\bchain/i, 'redirect-chains'],
  ['canonicals', /\b404|broken/i, 'canonical-404'],
  ['canonicals', /\bnoindex/i, 'noindex'],
  ['sitemap-indexability', /\bsitemap|stale/i, 'sitemap-stale'],
  ['internal-links', /\b404|broken/i, 'internal-404'],
  ['schema', /\boffer|price/i, 'offer-conflict'],
  ['product-descriptions', /\bno description|empty/i, 'no-description'],
  ['product-descriptions', /\bthin|short|word/i, 'thin-description'],
  ['copy-uniqueness', /\bnear|identical|boilerplate|duplicate/i, 'near-identical'],
  ['collection-descriptions', /\bno description|missing/i, 'collection-no-desc'],
  ['collection-descriptions', /\bthin|short/i, 'collection-thin'],
  ['media-richness', /\bno image/i, 'no-images'],
  ['media-richness', /\bgallery|fewer than/i, 'thin-gallery'],
  ['blog-freshness', /\bstale|old|month/i, 'articles-stale'],
  ['core-web-vitals', /\blcp|largest contentful/i, 'lcp-slow'],
  ['image-optimization', /\bmegapixel|large|uncompressed/i, 'large-images'],
  ['app-script-bloat', /\bembed|app/i, 'app-embeds'],
  ['theme-weight', /\bscript|js/i, 'heavy-scripts'],
  ['theme-weight', /\bcss|stylesheet/i, 'heavy-css'],
  ['catalog-feed', /\bgtin|barcode/i, 'no-gtin'],
  ['catalog-feed', /\bcategory|taxonomy/i, 'no-category'],
  ['answerable-qa', /\banswer|question/i, 'answers-nothing'],
  ['agents-llms', /\bllms|agents/i, 'llms-missing'],
  ['realtime-indexing', /\bcrawler|robots/i, 'crawler-blocked'],
  ['agentic-attributes', /\bvariant|sku/i, 'agent-blocked-variants'],
];

/**
 * The page's own issue for a finding, when the finding clearly is that issue: the check named it, a
 * keyword rule fits, or the titles share their words. Never an issue another finding already holds:
 * two findings on one slot meant the later one replaced the earlier, so a critical "no purchasable
 * variant" (22 products) was swallowed by a low "offer data could not be checked" beside it.
 */
function matchIssueId(f: FindingRow | PriorityIssue, uiSubArea: string, existing: IssueType[], taken: ReadonlySet<string> = new Set()): IssueType | undefined {
  const candidates = existing.filter((i) => i.subArea === uiSubArea && !taken.has(i.id));
  const issueType = 'details' in f ? f.details?.issueType?.toLowerCase() : undefined;
  if (issueType) {
    const byType = candidates.find((i) => i.id.toLowerCase() === issueType);
    if (byType) return byType;
  }
  const lower = f.title.toLowerCase();
  for (const [sub, re, targetId] of ISSUE_KEYWORDS) {
    if (sub === uiSubArea && re.test(lower)) {
      const hit = candidates.find((i) => i.id === targetId);
      if (hit) return hit;
    }
  }
  return candidates.find((i) => {
    const words = i.title.toLowerCase().split(/\W+/).filter((w) => w.length > 3);
    const hits = words.filter((w) => lower.includes(w)).length;
    return hits >= Math.min(2, words.length);
  });
}

export function applyAuditAndFindings(
  state: StoreState,
  dash: DashboardData | null,
  analyses: AnalysisList | null,
  findingRows: FindingRow[] | null,
  fixHistory: FixHistoryPage | null,
  fixVerdicts: FixVerdicts | null = null,
): void {
  if (dash) {
    state.scoreHistory = dash.history.map((h): ScoreSnapshot => ({
      date: isoDate(h.runAt),
      overall: h.overall,
      seo: h.pillars.seo ?? null,
      content: h.pillars.content ?? null,
      speed: h.pillars.speed ?? null,
      ai: h.pillars['ai-discovery'] ?? null,
    }));

    // What this audit read: the counts it saved, and how many storefront pages it could load. The
    // Shopify sync's counts are only filled in when someone presses Sync, so they are the fallback.
    const scanInfo = dash.scan;
    const resources = scanInfo?.resources ?? null;
    const synced = state.store.counts;
    if (resources && synced.products + synced.collections + synced.pages + synced.articles === 0) {
      state.store.counts = { ...resources, publicUrls: resources.products + resources.collections + resources.pages + resources.articles + 1 };
    }
    const planned = state.store.counts.publicUrls;
    const crawlInfo = scanInfo?.crawl ?? null;
    // Pages the crawl actually loaded. An audit saved before that was recorded says only whether the
    // crawl produced anything; with no answer at all, planned stands in rather than a zero nobody measured.
    const crawled = crawlInfo ? crawlInfo.pagesLoaded : scanInfo?.crawlCovered === false ? 0 : planned;
    const crawlNote = crawlInfo?.available === false || (!crawlInfo && scanInfo?.crawlCovered === false) ? crawlReasonText(crawlInfo?.reason ?? null, crawlInfo?.refusedStatus ?? null) : undefined;

    state.liveScores = {
      overall: dash.overallScore.measured ? dash.overallScore.score : null,
      pillars: Object.fromEntries(dash.pillars.map((p) => [mapPillar(p.key), p.score])) as LiveScores['pillars'],
    };

    const measuredKeys = new Set<string>();
    const areaMap = new Map(
      dash.areas.map((a) => {
        const subSlug = a.key.includes('/') ? a.key.split('/')[1] : a.key;
        return [BACKEND_SUBPILLAR_TO_UI[subSlug] ?? subSlug, a];
      }),
    );

    state.subAreas = state.subAreas.map((sa) => {
      const real = areaMap.get(sa.id);
      const isMeasured = real !== undefined && real.score !== null && real.status !== 'not-measured';
      if (isMeasured) measuredKeys.add(sa.id);
      return {
        ...sa,
        analyzed: real?.analyzed ?? 0,
        analyzedCount: real?.analyzed ?? 0,
        healthyCount: real?.healthy ?? 0,
        liveScore: isMeasured ? real.score : null,
        status: isMeasured ? 'measured' : 'not-measured',
        statusNote: isMeasured ? undefined : real?.unavailableReason || 'Not measured in the latest audit.',
      };
    });
    const supportedAreas = state.subAreas.length;

    if (dash.history.length > 0) {
      const latestHist = dash.history[dash.history.length - 1];
      const latestScoreSnapshot: ScanRun['scoresAfter'] = {
        overall: dash.overallScore.measured ? dash.overallScore.score : null,
        seo: dash.pillars.find((p) => p.key === 'seo')?.score ?? null,
        content: dash.pillars.find((p) => p.key === 'content')?.score ?? null,
        speed: dash.pillars.find((p) => p.key === 'speed')?.score ?? null,
        ai: dash.pillars.find((p) => p.key === 'ai-discovery')?.score ?? null,
      };
      state.scans = (analyses?.items ?? []).map((item, idx): ScanRun => ({
        id: String(item.id),
        startedAt: item.runAt,
        finishedAt: item.runAt,
        status: 'complete',
        // The server records neither why an audit ran nor how many pages an older one read, so they are left unknown.
        trigger: null,
        urlsPlanned: idx === 0 ? planned : null,
        urlsCrawled: idx === 0 ? crawled : null,
        ...(idx === 0 ? (crawlNote ? { crawlNote } : {}) : { crawlNote: 'Pages read were not recorded for this audit.' }),
        phases: [],
        areasMeasured: idx === 0 ? measuredKeys.size : dash.history.find((h) => String(h.id) === String(item.id))?.areasMeasured ?? null,
        areasTotal: supportedAreas,
        notes: idx === 0 && dash.overallScore.coverageNote ? [dash.overallScore.coverageNote] : [],
        scoresAfter: idx === 0 ? latestScoreSnapshot : { overall: item.overallScore },
      }));
      if (state.scans.length === 0) {
        state.scans = [
          {
            id: String(latestHist.id),
            startedAt: latestHist.runAt,
            finishedAt: latestHist.runAt,
            status: 'complete',
            trigger: null,
            urlsPlanned: planned,
            urlsCrawled: crawled,
            ...(crawlNote ? { crawlNote } : {}),
            phases: [],
            areasMeasured: measuredKeys.size,
            areasTotal: supportedAreas,
            notes: dash.overallScore.coverageNote ? [dash.overallScore.coverageNote] : [],
            scoresAfter: latestScoreSnapshot,
          },
        ];
      }
    }

    const rows = findingRows ?? [];
    // When the latest audit ran, as the server recorded it. Never the time this page was loaded.
    const auditRunAt = dash.history[dash.history.length - 1]?.runAt ?? null;
    const matchedResults = new Map<string, IssueResult>();
    // What the server says about writing each issue's findings to the store; see liveFix.ts.
    const liveFixByIssue = new Map<string, LiveFix>();

    // Which of the page's issues each finding is. A slot holds ONE finding: a second finding that fits
    // it gets an issue of its own, built from what the audit said, instead of replacing the first.
    const taken = new Set<string>();
    const defOf = new Map<number, IssueType>();
    const uiSubAreaOf = (f: FindingRow) => BACKEND_SUBPILLAR_TO_UI[f.subPillar] ?? f.subPillar;
    // Pass 1: findings that clearly are one of the page's issues.
    for (const f of rows) {
      const hit = matchIssueId(f, uiSubAreaOf(f), state.issueTypes, taken);
      if (hit) { taken.add(hit.id); defOf.set(f.id, hit); }
    }
    // Pass 2: the rest take the area's only issue if it is still free, else an issue of their own.
    for (const f of rows) {
      if (defOf.has(f.id)) continue;
      const uiSubArea = uiSubAreaOf(f);
      const sole = state.issueTypes.filter((i) => i.subArea === uiSubArea);
      let def: IssueType | undefined = sole.length === 1 && !taken.has(sole[0].id) ? sole[0] : undefined;
      if (!def) {
        def = {
          id: `backend-${f.id}`,
          pillar: mapPillar(f.pillar),
          alsoIn: [],
          subArea: uiSubArea,
          title: f.title,
          severity: mapSeverity(f.severity),
          summary: f.problem || f.title,
          why: f.why || '',
          recommendation: f.recommendation || '',
          resourceType: 'product',
          unit: f.affectedLabel || 'items',
          supportedAction: 'none',
        };
        state.issueTypes.push(def);
      }
      taken.add(def.id);
      defOf.set(f.id, def);
    }

    for (const f of rows) {
      const def = defOf.get(f.id)!;
      // The page's own wording for an issue describes a typical case ("returns 404"). A connected store
      // shows what its audit actually found.
      def.title = f.title;
      def.summary = f.problem || f.title;
      if (f.why) def.why = f.why;
      if (f.recommendation) def.recommendation = f.recommendation;
      const open = f.status === 'open' || f.status === 'reviewed';
      const verdict = open ? fixVerdicts?.byFinding.get(f.id) : undefined;
      if (verdict && fixVerdicts) addVerdict(liveFixByIssue, def.id, verdict, fixVerdicts);
      matchedResults.set(def.id, {
        issueId: def.id,
        status: open ? 'open' : 'passed',
        affectedIds: [],
        affectedCount: f.affectedCount,
        observed: f.problem || f.title,
        expected: f.why || def.why,
        evidence: f.evidence ?? [],
        findingStatus: f.status === 'resolved' ? 'resolved' : 'open',
        fixAvailable: false,
        lastAssessedAt: auditRunAt,
        severityOverride: mapSeverity(f.severity),
      });
    }

    state.results = state.issueTypes.map((t) => {
      const m = matchedResults.get(t.id);
      if (m) return withLiveFix(m, liveFixByIssue.get(t.id));
      const isMeasured = measuredKeys.has(t.subArea);
      // "Passed" is claimed only when the audit measured this area and flagged nothing in it. Where it flagged
      // something else in the same area, this particular issue was not reported on either way, so it is not shown as passing.
      const flaggedElsewhere = rows.some((f) => uiSubAreaOf(f) === t.subArea);
      const passed = isMeasured && !flaggedElsewhere;
      return {
        issueId: t.id,
        status: passed ? 'passed' : 'unknown',
        affectedIds: [],
        affectedCount: 0,
        observed: passed ? `Checked on the latest audit: 0 ${t.unit} affected.` : isMeasured ? 'The audit reported on other checks in this area, not on this one.' : 'Not assessed in this audit.',
        expected: t.why,
        evidence: [],
        findingStatus: 'resolved',
        fixAvailable: false,
        lastAssessedAt: passed ? auditRunAt : null,
      };
    });
  }

  if (fixHistory && fixHistory.items.length > 0) {
    state.batches = fixHistory.items.map((item): ChangeBatch => {
      const batchStatus = item.status === 'applied' ? 'verified' : item.status === 'reverted' ? 'rolled-back' : 'failed';
      return {
        id: String(item.id),
        kind: 'change',
        title: `${item.findingTitle}: ${item.resourceName || item.resourceId}`,
        pillar: mapPillar(item.pillar),
        status: batchStatus,
        actor: 'Merchant',
        policy: 'Saved in Rankvora AI',
        createdAt: item.at,
        updatedAt: item.at,
        changes: [
          {
            resourceType: (item.resourceType as 'product' | 'collection' | 'article' | 'page' | 'store') || 'product',
            resourceId: item.resourceId,
            resourceTitle: item.resourceName || item.resourceId,
            field: item.field,
            fieldLabel: item.fieldLabel,
            before: item.before,
            after: item.after,
          },
        ],
        evidence: item.detail ? [item.detail] : [],
        undoEligible: item.canRevert,
        draftIds: [],
        timeline: [{ at: item.at, status: batchStatus, note: item.detail || item.fieldLabel, actor: 'Merchant' }],
        failureReason: item.revertBlockedReason ?? undefined,
      };
    });
  }
}

function mapEngineProvider(engine: EngineId): 'ChatGPT' | 'Claude' | 'Gemini' | 'Perplexity' {
  if (engine === 'chatgpt') return 'ChatGPT';
  if (engine === 'gemini') return 'Gemini';
  if (engine === 'claude') return 'Claude';
  return 'Perplexity';
}

/** The assistant a recorded model name belongs to, for answers that arrive without the assistant's name. */
function providerFromModel(model: string | null | undefined): 'ChatGPT' | 'Claude' | 'Gemini' | 'Perplexity' {
  const m = (model ?? '').toLowerCase();
  if (m.includes('claude')) return 'Claude';
  if (m.includes('gemini')) return 'Gemini';
  if (m.includes('sonar') || m.includes('perplexity')) return 'Perplexity';
  return 'ChatGPT';
}

function applyAiAndSearch(
  state: StoreState,
  aiDiscovery: AiDiscoverySettings | null,
  visibility: Visibility | null,
  indexNow: IndexNowOverview | null,
  agentFiles: AgentFileStatus | null,
  coverage: CoverageView | null,
  tracked: TrackedReport | null,
  queries: QueryReport | null,
  productFields: ProductFieldsPage | null,
): void {
  if (aiDiscovery) {
    state.aiSettings.indexNowKey = aiDiscovery.indexNow.indexNowKey;
    state.aiSettings.promptTracking = {
      aiConfigured: aiDiscovery.promptTracking.aiConfigured,
      maxQueries: aiDiscovery.promptTracking.maxQueries,
      minSamples: aiDiscovery.promptTracking.minSamples,
      model: aiDiscovery.promptTracking.model,
    };
  }
  if (indexNow) {
    state.aiSettings.indexNowKey = indexNow.key;
    state.aiSettings.indexNowKeyFileUrl = indexNow.keyFileUrl;
  }
  // A key file is only "published" once a check of the storefront found it there. Having a key saved proves nothing.
  const key = state.aiSettings.indexNowKey;
  state.aiSettings.indexNowCheck = key && sessionKeyCheck?.forKey === key ? sessionKeyCheck : null;
  state.aiSettings.indexNowPublished = Boolean(state.aiSettings.indexNowCheck?.usable);
  if (visibility) {
    state.aiSettings.assistants = visibility.engines.map((e) => ({ id: e.id, label: e.label, configured: e.configured, selected: e.selected, model: e.model }));
  }
  if (agentFiles) {
    const served = (f?: { state: string }) => f?.state === 'generated' || f?.state === 'customised';
    state.aiSettings.agentFiles = agentFiles.files.map((f) => ({ path: f.path, url: f.url, state: f.state, httpStatus: f.httpStatus, bytes: f.bytes, upToDate: f.upToDate, detail: f.detail }));
    // "Live" means a Rankvora or merchant-written file is served, not Shopify's own default.
    state.aiSettings.llmsPublished = served(agentFiles.files.find((f) => f.path.includes('llms.txt')));
    state.aiSettings.agentsPublished = served(agentFiles.files.find((f) => f.path.includes('agents.md')));
    state.aiSettings.llmsGeneratedAt = agentFiles.checkedAt || null;
  }
  state.aiSettings.agentTemplates = sessionAgentTemplates;
  state.productReadiness = { checkedAt: sessionReadiness?.checkedAt ?? null, live: sessionReadiness };

  if (visibility && visibility.questions.length > 0) {
    const prompts: AiPrompt[] = visibility.questions.map((q) => {
      const obs = q.cells
        .filter((c) => c.latest !== null)
        .map((c) => ({
          id: `${q.queryId}-${c.engine}`,
          date: c.latest!.checkedAt,
          provider: mapEngineProvider(c.engine),
          model: c.latest!.model || c.engine,
          brandMentioned: c.latest!.mentioned,
          citedUrls: [],
          competitors: c.latest!.competitors,
          excerpt: c.latest!.mentionContext || '',
        }));
      const samples = q.cells.reduce((sum, c) => sum + c.samples, 0);
      const mentions = q.cells.reduce((sum, c) => sum + c.mentions, 0);
      return {
        id: String(q.queryId),
        question: q.query,
        brand: q.brandTerm,
        observations: obs,
        trend:
          samples > 0
            ? [{ date: isoDate(obs[0]?.date ?? new Date().toISOString()), mentionRate: Math.round((mentions / samples) * 100) }]
            : [],
        lastRunAt: obs[0]?.date ?? '',
        runs: samples,
      };
    });
    state.prompts = prompts;
  } else if (aiDiscovery) {
    state.prompts = aiDiscovery.promptTracking.queries.map((q): AiPrompt => ({
      id: String(q.id),
      question: q.query,
      brand: q.brandTerm,
      observations: q.observations.map((o, idx) => ({
        id: `${q.id}-${idx}`,
        date: o.checkedAt,
        provider: providerFromModel(o.model),
        model: o.model || 'unknown model',
        brandMentioned: o.mentioned,
        citedUrls: [],
        competitors: [],
        excerpt: o.mentionContext || '',
      })),
      trend: [],
      lastRunAt: q.observations[0]?.checkedAt ?? '',
      runs: q.observations.length,
    }));
  }

  if (coverage && coverage.results.items.length > 0) {
    state.indexInspections = coverage.results.items.map((p) => ({
      url: p.url,
      verdict: p.status === 'indexed' ? 'Indexed' : p.status === 'not-indexed' ? 'Not indexed' : 'Excluded by noindex',
      lastCrawl: p.lastCrawlTime || p.checkedAt || '',
      canonical: p.googleCanonical || p.userCanonical || p.url,
    }));
  }

  if (tracked) {
    state.trackedKeywords = tracked.keywords.map((k) => ({
      keyword: k.keyword,
      addedAt: k.addedAt ?? '',
      live: {
        position: k.current ? k.current.position : null,
        previousPosition: k.previousPosition,
        clicks: k.current?.clicks ?? 0,
        impressions: k.current?.impressions ?? 0,
        history: k.history.map((h) => ({ date: h.date, position: h.position })),
        source: k.source,
      },
    }));
    state.keywordSuggestions = tracked.suggestions;
  }

  if (queries && queries.rows.length > 0) {
    state.queries = queries.rows.map((r) => ({
      query: r.query,
      clicks: r.clicks,
      impressions: r.impressions,
      position: r.position,
      // The report does not say which page ranks for a query, so no page is claimed.
      url: '',
    }));
  }

  // The shop's own currency, as Shopify reports it with the product list.
  if (productFields?.currency) state.store.currency = productFields.currency;
  if (productFields && productFields.products.length > 0) {
    state.products = productFields.products.map((p): Product => ({
      id: p.id,
      handle: p.handle,
      title: p.title,
      description: p.description,
      type: p.productType,
      material: '',
      color: '',
      collectionIds: [],
      price: p.variants[0]?.price ? Number(p.variants[0].price) : null,
      // This list holds published products only (the server filters on it), so every one is active.
      status: 'active',
      category: p.category,
      attributes: { vendor: p.vendor },
      // What Shopify holds, empty when nothing is set. Nothing is copied from the title.
      seoTitle: p.seoTitle,
      seoDescription: p.seoDescription,
      imageAlt: p.imageAlt,
      imageCount: p.images.length,
      onlineStoreUrl: p.url,
      gtin: p.variants[0]?.gtin || p.variants[0]?.barcode || undefined,
      inventory: p.variants.filter((v) => v.available).length,
      variants: p.variants.map((v) => ({
        id: v.id,
        title: v.title,
        price: v.price ? Number(v.price) : null,
        sku: v.sku,
        available: v.available ? 1 : 0,
      })),
      metafields: {},
      // When Shopify last changed the product. Empty when Shopify did not say, so no age is claimed.
      updatedAt: p.updatedAt ?? '',
    }));
  }
}

function applyDrafts(state: StoreState, drafts: DraftSummary[] | null): void {
  if (!drafts) return;
  const blogDrafts = drafts.filter((d) => d.type === 'blog');
  if (blogDrafts.length > 0) {
    state.articles = blogDrafts.map((d) => ({
      id: d.id,
      handle: d.id,
      title: d.title || 'Untitled article',
      status: d.status === 'published' ? 'published' : 'draft',
      outline: [],
      body: '',
      seoTitle: '',
      seoDescription: '',
      updatedAt: d.updatedAt,
      sources: [],
      // The draft list does not carry the text, so neither a word count nor a meta title is claimed.
      wordCount: null,
      keyword: d.keyword,
    }));
  }
}

// ─── Public Hydration Entry Point ─────────────────────────────────────

export interface LiveHydration {
  state: StoreState;
  /**
   * Set when the store itself, its setup answers or its Shopify connection could not be read because the server
   * failed or could not be reached. A 404 or 409 from these means "nothing yet" and is not a problem. Without
   * these three the app cannot tell an empty store from an unreachable server, so it must say so.
   */
  problem: string | null;
}

/** A refusal that means "not set up yet", as opposed to the server being down or the request never arriving. */
const isNothingYet = (error: unknown): boolean => error instanceof ApiError && error.status >= 400 && error.status < 500;

export async function hydrateLiveState(user: UserRow): Promise<StoreState> {
  return (await hydrateLiveStateDetailed(user)).state;
}

export async function hydrateLiveStateDetailed(user: UserRow): Promise<LiveHydration> {
  const state = createEmptyLiveState(user);

  const [
    storeRes,
    shopifyRes,
    onboardingRes,
    dashRes,
    analysesRes,
    findingRowsRes,
    fixHistoryRes,
    fixVerdictsRes,
    integrationsRes,
    googleRes,
    ga4Res,
    psiRes,
    merchantRes,
    businessRes,
    aiDiscoveryRes,
    visibilityRes,
    indexNowRes,
    agentFilesRes,
    coverageRes,
    trackedRes,
    queriesRes,
    draftsRes,
    productFieldsRes,
    notifRes,
    signalsRes,
  ] = await Promise.allSettled([
    api.get<StoreRow>('/stores/current'),
    fetchShopifyStatus(),
    fetchOnboarding(),
    fetchDashboardData(),
    fetchAnalyses(),
    fetchFindingRows(),
    fetchFixHistory({ status: 'all', page: 1 }),
    fetchFixVerdicts(),
    fetchIntegrations(),
    fetchGoogleStatus(),
    fetchAnalyticsStatus(),
    fetchPageSpeedStatus(),
    fetchMerchantStatus(),
    fetchBusinessStatus(),
    fetchAiDiscoverySettings(),
    fetchVisibility(90),
    fetchIndexNow(),
    fetchAgentFileStatus(),
    fetchIndexCoverage({ filter: 'all', reason: '', search: '', page: 1 }),
    fetchTracked('90'),
    fetchQueries('90'),
    fetchDrafts(),
    fetchProductFields(null),
    fetchNotifications({ limit: 50 }),
    fetchDashboardSignals(),
  ]);

  applyStoreAndShopify(state, settled(storeRes), settled(shopifyRes));
  applyOnboarding(state, settled(onboardingRes));
  await applyOnboardingSuggestions(state, user);
  applyConnections(state, settled(integrationsRes), settled(googleRes), settled(ga4Res), settled(psiRes), settled(merchantRes), settled(businessRes));
  applyAuditAndFindings(
    state,
    settled(dashRes),
    settled(analysesRes),
    settled(findingRowsRes),
    settled(fixHistoryRes),
    settled(fixVerdictsRes),
  );
  applyAiAndSearch(
    state,
    settled(aiDiscoveryRes),
    settled(visibilityRes),
    settled(indexNowRes),
    settled(agentFilesRes),
    settled(coverageRes),
    settled(trackedRes),
    settled(queriesRes),
    settled(productFieldsRes),
  );
  applyDrafts(state, settled(draftsRes));

  // If GA4 or GSC are connected, hydrate real traffic time-series when available.
  const ga4Status = settled(ga4Res);
  if (ga4Status?.connected && ga4Status.scopeGranted && ga4Status.propertyId) {
    const perf = await fetchAnalyticsPerformance(28).catch(() => null);
    const referrals = await fetchAiReferrals(28).catch(() => null);
    state.aiSettings.aiReferrals = referrals ? { sessions: referrals.totals.sessions, days: 28 } : null;
    if (perf) state.analytics = { endDate: perf.endDate, sessions: perf.totals.sessions, engagedSessions: perf.totals.engagedSessions, conversions: perf.totals.conversions };
  }

  void settled(notifRes);
  // The Dashboard's outcome cards read this, not `state.traffic`: each figure is a real Google reading, or an explicit "unavailable" with its reason.
  state.dashboardSignals = settled(signalsRes);
  state.botTests = recentBotTests();

  const core: Array<[string, PromiseSettledResult<unknown>]> = [['your store', storeRes], ['your setup answers', onboardingRes], ['your Shopify connection', shopifyRes]];
  const down = core.filter(([, res]) => res.status === 'rejected' && !isNothingYet((res as PromiseRejectedResult).reason));
  const problem = down.length > 0
    ? `Rankvora could not read ${down.map(([name]) => name).join(' and ')} from the server. What you see may be incomplete, not an empty store.`
    : null;
  return { state, problem };
}

// ─── Outbound Mutation Synchronization ────────────────────────────────
//
// In a connected store the browser never decides an outcome on its own. An action either:
//   • is a form-field edit that is only kept in the browser until it is submitted (`isLocalFormAction`),
//   • has a server operation behind it (`backendActionFor` returns a function that performs it), or
//   • has no server operation yet, in which case the store refuses it and says so, instead of changing the
//     page and claiming it was saved.
// The success message is produced from what the server actually answered.

/** The sentence shown when a connected store is asked to do something no server operation exists for yet. */
export const NOT_CONNECTED_MESSAGE = 'This is not connected to your Shopify store yet, so nothing was changed.';

/** Actions that only change what a form in the browser is showing. Nothing is claimed to be saved. */
const LOCAL_FORM_ACTIONS: ReadonlySet<Action['type']> = new Set<Action['type']>([
  'HYDRATE_LIVE',
  'SETUP_SET',
  'ONBOARDING_STEP',
  'SET_PERMISSIONS',
  'SET_SCHEDULE',
  'SET_NOTIFICATIONS',
]);
export const isLocalFormAction = (action: Action): boolean => LOCAL_FORM_ACTIONS.has(action.type);

/** Real bot-test answers from this session, kept so a refresh of the store data does not discard them. */
const sessionBotTests: BotTest[] = [];
/** The last real check of the IndexNow key file, the templates built on request and the last product-readiness read of this session. */
let sessionKeyCheck: { forKey: string; usable: boolean; explanation: string; checkedAt: string } | null = null;
let sessionAgentTemplates: AgentTemplateView[] | null = null;
let sessionReadiness: LiveReadinessView | null = null;

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** What went wrong, in the server's own words when it gave any. */
export function describeFailure(error: unknown): string {
  if (error instanceof ApiError && error.message) return error.message;
  if (error instanceof Error && error.message) return error.message;
  return 'The request did not go through.';
}

export interface BackendOperation {
  /** Shown while the server works, for the operations that take long enough to need it. */
  pending?: string;
  /** Whether the local reducer may show the expected result straight away. Reverted by the refresh if the call fails. */
  optimistic?: boolean;
  /** Performs the operation. Resolves with the success message, or with nothing for no message. Rejects on failure. */
  run: () => Promise<string | void>;
}

/**
 * Saves the setup answers through the step endpoint, steps 1, 2, 3 and 5 in order, with the values the server accepts.
 * Rejects (before any request when an answer is missing or unsendable) so the store reports the real reason.
 */
async function saveOnboardingAnswers(form: StoreState): Promise<void> {
  const payloads = buildStepPayloads({ setup: form.onboarding.setup, shopName: form.store.name, industryOptions: form.onboarding.live?.industryOptions });
  for (const payload of payloads) await saveOnboardingStep(payload);
}

/** `nextState` is only called by the actions that need the browser's form answers, so the others never run the reducer. */
export function backendActionFor(action: Action, nextState: () => StoreState): BackendOperation | null {
  switch (action.type) {
    case 'START_SCAN':
      return {
        pending: 'Audit started. This can take a few minutes.',
        optimistic: true,
        run: async () => {
          const job = await startAuditRun();
          const done = await waitForAuditRun(job.id);
          if (done.status === 'failed') throw new Error(done.error || 'The audit did not finish.');
          return 'Audit finished. Results are up to date.';
        },
      };

    case 'ONBOARDING_COMPLETE': {
      const next = nextState();
      return {
        pending: 'Saving your setup…',
        run: async () => {
          await saveOnboardingAnswers(next);
          await completeOnboarding();
          // The audit is only started here, not awaited: waiting would keep setup looking unfinished for minutes.
          let trackNote = '';
          const keywords = next.onboarding.setup.targetKeywords;
          if (keywords.length > 0) {
            try { await trackKeywords(keywords, 'setup'); } catch { trackNote = ' Your keywords could not be added to the rank tracker; add them under Keyword Research.'; }
          }
          // A store that already has an analysis is not given a second "first" one: the answers are used by the next audit.
          if (next.onboarding.audit?.firstAuditAt) return `Setup saved. Your answers will be used by the next audit.${trackNote}`;
          try {
            await startAuditRun();
          } catch (error) {
            // A run already going (started from the audit page a moment ago) is the audit this wanted, not a failure.
            if (error instanceof ApiError && error.code === 'AUDIT_RUN_IN_PROGRESS') return `Setup saved. Your first audit is already running and its results will appear on the dashboard when it finishes.${trackNote}`;
            throw new Error(`Your setup is saved, but the first audit could not be started: ${describeFailure(error).replace(/\.$/, '')}. Start it from the dashboard.${trackNote}`);
          }
          return `Setup saved. Your first audit has started and its results will appear on the dashboard when it finishes.${trackNote}`;
        },
      };
    }

    // A finished setup stays editable: changed answers are really saved, the setup is not completed a second time and no audit starts.
    case 'ONBOARDING_SAVE': {
      const next = nextState();
      return { pending: 'Saving your answers…', run: async () => { await saveOnboardingAnswers(next); return 'Your answers are saved.'; } };
    }

    case 'KEYWORDS_TRACK': {
      if (action.keywords.length === 0) return null;
      return { run: async () => { await trackKeywords(action.keywords, 'manual'); return `${plural(action.keywords.length, 'keyword')} added to the rank tracker`; } };
    }

    case 'KEYWORDS_UNTRACK': {
      if (action.keywords.length === 0) return null;
      return {
        run: async () => {
          const results = await Promise.allSettled(action.keywords.map((k) => untrackKeyword(k)));
          const failed = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
          if (failed.length === results.length) throw failed[0].reason;
          if (failed.length > 0) throw new Error(`${failed.length} of ${results.length} keywords could not be removed.`);
          return `Stopped tracking ${plural(results.length, 'keyword')}`;
        },
      };
    }

    case 'PROMPT_ADD':
      return { run: async () => { await addPromptQuery(action.question, action.brand); return 'Question tracked'; } };

    case 'PROMPT_REMOVE': {
      const numId = Number(action.id);
      if (Number.isNaN(numId)) return null;
      return { run: async () => { await deletePromptQuery(numId); return 'Stopped tracking this question'; } };
    }

    case 'PROMPT_RUN': {
      const numId = Number(action.id);
      if (Number.isNaN(numId)) return null;
      const everyEngine: EngineId[] = ['chatgpt', 'gemini', 'claude', 'perplexity'];
      // Only the assistants the server says are set up and chosen are asked; the server's own report decides, not a fixed list.
      const known = nextState().aiSettings.assistants;
      const engines = known ? known.filter((a) => a.configured && a.selected).map((a) => a.id as EngineId) : everyEngine;
      return {
        pending: 'Asking the assistants…',
        run: async () => {
          if (engines.length === 0) throw new Error(known && known.some((a) => a.configured) ? 'No assistant is chosen for checks. Choose one under Integrations › AI assistants.' : 'No AI assistant is set up on this server, so nothing can be asked.');
          const result = await runPairs(engines.map((engine) => ({ queryId: numId, engine })));
          if (result.checked === 0) {
            const why = result.failures[0]?.detail;
            throw new Error(why || 'No assistant could be asked. Check which assistants are set up under AI Discovery.');
          }
          return `Asked ${plural(result.checked, 'assistant')}. ${result.mentioned} named your brand.${result.failures.length ? ` ${plural(result.failures.length, 'assistant')} could not be asked.` : ''}`;
        },
      };
    }

    case 'AI_GENERATE_INDEXNOW_KEY':
      return { run: async () => { await saveIndexNowKey(); return 'IndexNow key saved'; } };

    case 'AI_SET_INDEXNOW_PUBLISHED': {
      // Only "verify" is a real operation: it fetches the key file from the storefront. Marking it unpublished has no server meaning.
      if (!action.published) return null;
      const keyChecked = nextState().aiSettings.indexNowKey ?? '';
      return {
        pending: 'Looking for the key file on your storefront…',
        run: async () => {
          const check = await verifyIndexNowKeyFile();
          sessionKeyCheck = { forKey: keyChecked, usable: check.usable, explanation: check.explanation, checkedAt: check.checkedAt };
          if (!check.usable) throw new Error(check.explanation || 'The key file was not found on your storefront.');
          return 'Key file found on your storefront';
        },
      };
    }

    case 'AI_GENERATE_LLMS':
      return {
        pending: 'Building the files from your store…',
        run: async () => {
          const set = await fetchAgentTemplates();
          sessionAgentTemplates = set.templates.map((t) => ({ filename: t.filename, path: t.path, content: t.content, includes: t.includes, omitted: t.omitted }));
          return `Built ${plural(set.templates.length, 'file')} from ${plural(set.source.products, 'product')}. Paste them into your theme to publish them.`;
        },
      };

    case 'AI_SET_LLMS_PUBLISHED': {
      // Only "check" is a real operation: it reads what the storefront answers. Nothing here can mark a file as removed.
      if (!action.published) return null;
      return {
        pending: 'Reading your storefront…',
        run: async () => {
          const status = await fetchAgentFileStatus();
          const own = status.files.filter((f) => f.state === 'generated' || f.state === 'customised');
          if (own.length === 0) throw new Error('Your storefront still serves Shopify’s default files, or none. Paste the Rankvora files into your theme first.');
          return `${own.map((f) => f.path).join(' and ')} ${own.length === 1 ? 'is' : 'are'} served by your store`;
        },
      };
    }

    case 'CHECK_PRODUCT_READINESS':
      return {
        pending: 'Reading your catalogue…',
        run: async () => {
          const r = await fetchProductReadiness();
          const signalLabels = [...new Set(r.products.flatMap((p) => p.signals.map((sg) => sg.label)))];
          sessionReadiness = {
            checkedAt: r.summary.capturedAt,
            analyzed: r.summary.analyzed,
            available: r.summary.available,
            truncated: r.summary.truncated,
            unpublished: r.summary.unpublished,
            healthy: r.summary.healthy,
            needsWork: r.summary.needsWork,
            critical: r.summary.critical,
            averageScore: r.summary.averageScore,
            signals: signalLabels.map((label) => {
              const all = r.products.flatMap((p) => p.signals.filter((sg) => sg.label === label));
              const measured = all.filter((sg) => sg.measured !== false);
              return { label, healthy: measured.filter((sg) => sg.status === 'Healthy').length, needsWork: measured.filter((sg) => sg.status === 'Needs Work').length, critical: measured.filter((sg) => sg.status === 'Critical').length, notMeasured: all.length - measured.length };
            }),
            worst: r.products.filter((p) => p.status !== 'Healthy').slice(0, 8).map((p) => ({ title: p.title, status: p.status, issue: p.signals.find((sg) => sg.issue)?.issue ?? '', url: p.url })),
          };
          return `Checked ${plural(r.summary.analyzed, 'product')}: ${r.summary.healthy} ready, ${r.summary.needsWork + r.summary.critical} need work`;
        },
      };

    case 'BOT_TEST': {
      const bot = action.crawler.split(' — ')[0];
      return {
        run: async () => {
          const r = await runBotTest(bot, action.path);
          const status = r.response.status ?? 0;
          sessionBotTests.unshift({
            crawler: action.crawler,
            path: action.path,
            status,
            allowed: r.robots.allowed && status >= 200 && status < 400,
            title: r.content.title ?? '',
            bytes: r.response.bytes,
            note: r.summary,
            at: r.checkedAt,
          });
          sessionBotTests.splice(20);
          return r.summary;
        },
      };
    }

    case 'RUN_SPEED_TEST':
      return { pending: 'Running the speed test. This can take a minute.', run: async () => { await runPageSpeedMeasurement(); return 'Speed test finished'; } };

    case 'INSPECT_URLS':
      return {
        pending: 'Asking Google about your pages…',
        run: async () => {
          // A check already in progress is carried on, not an error. Every other refusal is the answer the merchant needs
          // (the sitemap could not be read, the property does not cover the store): swallowing it left the next step to fail with a vaguer message.
          await startIndexCheck().catch((error: unknown) => {
            if (error instanceof ApiError && error.code === 'CHECK_BUSY') return null;
            throw error;
          });
          const outcome = await runIndexBatch();
          if (outcome.stopped === 'google-limit') throw new Error('Google has paused index checks for now. Try again later.');
          if (outcome.stopped === 'daily-limit') throw new Error('The daily limit of index checks has been reached. Try again tomorrow.');
          if (outcome.stopped === 'no-answers') throw new Error('Google did not answer. Check the Search Console connection.');
          return `Checked ${plural(outcome.checked, 'page')} with Google${outcome.remaining ? `. ${outcome.remaining} left.` : ''}`;
        },
      };

    case 'SYNC_SHOPIFY':
      return { pending: 'Syncing your store…', run: async () => { await syncShopifyStore(); return 'Store synced'; } };

    // Only Google (Search Console, Analytics, Merchant Center and Business Profile share one grant) has a real
    // connector besides Shopify. An empty property sends the merchant to Google's consent screen; a chosen one is
    // recorded on the server, which checks it against what the signed-in account may actually read.
    case 'CONNECT': {
      if (action.id === 'gmc') {
        if (!action.propertyId) return { pending: 'Opening Google…', run: async () => { await startGoogleConnect(undefined, 'merchant-center'); } };
        return { run: async () => { await selectMerchantAccount(action.propertyId); return 'Merchant Center account saved'; } };
      }
      if (action.id === 'gbp') {
        if (!action.propertyId) return { pending: 'Opening Google…', run: async () => { await startGoogleConnect(undefined, 'business-profile'); } };
        // The option id carries both halves: a location id alone does not say which account it sits under.
        const [accountId, locationId] = action.propertyId.split(':');
        if (!accountId || !locationId) return { run: async () => { throw new Error('Choose a location.'); } };
        return { run: async () => { await selectBusinessLocation(accountId, locationId); return 'Business Profile location saved'; } };
      }
      if (action.id === 'gsc') {
        if (!action.propertyId) return { pending: 'Opening Google…', run: async () => { await startGoogleConnect(); } };
        return { run: async () => { await selectGoogleSite(action.propertyId); return 'Search Console property saved'; } };
      }
      if (action.id === 'ga4') {
        if (!action.propertyId) return { pending: 'Opening Google…', run: async () => { await startGoogleConnect(); } };
        return { run: async () => { await selectAnalyticsProperty(action.propertyId); return 'Analytics property saved'; } };
      }
      return null;
    }

    case 'DISCONNECT': {
      if (action.id === 'shopify') return { run: async () => { await disconnectShopify(); return 'Shopify disconnected'; } };
      if (action.id === 'gsc' || action.id === 'ga4' || action.id === 'gmc' || action.id === 'gbp') return { run: async () => { await disconnectGoogle(); return 'Google disconnected'; } };
      return null;
    }

    case 'UNDO': {
      const numId = Number(action.batchId);
      if (Number.isNaN(numId)) return null;
      return {
        run: async () => {
          const r = await revertFix(numId);
          return r.written ? 'Change undone. The previous value is back in your store.' : 'Nothing to undo: your store already had the previous value.';
        },
      };
    }

    default:
      return null;
  }
}

/** Real bot-test answers from this session, for the hydration to put back after a refresh. */
export const recentBotTests = (): BotTest[] => [...sessionBotTests];
