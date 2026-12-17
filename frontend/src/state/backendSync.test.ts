import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createEmptyLiveState, hydrateLiveState, backendActionFor, isLocalFormAction } from './backendSync';
import * as apiMod from '../lib/api';
import * as shopifyRepo from '../data/shopify.repository';
import * as onboardingRepo from '../data/onboarding.repository';
import * as dashRepo from '../data/dashboard/dashboard.repository';
import * as signalsRepo from '../data/dashboard/signals.repository';
import * as reportsRepo from '../data/reports.repository';
import * as findingsRepo from '../data/findings.repository';
import * as fixCenterRepo from '../data/fixCenter.repository';
import * as integrationsRepo from '../data/integrations.repository';
import * as googleRepo from '../data/google.repository';
import * as analyticsRepo from '../data/analytics.repository';
import * as psiRepo from '../data/pagespeed.repository';
import * as aiDiscRepo from '../data/aiDiscovery.repository';
import * as aiVisRepo from '../data/aiVisibility.repository';
import * as pubRepo from '../data/publishing.repository';
import * as covRepo from '../data/indexCoverage.repository';
import * as kwRepo from '../data/keywords.repository';
import * as studioRepo from '../data/contentStudio.repository';
import * as fieldsRepo from '../data/productFields.repository';
import * as notifRepo from '../data/notifications.repository';
import * as auditsRepo from '../data/audits.repository';

beforeEach(() => {
  vi.restoreAllMocks();
});

describe('backendSync', () => {
  it('createEmptyLiveState returns a clean unmeasured baseline with no Northline fixture data', () => {
    const empty = createEmptyLiveState();
    expect(empty.store.name).toBe('');
    expect(empty.products).toEqual([]);
    expect(empty.scans).toEqual([]);
    expect(empty.scoreHistory).toEqual([]);
    expect(empty.subAreas.every((a) => a.status === 'not-measured')).toBe(true);
    expect(empty.results.every((r) => r.status === 'unknown')).toBe(true);
  });

  it('hydrateLiveState maps real store, audit, finding, keyword, and AI visibility API responses', async () => {
    vi.spyOn(apiMod.api, 'get').mockResolvedValue({
      id: 7,
      workspaceName: 'Cedar & Loom',
      name: 'Cedar & Loom',
      url: 'https://cedarandloom.com',
      platform: 'shopify',
      industry: 'home',
      country: 'US',
      timezone: 'America/New_York',
      currency: 'USD',
      autoAnalysis: true,
      analysisFrequency: 'weekly',
      crawlScope: 'all',
      pageLimit: 500,
      includeBlog: true,
      includeCollections: true,
      respectRobots: true,
      shopifyProfile: null,
    });
    vi.spyOn(shopifyRepo, 'fetchShopifyStatus').mockResolvedValue({
      configured: true,
      status: 'connected',
      shopDomain: 'cedar-loom.myshopify.com',
      storeName: 'Cedar & Loom',
      storeUrl: 'https://cedarandloom.com',
      installedAt: '2026-01-01T00:00:00.000Z',
      lastSyncedAt: '2026-02-01T00:00:00.000Z',
      lastSyncError: null,
      lastSyncSummary: {
        products: 42,
        collections: 5,
        pages: 4,
        articles: 3,
        policies: 2,
        truncated: [],
        unavailable: [],
        warnings: [],
        syncedAt: '2026-02-01T00:00:00.000Z',
      },
      scopes: ['read_products'],
    });
    vi.spyOn(onboardingRepo, 'fetchOnboarding').mockResolvedValue({
      connected: true,
      currentStep: 5,
      progress: [],
      startedAt: '2026-01-01T00:00:00.000Z',
      deferredAt: null,
      completedAt: '2026-01-02T00:00:00.000Z',
      answers: {
        organizationName: 'Cedar & Loom',
        brandName: 'Cedar & Loom',
        primaryDomain: 'cedarandloom.com',
        industries: ['home-furniture'],
        sellsDescription: null,
        businessModels: ['d2c'],
        catalogShape: null,
        targetCountries: ['US'],
        targetLanguages: ['en'],
        primaryMarket: 'US',
        targetKeywords: ['linen throw'],
        brandedTerms: ['Cedar & Loom'],
        competitorDomains: ['rival.example'],
        primaryGoal: 'search-snippets',
        priorityPillars: ['seo'],
        automationConsent: 'ask',
        alertFrequency: 'weekly',
      },
      preferences: {
        contentLanguage: 'en',
        priorityResources: [],
        protectedPaths: [],
        preferredScanHour: 3,
      },
      capabilities: [],
      schedule: { enabled: true, frequency: 'weekly', preferredHour: 3, timeZone: 'America/New_York', nextScanAt: '2026-01-09T08:00:00.000Z', lastAnalyzedAt: null },
      trackedQuestions: [{ id: 1, query: 'Best linen throws', active: true }],
      firstAuditAt: '2026-01-02T00:00:00.000Z',
      detection: { available: true, unavailableReason: null, shop: null },
      options: { industries: [], businessModels: [], catalogShapes: [], primaryGoals: [], pillars: [], alertFrequencies: [], analysisFrequencies: [] },
    });
    vi.spyOn(dashRepo, 'fetchDashboardData').mockResolvedValue({
      overallScore: { score: 78, status: 'good', statusLabel: 'Good', trend: 'up', trendValue: 4, measured: true, coverageNote: null },
      pillars: [
        { key: 'seo', label: 'SEO', score: 82, status: 'good', statusLabel: 'Good', description: '', icon: '', checksTotal: 10, checksPassed: 8, subPillars: [], openIssues: 1 },
      ],
      areas: [
        { key: 'seo/title-tags', pillar: 'seo', pillarLabel: 'SEO', label: 'Meta title', score: 80, status: 'good', statusLabel: 'Good', withIssues: 2, openIssues: 1, route: '/seo/title-tags' },
      ],
      priorityIssues: [],
      history: [{ id: 101, runAt: '2026-02-01T00:00:00.000Z', overall: 78, pillars: { seo: 82 }, areasMeasured: 1 }],
    } as never);
    vi.spyOn(reportsRepo, 'fetchAnalyses').mockResolvedValue({ items: [{ id: 101, runAt: '2026-02-01T00:00:00.000Z', overallScore: 78, issues: 1, critical: 0 }], total: 1 });
    vi.spyOn(findingsRepo, 'fetchFindingRows').mockResolvedValue([
      {
        id: 55,
        auditId: 101,
        pillar: 'seo',
        subPillar: 'title-tags',
        title: 'Title tags too long on 2 products',
        severity: 'medium',
        status: 'open',
        resolutionType: null,
        affectedCount: 2,
        affectedLabel: 'products',
        scoreLift: 3,
        problem: '2 product titles exceed 60 characters.',
        why: 'Long titles truncate in search.',
        recommendation: 'Shorten product titles.',
        evidence: ['/products/linen-throw'],
        evidenceRows: [],
        statusChangedAt: null,
      },
    ]);
    vi.spyOn(fixCenterRepo, 'fetchFixHistory').mockResolvedValue({ items: [], pagination: { page: 1, limit: 10, total: 0, totalPages: 0 } });
    vi.spyOn(findingsRepo, 'fetchFixVerdicts').mockResolvedValue({ byFinding: new Map([[55, { findingId: 55, subPillar: 'title-tags', fixability: 'ai', reason: 'ok', field: 'seo.title' }]]), fields: [{ subPillar: 'title-tags', field: 'seo.title', label: 'SEO title', minLength: 30, maxLength: 60, generator: 'ai' }] });
    vi.spyOn(integrationsRepo, 'fetchIntegrations').mockResolvedValue([]);
    vi.spyOn(googleRepo, 'fetchGoogleStatus').mockResolvedValue({ configured: true, connected: false, googleEmail: null, siteUrl: null, lastSyncedAt: null, lastError: null });
    vi.spyOn(analyticsRepo, 'fetchAnalyticsStatus').mockResolvedValue({ configured: true, connected: false, scopeGranted: false, googleEmail: null, propertyId: null, lastSyncedAt: null, lastError: null });
    vi.spyOn(psiRepo, 'fetchPageSpeedStatus').mockResolvedValue({ keyed: true, storefrontUrl: 'https://cedarandloom.com', reports: [], lastMeasuredAt: null, lastError: null });
    vi.spyOn(aiDiscRepo, 'fetchAiDiscoverySettings').mockResolvedValue({
      indexNow: { indexNowKey: 'abc123', indexNowKeySetAt: null },
      promptTracking: { queries: [], maxQueries: 25, minSamples: 5, healthyRate: 0.5, aiConfigured: true, model: 'gpt-4o-mini' },
    });
    vi.spyOn(aiVisRepo, 'fetchVisibility').mockResolvedValue({
      days: 90,
      granularity: 'day',
      engines: [],
      questions: [],
      history: [],
      overall: { samples: 0, mentions: 0, rate: null, provisional: true },
      competitors: [],
      caps: { batchSize: 10, callsPerAnalysis: 10, callsPerRound: 10, maxQuestions: 25 },
      minSamples: 5,
      healthyRate: 0.5,
      criticalRate: 0.1,
    });
    vi.spyOn(pubRepo, 'fetchIndexNow').mockResolvedValue({
      key: 'abc123',
      keySetAt: null,
      keyFileUrl: 'https://cedarandloom.com/abc123.txt',
      storefront: null,
      storefrontProblem: null,
      settings: { autoSubmit: false, baselineAt: null, retryNotBefore: null },
      waiting: false,
      log: [],
      maxSelectedUrls: 100,
    });
    vi.spyOn(pubRepo, 'fetchAgentFileStatus').mockResolvedValue({ checkedAt: '2026-02-01T00:00:00.000Z', shopDomain: 'cedar-loom.myshopify.com', files: [] });
    vi.spyOn(covRepo, 'fetchIndexCoverage').mockResolvedValue({
      connection: { connected: false, siteUrl: null },
      quota: { used: 0, limit: 2000 },
      check: null,
      results: { items: [], total: 0, page: 1, pageSize: 20 },
    });
    vi.spyOn(kwRepo, 'fetchTracked').mockResolvedValue({
      console: { state: 'ready', siteUrl: null, startDate: null, endDate: null, message: null },
      keywords: [{ keyword: 'linen throw', addedAt: '2026-01-10T00:00:00.000Z', source: 'manual', current: null, previousPosition: null, history: [] }],
      suggestions: [],
      limit: 50,
      aiConfigured: true,
    });
    vi.spyOn(kwRepo, 'fetchQueries').mockResolvedValue({
      console: { state: 'not_connected', siteUrl: null, startDate: null, endDate: null, message: null },
      rows: [],
      truncated: false,
      thresholds: { minImpressions: 10, lowCtrMinImpressions: 50 },
    });
    vi.spyOn(studioRepo, 'fetchDrafts').mockResolvedValue([]);
    vi.spyOn(fieldsRepo, 'fetchProductFields').mockResolvedValue({ currency: 'PKR', products: [{ id: '11', title: 'Linen throw', handle: 'linen-throw', url: 'https://cedarandloom.com/products/linen-throw', adminUrl: 'https://cedar-loom.myshopify.com/admin/products/11', vendor: 'Cedar', productType: 'Throws', category: 'Home', description: 'Soft.', images: ['https://cdn.example/a.jpg'], seoTitle: 'Linen throw | Cedar & Loom', seoDescription: 'A soft linen throw.', imageAlt: 'A grey linen throw', updatedAt: '2026-02-03T04:05:06Z', variants: [{ id: '1', title: '', sku: 'S', barcode: '', gtin: '', price: '615.00', available: true, options: '' }], variantsCut: false, missing: [] }, { id: '12', title: 'Linen throw', adminUrl: 'https://cedar-loom.myshopify.com/admin/products/12', vendor: 'Cedar', productType: 'Throws', category: 'Home', description: 'Soft.', images: ['https://cdn.example/a.jpg'], variants: [{ id: '1', title: '', sku: 'S', barcode: '', gtin: '', price: '615.00', available: true, options: '' }], variantsCut: false, missing: [], handle: 'bare-mug', url: null, seoTitle: '', seoDescription: '', imageAlt: '', updatedAt: null }], skipped: 0, nextCursor: null });
    vi.spyOn(notifRepo, 'fetchNotifications').mockResolvedValue({ items: [], unreadCount: 0, total: 0, matching: 0 });
    // The server's own readings for the Dashboard's outcome tiles: one real, one with the reason there is none.
    vi.spyOn(signalsRepo, 'fetchDashboardSignals').mockResolvedValue({
      searchTraffic: { status: 'ready', data: { siteUrl: 'sc-domain:cedarandloom.com', days: 28, startDate: '2026-01-01', endDate: '2026-01-28', clicks: 412, previousClicks: 380, changePercent: 8.4, daily: [] } },
      mobileSpeed: { status: 'unavailable', reason: 'not_measured', message: 'Run a PageSpeed test to measure mobile speed.' },
      aiMentions: { status: 'unavailable', reason: 'no_queries', message: 'Add the questions your shoppers ask to start measuring.' },
      aiReferrals: { status: 'unavailable', reason: 'no_property', message: 'Choose which Analytics property this store reports on.' },
      approvals: { status: 'ready', data: { total: 0, areas: [] } },
    });

    const live = await hydrateLiveState({
      id: 1,
      fullName: 'Dana',
      email: 'dana@cedarandloom.com',
      jobTitle: 'Founder',
      role: 'owner',
      createdAt: '2026-01-01T00:00:00.000Z',
      notifyAnalysisComplete: true,
      notifyCriticalIssues: true,
      notifyScoreChanges: true,
      notifyWeeklySummary: true,
      notifyIntegrationAlerts: true,
      notifyProductUpdates: false,
      density: 'Comfortable',
      reduceMotion: false,
    });

    expect(live.store.name).toBe('Cedar & Loom');
    expect(live.store.myshopifyDomain).toBe('cedar-loom.myshopify.com');
    expect(live.store.counts.products).toBe(42);
    // The shop's own currency, and each product exactly as Shopify holds it: its handle, meta fields, alt text and update time.
    expect(live.store.currency).toBe('PKR');
    const [full, bare] = live.products;
    expect(full).toMatchObject({ handle: 'linen-throw', seoTitle: 'Linen throw | Cedar & Loom', seoDescription: 'A soft linen throw.', imageAlt: 'A grey linen throw', updatedAt: '2026-02-03T04:05:06Z', onlineStoreUrl: 'https://cedarandloom.com/products/linen-throw' });
    // Nothing set in Shopify stays empty (no copy of the title, no page-load time) and a product off the Online Store has no storefront address.
    expect(bare).toMatchObject({ handle: 'bare-mug', seoTitle: '', seoDescription: '', imageAlt: '', updatedAt: '', onlineStoreUrl: null });
    expect(live.onboarding.completed).toBe(true);
    // The first audit is the server's word (firstAuditAt), not anything the page did.
    expect(live.onboarding.audit).toEqual({ firstAuditAt: '2026-01-02T00:00:00.000Z', running: false, stage: null });
    expect(live.trackedKeywords.map((k) => k.keyword)).toEqual(['linen throw']);
    expect(live.aiSettings.indexNowKey).toBe('abc123');
    // A saved key proves nothing about the key file: it is only "published" after a real check of the storefront.
    expect(live.aiSettings.indexNowPublished).toBe(false);
    expect(live.aiSettings.indexNowCheck).toBeNull();
    // The Dashboard's Google outcome tiles carry the server's readings as they came, a real number or the reason there is none.
    expect(live.dashboardSignals?.searchTraffic).toMatchObject({ status: 'ready', data: { clicks: 412 } });
    expect(live.dashboardSignals?.aiReferrals).toMatchObject({ status: 'unavailable', reason: 'no_property' });
    // Whether scheduled audits run, and when the next one starts, is the server's answer, not a date the page works out.
    expect(live.schedule.enabled).toBe(true);
    expect(live.schedule.nextScanAt).toBe('2026-01-09T08:00:00.000Z');
    expect(live.scans).toHaveLength(1);
    const titleIssue = live.results.find((r) => r.issueId === 'title-long');
    expect(titleIssue?.status).toBe('open');
    expect(titleIssue?.affectedCount).toBe(2);
    // A Fix is offered because the server said it can write this finding, and only for the findings it said so about.
    expect(titleIssue?.fixAvailable).toBe(true);
    expect(titleIssue?.liveFix?.findingIds).toEqual([55]);
    expect(live.results.filter((r) => r.fixAvailable).map((r) => r.issueId)).toEqual(['title-long']);
    // The issue reads as this audit found it, not as the page's built-in description of a typical case.
    const titleDef = live.issueTypes.find((i) => i.id === 'title-long');
    expect(titleDef?.title).toBe('Title tags too long on 2 products');
    expect(titleDef?.summary).toBe('2 product titles exceed 60 characters.');
    expect(titleDef?.why).toBe('Long titles truncate in search.');
    expect(titleDef?.recommendation).toBe('Shorten product titles.');
  });

  it('backendActionFor maps START_SCAN and KEYWORDS_TRACK to real repositories and reports the server outcome', async () => {
    const job = { id: 99, storeId: 7, type: 'audit', status: 'succeeded', progress: 100, stage: null, error: null, auditId: 101, startedAt: null, finishedAt: null, createdAt: '' } as const;
    const startAuditSpy = vi.spyOn(auditsRepo, 'startAuditRun').mockResolvedValue(job);
    vi.spyOn(auditsRepo, 'waitForAuditRun').mockResolvedValue(job);
    const trackSpy = vi.spyOn(kwRepo, 'trackKeywords').mockResolvedValue({});
    const state = createEmptyLiveState();

    const scan = backendActionFor({ type: 'START_SCAN', trigger: 'manual' }, () => state);
    const track = backendActionFor({ type: 'KEYWORDS_TRACK', keywords: ['linen bedding'] }, () => state);
    expect(startAuditSpy).not.toHaveBeenCalled(); // building the operation does not run it
    expect(await scan?.run()).toMatch(/Audit finished/);
    expect(await track?.run()).toBe('1 keyword added to the rank tracker');
    expect(startAuditSpy).toHaveBeenCalledTimes(1);
    expect(trackSpy).toHaveBeenCalledWith(['linen bedding'], 'manual');
  });

  it('a failed audit job is a failure, not a success message', async () => {
    const failed = { id: 5, storeId: 7, type: 'audit', status: 'failed', progress: 10, stage: null, error: 'Shopify refused the request', auditId: null, startedAt: null, finishedAt: null, createdAt: '' } as const;
    vi.spyOn(auditsRepo, 'startAuditRun').mockResolvedValue(failed);
    vi.spyOn(auditsRepo, 'waitForAuditRun').mockResolvedValue(failed);
    await expect(backendActionFor({ type: 'START_SCAN', trigger: 'manual' }, () => createEmptyLiveState())?.run()).rejects.toThrow('Shopify refused the request');
  });

  it('actions with no server operation return null, so a connected store refuses them', () => {
    const state = createEmptyLiveState();
    const noServer: Parameters<typeof backendActionFor>[0][] = [
      { type: 'RESOURCE_SAVE', resourceType: 'product', id: 'p1', patch: { title: 'x' } },
      { type: 'ARTICLE_PUBLISH', ids: ['a1'] },
      { type: 'CONNECT', id: 'clarity', propertyId: 'x' },
      { type: 'CONFIRM_PLAN' },
      { type: 'AREA_SAVE', areaId: 'title-tags', features: {} },
      { type: 'DISCONNECT', id: 'clarity' },
      { type: 'PROMPT_RUN', id: 'not-a-number' },
    ];
    for (const action of noServer) expect(backendActionFor(action, () => state)).toBeNull();
  });

  it('only form-field edits are applied in the browser for a connected store', () => {
    expect(isLocalFormAction({ type: 'SETUP_SET', patch: {} })).toBe(true);
    expect(isLocalFormAction({ type: 'RESOURCE_SAVE', resourceType: 'product', id: 'p1', patch: {} })).toBe(false);
    expect(isLocalFormAction({ type: 'CONNECT', id: 'gsc', propertyId: '' })).toBe(false);
  });
});
