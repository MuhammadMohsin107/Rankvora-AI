import { api } from '../lib/api';
import { isoDate } from '../fixtures/util';
import { issueTypesFixture, subAreasFixture } from '../fixtures/pillars';
import { integrationCatalog } from '../data/integrationCatalog';
import { fetchDashboardData } from '../data/dashboard/dashboard.repository';
import { fetchAnalyses, type AnalysisList } from '../data/reports.repository';
import { fetchFindingRows } from '../data/findings.repository';
import { fetchFixHistory, revertFix, type FixHistoryPage } from '../data/fixCenter.repository';
import { fetchOnboarding, saveOnboardingStep, completeOnboarding, type OnboardingSnapshot } from '../data/onboarding.repository';
import { fetchIntegrations, type IntegrationRecord } from '../data/integrations.repository';
import { fetchGoogleStatus, fetchGooglePerformance, disconnectGoogle, type SearchConsoleStatus } from '../data/google.repository';
import { fetchAnalyticsStatus, fetchAnalyticsPerformance, type AnalyticsStatus } from '../data/analytics.repository';
import { fetchPageSpeedStatus, runPageSpeedMeasurement, type PageSpeedStatus } from '../data/pagespeed.repository';
import { fetchShopifyStatus, syncShopifyStore, disconnectShopify, type ShopifyStatus } from '../data/shopify.repository';
import {
  fetchAiDiscoverySettings,
  saveIndexNowKey,
  addPromptQuery,
  deletePromptQuery,
  runBotTest,
  type AiDiscoverySettings,
} from '../data/aiDiscovery.repository';
import { fetchVisibility, runPairs, type Visibility, type EngineId } from '../data/aiVisibility.repository';
import { fetchIndexNow, fetchAgentFileStatus, type IndexNowOverview, type AgentFileStatus } from '../data/publishing.repository';
import { fetchIndexCoverage, startIndexCheck, runIndexBatch, type CoverageView } from '../data/indexCoverage.repository';
import { fetchTracked, fetchQueries, trackKeywords, untrackKeyword, type TrackedReport, type QueryReport } from '../data/keywords.repository';
import { fetchDrafts, type DraftSummary } from '../data/contentStudio.repository';
import { fetchProductFields, type ProductFieldsPage } from '../data/productFields.repository';
import { fetchNotifications } from '../data/notifications.repository';
import { saveSubPillarSettings } from '../data/pageSettings.repository';
import type { PageSettingValue } from '../data/pageSettings.registry';
import { startAuditRun, waitForAuditRun } from '../data/audits.repository';
import type { DashboardData, PriorityIssue } from '../data/dashboard/dashboard.types';
import type { FindingRow, StoreRow, UserRow } from '../data/api.types';
import type {
  AiPrompt,
  ChangeBatch,
  Connection,
  ConnectionProvider,
  DemoState,
  IssueResult,
  IssueType,
  PillarId,
  Product,
  ScanRun,
  ScoreSnapshot,
  Severity,
  SpeedTest,
  SubArea,
} from './types';
import type { Action } from './store';
import { STATE_VERSION } from './initial';

// ─── Helpers ──────────────────────────────────────────────────────────

function settled<T>(res: PromiseSettledResult<T> | undefined): T | null {
  return res && res.status === 'fulfilled' ? res.value : null;
}

const BACKEND_SUBPILLAR_TO_UI: Record<string, string> = {
  'title-tags': 'title-tags',
  'meta-descriptions': 'meta-descriptions',
  'image-alt-text': 'image-alt',
  canonicals: 'canonicals',
  'handles-redirects': 'handles-redirects',
  sitemap: 'sitemap-indexability',
  'internal-links': 'internal-links',
  schema: 'schema',
  headings: 'headings',
  'social-previews': 'social-previews',
  international: 'international',
  'local-seo': 'local-seo',
  backlinks: 'backlinks',
  'product-descriptions': 'product-descriptions',
  'collection-descriptions': 'collection-descriptions',
  'copy-uniqueness': 'copy-uniqueness',
  'media-richness': 'media-richness',
  'blog-freshness': 'blog-freshness',
  metafields: 'metafields',
  cwv: 'core-web-vitals',
  'image-optimization': 'image-optimization',
  'app-script-bloat': 'app-script-bloat',
  'theme-weight': 'theme-weight',
  'mobile-usability': 'mobile-usability',
  'agents-llms': 'agents-llms',
  'agentic-attributes': 'agentic-attributes',
  'answerable-qa': 'answerable-qa',
  feed: 'catalog-feed',
  'realtime-indexing': 'realtime-indexing',
  indexnow: 'indexnow',
  'prompt-tracking': 'prompt-tracking',
};

const UI_SUBAREA_TO_SETTINGS_SLUG: Record<string, string> = {
  'title-tags': 'title-tags',
  'meta-descriptions': 'meta-descriptions',
  'image-alt': 'image-alt-text',
  canonicals: 'canonicals',
  'handles-redirects': 'handles-redirects',
  'sitemap-indexability': 'sitemap',
  'internal-links': 'internal-links',
  schema: 'schema',
};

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
};

function mapConnectionProvider(key: string, fallbackName: string): ConnectionProvider {
  return PROVIDER_MAP[key] ?? PROVIDER_MAP[fallbackName.toLowerCase()] ?? 'Shopify';
}

function mapPillar(pillar: string): PillarId {
  if (pillar === 'seo' || pillar === 'content' || pillar === 'speed') return pillar;
  return 'ai';
}

function mapSeverity(sev: string): Severity {
  if (sev === 'critical' || sev === 'high' || sev === 'medium' || sev === 'low') return sev;
  return 'medium';
}

function mapAuditInterval(freq: string | null | undefined): DemoState['schedule']['auditInterval'] {
  if (freq === 'daily' || freq === 'weekly' || freq === 'monthly') return freq;
  if (freq === 'every_3_days' || freq === 'every-3-days') return 'every-3-days';
  return 'on-demand';
}

function mapMarketList(countries: string[] | undefined): ('US' | 'CA')[] {
  if (!countries || countries.length === 0) return ['US'];
  const mapped: ('US' | 'CA')[] = [];
  if (countries.includes('US')) mapped.push('US');
  if (countries.includes('CA')) mapped.push('CA');
  return mapped.length ? mapped : ['US'];
}

// ─── Empty Honest Live Baseline (no demo fixture content) ─────────────

export function createEmptyLiveState(user?: UserRow | null): DemoState {
  const nowIso = new Date().toISOString();
  const subAreas: SubArea[] = subAreasFixture.map((a) => ({
    ...a,
    analyzed: 0,
    status: 'not-measured',
    statusNote: 'Not analyzed yet.',
  }));
  const issueTypes: IssueType[] = structuredClone(issueTypesFixture);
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

  const connections: Connection[] = Object.values(integrationCatalog).map((cat) => ({
    id: cat.provider,
    provider: mapConnectionProvider(cat.provider, cat.name),
    status: cat.available ? 'skipped' : 'disconnected',
    builtIn: cat.provider === 'shopify' || cat.provider === 'pagespeed',
    description: cat.data.join(', '),
    dependentFeatures: cat.data,
    availableProperties: [],
  }));

  return {
    version: STATE_VERSION,
    scenario: 'returning',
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
        markets: ['US'],
        language: 'en',
        improveFirst: ['search-snippets'],
        targetKeywords: [],
        priorityPageIds: [],
        leaveAloneIds: [],
        audience: 'consumers',
        tone: 'clear',
        shippingSource: '',
        returnsSource: '',
        articleTopics: [],
        brandDescription: '',
        brandVariants: [],
        socialProfiles: [],
        sellsFrom: 'online',
        locations: [],
        competitors: [],
        customerQuestions: [],
        assistants: ['ChatGPT', 'Gemini', 'Perplexity', 'Claude'],
        crawlerPolicy: 'allow-all',
        publishAiFiles: false,
        factSource: 'metafields',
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
    resolvedIssueIds: [],
    products: [],
    collections: [],
    pages: [],
    articles: [],
    drafts: [],
    approvals: [],
    batches: [],
    scans: [],
    prompts: [],
    traffic: [],
    trafficPartialFrom: null,
    speedTemplates: [
      { id: 'tpl-home', name: 'Home page', sampleUrl: '/', urlsRepresented: 1 },
      { id: 'tpl-product', name: 'Product page', sampleUrl: '/products', urlsRepresented: 1 },
      { id: 'tpl-collection', name: 'Collection page', sampleUrl: '/collections', urlsRepresented: 1 },
    ],
    speedTests: [],
    indexInspections: [],
    botTests: [],
    productReadiness: { checkedAt: null },
    backlinks: null,
    clarity: { daily: [], pages: [], insights: [] },
    queries: [],
    truthResolutions: {},
    qa: [],
    html: {},
    focusKeywords: {},
    studio: {
      on: false,
      perWeek: 2,
      days: ['Tuesday', 'Friday'],
      keywordSource: 'tracked',
      length: 'standard',
      tone: 'match',
      publish: 'review',
      internalLinks: true,
      images: true,
    },
    trackedKeywords: [],
    areaSettings: {},
    areaHistory: [],
    tickets: [],
    plans: [],
    connections,
    billing: {
      planId: 'free',
      renewsOn: isoDate(nowIso),
      allowances: [],
      invoices: [],
    },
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
    flags: { forceVerificationFailure: false, loadingDemo: false, errorDemo: false },
    clock: { now: nowIso },
  };
}

// ─── Domain Mappers ───────────────────────────────────────────────────

function applyStoreAndShopify(state: DemoState, store: StoreRow | null, shopify: ShopifyStatus | null): void {
  const counts = shopify?.lastSyncSummary;
  const products = counts?.products ?? 0;
  const collections = counts?.collections ?? 0;
  const pages = counts?.pages ?? 0;
  const articles = counts?.articles ?? 0;

  const domain = (store?.url || shopify?.storeUrl || shopify?.shopDomain || '')
    .replace(/^https?:\/\//, '')
    .replace(/\/.*$/, '');

  state.store = {
    name: store?.name || shopify?.storeName || store?.workspaceName || 'Shopify Store',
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

function applyOnboarding(state: DemoState, snap: OnboardingSnapshot | null): void {
  if (!snap) return;
  const a = snap.answers;
  const p = snap.preferences;

  state.onboarding = {
    completed: Boolean(snap.completedAt),
    step: snap.currentStep || (snap.completedAt ? 5 : 1),
    completedAt: snap.completedAt ?? undefined,
    setup: {
      ...state.onboarding.setup,
      storeName: a.organizationName || a.brandName || state.store.name,
      brandName: a.brandName || a.organizationName || state.store.name,
      industries: a.industries ?? [],
      markets: mapMarketList(a.targetCountries),
      language: p.contentLanguage === 'fr' ? 'fr' : 'en',
      improveFirst: a.primaryGoal ? [a.primaryGoal] : ['search-snippets'],
      targetKeywords: a.targetKeywords ?? [],
      competitors: a.competitorDomains ?? [],
      customerQuestions: snap.trackedQuestions.map((q) => q.query),
      crawlerPolicy: state.onboarding.setup.crawlerPolicy,
    },
  };

  if (a.automationConsent) {
    state.permissions.mode = a.automationConsent === 'low_risk' ? 'autopilot' : 'analysis';
  }
  state.schedule.auditInterval = mapAuditInterval(snap.schedule.frequency);
  state.schedule.timezone = snap.schedule.timeZone || state.store.timezone || 'UTC';
}

function applyConnections(
  state: DemoState,
  integrations: IntegrationRecord[] | null,
  google: SearchConsoleStatus | null,
  ga4: AnalyticsStatus | null,
  psi: PageSpeedStatus | null,
): void {
  const byId = new Map(state.connections.map((c) => [c.id, { ...c }]));

  const mapIntStatus = (s: IntegrationRecord['status']): Connection['status'] => {
    if (s === 'Connected') return 'connected';
    if (s === 'Needs Attention') return 'failed';
    return 'skipped';
  };

  integrations?.forEach((rec) => {
    const id = rec.id === 'google_search_console' ? 'gsc' : rec.id === 'google_analytics' ? 'ga4' : rec.id === 'pagespeed' ? 'psi' : rec.id;
    const prev = byId.get(id);
    byId.set(id, {
      id,
      provider: mapConnectionProvider(rec.id, rec.name),
      status: mapIntStatus(rec.status),
      account: rec.detail !== 'No account connected' ? rec.detail : undefined,
      lastSync: rec.lastSynced !== 'Never synced' ? rec.lastSynced : undefined,
      error: rec.notice,
      builtIn: id === 'shopify' || id === 'psi',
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
      status: google.lastError ? 'failed' : google.connected ? 'connected' : 'skipped',
      account: google.googleEmail ?? undefined,
      property: google.siteUrl ?? undefined,
      lastSync: google.lastSyncedAt ?? undefined,
      error: google.lastError ?? undefined,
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
      status: ga4.lastError ? 'failed' : ga4.connected && ga4.scopeGranted ? 'connected' : ga4.connected ? 'expired' : 'skipped',
      account: ga4.googleEmail ?? undefined,
      property: ga4.propertyId ?? undefined,
      lastSync: ga4.lastSyncedAt ?? undefined,
      error: ga4.lastError ?? (!ga4.scopeGranted && ga4.connected ? 'Reconnect Google to grant Analytics scope.' : undefined),
      description: existing?.description ?? 'Traffic after the click, landing pages, and AI referral sessions.',
      dependentFeatures: ['AI referral traffic', 'Engagement and conversions'],
      availableProperties: ga4.propertyId ? [{ id: ga4.propertyId, label: ga4.propertyId }] : [],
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
              lcp: rep.field.lcp ? +(rep.field.lcp.p75 / 1000).toFixed(2) : 0,
              inp: rep.field.inp ? Math.round(rep.field.inp.p75) : 0,
              cls: rep.field.cls ? +rep.field.cls.p75.toFixed(3) : 0,
              sampleSize: 0,
              period: '28 days',
            }
          : null,
        lab: {
          lcp: rep.lab.lcpMs !== null ? +(rep.lab.lcpMs / 1000).toFixed(2) : 0,
          tbt: rep.lab.tbtMs !== null ? Math.round(rep.lab.tbtMs) : 0,
          cls: rep.lab.cls !== null ? +rep.lab.cls.toFixed(3) : 0,
          fcp: rep.lab.fcpMs !== null ? +(rep.lab.fcpMs / 1000).toFixed(2) : 0,
          speedIndex: rep.lab.speedIndexMs !== null ? +(rep.lab.speedIndexMs / 1000).toFixed(2) : 0,
          ttfb: rep.lab.serverResponseMs !== null ? Math.round(rep.lab.serverResponseMs) : 0,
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

function matchIssueId(f: FindingRow | PriorityIssue, uiSubArea: string, existing: IssueType[]): IssueType | undefined {
  const candidates = existing.filter((i) => i.subArea === uiSubArea);
  if (candidates.length === 1) return candidates[0];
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

function applyAuditAndFindings(
  state: DemoState,
  dash: DashboardData | null,
  analyses: AnalysisList | null,
  findingRows: FindingRow[] | null,
  fixHistory: FixHistoryPage | null,
): void {
  if (dash) {
    state.scoreHistory = dash.history.map((h): ScoreSnapshot => ({
      date: isoDate(h.runAt),
      overall: h.overall,
      seo: h.pillars.seo ?? null,
      content: h.pillars.content ?? null,
      speed: h.pillars.speed ?? null,
      ai: h.pillars['ai-discovery'] ?? null,
      issuesOpen: 0,
      issuesResolved: 0,
    }));

    const measuredKeys = new Set<string>();
    const areaMap = new Map(
      dash.areas.map((a) => {
        const subSlug = a.key.includes('/') ? a.key.split('/')[1] : a.key;
        return [BACKEND_SUBPILLAR_TO_UI[subSlug] ?? subSlug, a];
      }),
    );

    state.subAreas = state.subAreas.map((sa) => {
      const real = areaMap.get(sa.id);
      if (!real) return sa;
      const isMeasured = real.score !== null && real.status !== 'not-measured';
      if (isMeasured) measuredKeys.add(sa.id);
      return {
        ...sa,
        analyzed: Math.max(real.withIssues ?? 0, state.store.counts.products || 1),
        status: isMeasured ? 'measured' : 'not-measured',
        statusNote: isMeasured ? undefined : 'Not measured in the latest audit.',
      };
    });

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
        trigger: 'manual',
        urlsPlanned: state.store.counts.publicUrls,
        urlsCrawled: state.store.counts.publicUrls,
        phases: [],
        areasMeasured: idx === 0 ? measuredKeys.size : 0,
        areasTotal: state.subAreas.length,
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
            trigger: 'manual',
            urlsPlanned: state.store.counts.publicUrls,
            urlsCrawled: state.store.counts.publicUrls,
            phases: [],
            areasMeasured: measuredKeys.size,
            areasTotal: state.subAreas.length,
            notes: dash.overallScore.coverageNote ? [dash.overallScore.coverageNote] : [],
            scoresAfter: latestScoreSnapshot,
          },
        ];
      }
    }

    const rows = findingRows ?? [];
    const matchedResults = new Map<string, IssueResult>();

    for (const f of rows) {
      const uiSubArea = BACKEND_SUBPILLAR_TO_UI[f.subPillar] ?? f.subPillar;
      let def = matchIssueId(f, uiSubArea, state.issueTypes);
      if (!def) {
        const dynamicId = `backend-${f.id}`;
        def = {
          id: dynamicId,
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

      const open = f.status === 'open' || f.status === 'reviewed';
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
        lastAssessedAt: dash.history[dash.history.length - 1]?.runAt ?? new Date().toISOString(),
        severityOverride: mapSeverity(f.severity),
      });
    }

    state.results = state.issueTypes.map((t) => {
      const m = matchedResults.get(t.id);
      if (m) return m;
      const isMeasured = measuredKeys.has(t.subArea);
      return {
        issueId: t.id,
        status: isMeasured ? 'passed' : 'unknown',
        affectedIds: [],
        affectedCount: 0,
        observed: isMeasured ? `Checked on the latest audit: 0 ${t.unit} affected.` : 'Not assessed in this audit.',
        expected: t.why,
        evidence: [],
        findingStatus: 'resolved',
        fixAvailable: false,
        lastAssessedAt: isMeasured ? new Date().toISOString() : null,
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

function applyAiAndSearch(
  state: DemoState,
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
    state.aiSettings.indexNowPublished = Boolean(aiDiscovery.indexNow.indexNowKey);
  }
  if (indexNow) {
    state.aiSettings.indexNowKey = indexNow.key;
    state.aiSettings.indexNowPublished = Boolean(indexNow.key && indexNow.keyFileUrl);
  }
  if (agentFiles) {
    const llms = agentFiles.files.find((f) => f.path.includes('llms.txt'));
    const agents = agentFiles.files.find((f) => f.path.includes('agents.md'));
    state.aiSettings.llmsPublished = llms?.state === 'generated' || llms?.state === 'customised';
    state.aiSettings.agentsPublished = agents?.state === 'generated' || agents?.state === 'customised';
    if (agentFiles.checkedAt) state.aiSettings.llmsGeneratedAt = agentFiles.checkedAt;
  }

  const market: 'US' | 'CA' = state.store.country === 'CA' ? 'CA' : 'US';

  if (visibility && visibility.questions.length > 0) {
    const prompts: AiPrompt[] = visibility.questions.map((q) => {
      const obs = q.cells
        .filter((c) => c.latest !== null)
        .map((c) => ({
          id: `${q.queryId}-${c.engine}`,
          date: c.latest!.checkedAt,
          provider: mapEngineProvider(c.engine),
          model: c.latest!.model || c.engine,
          surface: 'API sample' as const,
          market,
          language: 'en' as const,
          brandMentioned: c.latest!.mentioned,
          citedUrls: [],
          competitors: c.latest!.competitors,
          excerpt: c.latest!.mentionContext || '',
          productsRecommended: [],
        }));
      const samples = q.cells.reduce((sum, c) => sum + c.samples, 0);
      const mentions = q.cells.reduce((sum, c) => sum + c.mentions, 0);
      return {
        id: String(q.queryId),
        question: q.query,
        brand: q.brandTerm,
        intent: 'Shopper question',
        market,
        language: 'en',
        frequency: 'Weekly',
        observations: obs,
        trend:
          samples > 0
            ? [{ date: isoDate(obs[0]?.date ?? new Date().toISOString()), mentionRate: Math.round((mentions / samples) * 100), citations: 0 }]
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
      intent: 'Shopper question',
      market,
      language: 'en',
      frequency: 'Weekly',
      observations: q.observations.map((o, idx) => ({
        id: `${q.id}-${idx}`,
        date: o.checkedAt,
        provider: 'ChatGPT' as const,
        model: o.model || 'gpt-4o-mini',
        surface: 'API sample' as const,
        market,
        language: 'en',
        brandMentioned: o.mentioned,
        citedUrls: [],
        competitors: [],
        excerpt: o.mentionContext || '',
        productsRecommended: [],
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
      addedAt: k.addedAt ?? new Date().toISOString(),
    }));
  }

  if (queries && queries.rows.length > 0) {
    state.queries = queries.rows.map((r) => ({
      query: r.query,
      clicks: r.clicks,
      impressions: r.impressions,
      position: r.position,
      previous: r.previousPosition ?? r.position,
      url: '/',
    }));
  }

  if (productFields && productFields.products.length > 0) {
    state.products = productFields.products.map((p): Product => ({
      id: p.id,
      handle: p.url ? p.url.split('/').pop() || p.id : p.id,
      title: p.title,
      description: p.description,
      type: p.productType,
      material: '',
      color: '',
      collectionIds: [],
      price: p.variants[0]?.price ? Number(p.variants[0].price) : 0,
      status: 'active',
      locale: 'en',
      category: p.category,
      attributes: { vendor: p.vendor },
      seoTitle: p.title,
      seoDescription: '',
      imageAlt: '',
      imageCount: p.images.length,
      gtin: p.variants[0]?.gtin || p.variants[0]?.barcode || undefined,
      inventory: p.variants.filter((v) => v.available).length,
      variants: p.variants.map((v) => ({
        id: v.id,
        title: v.title,
        price: v.price ? Number(v.price) : 0,
        sku: v.sku,
        available: v.available ? 1 : 0,
      })),
      metafields: {},
      updatedAt: new Date().toISOString(),
    }));
  }
}

function applyDrafts(state: DemoState, drafts: DraftSummary[] | null): void {
  if (!drafts) return;
  const blogDrafts = drafts.filter((d) => d.type === 'blog');
  if (blogDrafts.length > 0) {
    state.articles = blogDrafts.map((d) => ({
      id: d.id,
      handle: d.id,
      title: d.title || 'Untitled article',
      topic: 'product-guide',
      status: d.status === 'published' ? 'published' : 'draft',
      outline: [],
      body: '',
      seoTitle: d.title,
      seoDescription: '',
      locale: 'en',
      updatedAt: d.updatedAt,
      sources: [],
      wordCount: 0,
      keyword: d.keyword,
    }));
  }
}

// ─── Public Hydration Entry Point ─────────────────────────────────────

export async function hydrateLiveState(user: UserRow): Promise<DemoState> {
  const state = createEmptyLiveState(user);

  const [
    storeRes,
    shopifyRes,
    onboardingRes,
    dashRes,
    analysesRes,
    findingRowsRes,
    fixHistoryRes,
    integrationsRes,
    googleRes,
    ga4Res,
    psiRes,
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
  ] = await Promise.allSettled([
    api.get<StoreRow>('/stores/current'),
    fetchShopifyStatus(),
    fetchOnboarding(),
    fetchDashboardData(),
    fetchAnalyses(),
    fetchFindingRows(),
    fetchFixHistory({ status: 'all', page: 1 }),
    fetchIntegrations(),
    fetchGoogleStatus(),
    fetchAnalyticsStatus(),
    fetchPageSpeedStatus(),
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
  ]);

  applyStoreAndShopify(state, settled(storeRes), settled(shopifyRes));
  applyOnboarding(state, settled(onboardingRes));
  applyConnections(state, settled(integrationsRes), settled(googleRes), settled(ga4Res), settled(psiRes));
  applyAuditAndFindings(
    state,
    settled(dashRes),
    settled(analysesRes),
    settled(findingRowsRes),
    settled(fixHistoryRes),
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
    if (perf) {
      state.traffic = [
        {
          date: perf.endDate,
          search: perf.totals.sessions,
          referral: 0,
          aiReferral: 0,
          direct: 0,
          engagedSessions: perf.totals.engagedSessions,
          conversions: perf.totals.conversions,
          revenue: 0,
          organicClicks: 0,
          impressions: 0,
        },
      ];
    }
  } else {
    const gscStatus = settled(googleRes);
    if (gscStatus?.connected && gscStatus.siteUrl) {
      const perf = await fetchGooglePerformance(28).catch(() => null);
      if (perf) {
        state.traffic = [
          {
            date: perf.endDate,
            search: perf.totals.clicks,
            referral: 0,
            aiReferral: 0,
            direct: 0,
            engagedSessions: 0,
            conversions: 0,
            revenue: 0,
            organicClicks: perf.totals.clicks,
            impressions: perf.totals.impressions,
          },
        ];
      }
    }
  }

  void settled(notifRes);
  return state;
}

// ─── Outbound Mutation Synchronization ────────────────────────────────

export function syncActionToBackend(action: Action, nextState: DemoState, onRefresh: () => void): void {
  switch (action.type) {
    case 'START_SCAN': {
      void startAuditRun()
        .then((job) => waitForAuditRun(job.id))
        .then(() => onRefresh())
        .catch(() => {
          onRefresh();
        });
      break;
    }

    case 'ONBOARDING_COMPLETE': {
      const s = nextState.onboarding.setup;
      void saveOnboardingStep({
        step: 5,
        organizationName: s.storeName || nextState.store.name,
        brandName: s.brandName || nextState.store.name,
        industries: s.industries,
        targetCountries: s.markets,
        contentLanguage: s.language || 'en',
        primaryGoal: s.improveFirst[0] ?? 'search-snippets',
        targetKeywords: s.targetKeywords,
        competitorDomains: s.competitors,
        automationConsent: nextState.permissions.mode === 'autopilot' ? 'low_risk' : 'ask',
      })
        .then(() => completeOnboarding())
        .then(() => startAuditRun().catch(() => null))
        .then((job) => (job ? waitForAuditRun(job.id) : null))
        .then(() => onRefresh())
        .catch(() => {});
      break;
    }

    case 'KEYWORDS_TRACK': {
      if (action.keywords.length === 0) break;
      void trackKeywords(action.keywords, 'manual')
        .then(() => onRefresh())
        .catch(() => {});
      break;
    }

    case 'KEYWORDS_UNTRACK': {
      if (action.keywords.length === 0) break;
      void Promise.all(action.keywords.map((k) => untrackKeyword(k).catch(() => null)))
        .then(() => onRefresh())
        .catch(() => {});
      break;
    }

    case 'PROMPT_ADD': {
      void addPromptQuery(action.question, action.brand)
        .then(() => onRefresh())
        .catch(() => {});
      break;
    }

    case 'PROMPT_REMOVE': {
      const numId = Number(action.id);
      if (!Number.isNaN(numId)) {
        void deletePromptQuery(numId)
          .then(() => onRefresh())
          .catch(() => {});
      }
      break;
    }

    case 'PROMPT_RUN': {
      const numId = Number(action.id);
      if (!Number.isNaN(numId)) {
        const engines: EngineId[] = ['chatgpt', 'gemini', 'claude', 'perplexity'];
        void runPairs(engines.map((engine) => ({ queryId: numId, engine })))
          .then(() => onRefresh())
          .catch(() => {});
      }
      break;
    }

    case 'AI_GENERATE_INDEXNOW_KEY': {
      void saveIndexNowKey()
        .then(() => onRefresh())
        .catch(() => {});
      break;
    }

    case 'BOT_TEST': {
      const bot = action.crawler.split(' — ')[0];
      void runBotTest(bot, action.path)
        .then(() => onRefresh())
        .catch(() => {});
      break;
    }

    case 'RUN_SPEED_TEST': {
      void runPageSpeedMeasurement()
        .then(() => onRefresh())
        .catch(() => {});
      break;
    }

    case 'INSPECT_URLS': {
      void startIndexCheck()
        .catch(() => null)
        .then(() => runIndexBatch())
        .then(() => onRefresh())
        .catch(() => {});
      break;
    }

    case 'SYNC_SHOPIFY': {
      void syncShopifyStore()
        .then(() => onRefresh())
        .catch(() => {});
      break;
    }

    case 'DISCONNECT': {
      if (action.id === 'shopify') {
        void disconnectShopify().then(() => onRefresh()).catch(() => {});
      } else if (action.id === 'gsc' || action.id === 'ga4') {
        void disconnectGoogle().then(() => onRefresh()).catch(() => {});
      }
      break;
    }

    case 'UNDO': {
      const numId = Number(action.batchId);
      if (!Number.isNaN(numId)) {
        void revertFix(numId)
          .then(() => onRefresh())
          .catch(() => {});
      }
      break;
    }

    case 'AREA_SAVE': {
      const slug = UI_SUBAREA_TO_SETTINGS_SLUG[action.areaId];
      if (slug) {
        const values: Record<string, PageSettingValue> = {};
        for (const [k, f] of Object.entries(action.features)) {
          values[`${k}.on`] = Boolean(f.on);
        }
        void saveSubPillarSettings(slug, values).catch(() => {});
      }
      break;
    }

    default:
      break;
  }
}
