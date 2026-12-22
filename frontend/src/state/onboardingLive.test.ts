import { beforeEach, describe, expect, it, vi } from 'vitest';
import { backendActionFor, createEmptyLiveState, clearOnboardingSuggestionsCache, hydrateLiveStateDetailed } from './backendSync';
import { buildStepPayloads, industryLabel, pillarFor } from './onboardingMapping';
import type { StoreState, GuidedSetup } from './types';
import * as apiMod from '../lib/api';
import * as onboardingRepo from '../data/onboarding.repository';
import * as auditsRepo from '../data/audits.repository';
import * as kwRepo from '../data/keywords.repository';

beforeEach(() => {
  vi.restoreAllMocks();
  clearOnboardingSuggestionsCache();
});

const job = { id: 9, storeId: 1, type: 'audit', status: 'queued', progress: 0, stage: null, error: null, auditId: null, startedAt: null, finishedAt: null, createdAt: '' } as const;

/** A merchant who has answered every question on the screen the way a connected store holds them. */
function answered(patch: Partial<GuidedSetup> = {}): StoreState {
  const state = createEmptyLiveState();
  state.store.name = 'Cedar & Loom';
  state.onboarding.setup = {
    ...state.onboarding.setup,
    storeName: 'Cedar & Loom',
    brandName: 'Cedar & Loom',
    industries: ['Home & furniture'],
    markets: ['United States'],
    language: 'en',
    improveFirst: ['seo', 'ai-discovery'],
    targetKeywords: ['linen throw'],
    competitors: ['rival.example'],
    automationConsent: 'ask',
    ...patch,
  };
  return state;
}

describe('buildStepPayloads', () => {
  it('sends steps 1, 2, 3 and 5 with only the keys and values the strict schema accepts', () => {
    const payloads = buildStepPayloads({ setup: answered().onboarding.setup, shopName: 'Cedar & Loom' });
    expect(payloads).toEqual([
      { step: 1, organizationName: 'Cedar & Loom', targetCountries: ['United States'] },
      { step: 2, brandName: 'Cedar & Loom', industries: ['Home & furniture'], contentLanguage: 'en' },
      { step: 3, priorityPillars: ['seo', 'ai-discovery'], targetKeywords: ['linen throw'], competitorDomains: ['rival.example'] },
      { step: 5, automationConsent: 'ask' },
    ]);
    const allowed = new Set(['step', 'organizationName', 'brandName', 'contentLanguage', 'industries', 'targetCountries', 'priorityPillars', 'targetKeywords', 'competitorDomains', 'automationConsent']);
    for (const payload of payloads) for (const key of Object.keys(payload)) expect(allowed.has(key)).toBe(true);
    expect(payloads.some((p) => 'primaryGoal' in p)).toBe(false);
  });

  it('turns the screen\'s slugs, goals and country codes into the server vocabulary', () => {
    const setup = answered({ industries: ['home-furniture'], improveFirst: ['search-snippets', 'blog', 'store-performance', 'ai-discovery'], markets: ['US', 'CA'] }).onboarding.setup;
    const [one, two, three] = buildStepPayloads({ setup, shopName: '' });
    expect(one.targetCountries).toEqual(['United States', 'Canada']);
    expect(two.industries).toEqual(['Home & furniture']);
    expect(three.priorityPillars).toEqual(['seo', 'content', 'speed', 'ai-discovery']);
    expect(industryLabel('not-an-industry')).toBeNull();
    expect(pillarFor('nonsense')).toBeNull();
  });

  it('refuses, in the merchant\'s words, what the server would refuse', () => {
    const build = (patch: Partial<GuidedSetup>) => () => buildStepPayloads({ setup: answered(patch).onboarding.setup, shopName: 'Cedar & Loom' });
    expect(build({ industries: ['Underwater basket weaving'] })).toThrow('Choose an industry from the list.');
    expect(build({ improveFirst: [] })).toThrow('Choose at least one area to improve first.');
    expect(build({ markets: [] })).toThrow('Choose at least one market');
    expect(build({ language: '' })).toThrow('Choose the language');
    expect(build({ automationConsent: '' })).toThrow('Choose how changes to your store are approved.');
    expect(build({ targetKeywords: Array.from({ length: 11 }, (_, i) => `keyword ${i}`) })).toThrow('at most 10 keywords');
    expect(build({ competitors: ['a.com', 'b.com', 'c.com', 'd.com', 'e.com', 'f.com'] })).toThrow('at most 5 competitors');
  });
});

describe('ONBOARDING_COMPLETE for a connected store', () => {
  it('saves the steps in order, completes setup, then starts (without waiting for) the first audit', async () => {
    const calls: string[] = [];
    const save = vi.spyOn(onboardingRepo, 'saveOnboardingStep').mockImplementation(async (payload) => { calls.push(`step ${payload.step}`); return {} as never; });
    vi.spyOn(onboardingRepo, 'completeOnboarding').mockImplementation(async () => { calls.push('complete'); return {} as never; });
    vi.spyOn(kwRepo, 'trackKeywords').mockImplementation(async () => { calls.push('track'); return {}; });
    vi.spyOn(auditsRepo, 'startAuditRun').mockImplementation(async () => { calls.push('audit'); return job; });
    const wait = vi.spyOn(auditsRepo, 'waitForAuditRun');

    const op = backendActionFor({ type: 'ONBOARDING_COMPLETE' }, () => answered());
    expect(calls).toEqual([]); // building the operation sends nothing
    const message = await op?.run();

    expect(calls).toEqual(['step 1', 'step 2', 'step 3', 'step 5', 'complete', 'track', 'audit']);
    expect(save.mock.calls[2][0]).toEqual({ step: 3, priorityPillars: ['seo', 'ai-discovery'], targetKeywords: ['linen throw'], competitorDomains: ['rival.example'] });
    expect(wait).not.toHaveBeenCalled();
    expect(message).toMatch(/Setup saved\. Your first audit has started/);
    expect(message).not.toMatch(/has run|finished/);
  });

  it('does not start a second "first" audit for a store that already has one', async () => {
    vi.spyOn(onboardingRepo, 'saveOnboardingStep').mockResolvedValue({} as never);
    const complete = vi.spyOn(onboardingRepo, 'completeOnboarding').mockResolvedValue({} as never);
    vi.spyOn(kwRepo, 'trackKeywords').mockResolvedValue({});
    const audit = vi.spyOn(auditsRepo, 'startAuditRun').mockResolvedValue(job);
    const state = answered();
    state.onboarding.audit = { firstAuditAt: '2026-12-14T10:40:17.000Z', running: false, stage: null };
    const message = await backendActionFor({ type: 'ONBOARDING_COMPLETE' }, () => state)?.run();
    expect(complete).toHaveBeenCalledTimes(1);
    expect(audit).not.toHaveBeenCalled();
    expect(message).toMatch(/Setup saved/);
  });

  it('counts an audit that is already running as the first audit, not as a failure', async () => {
    vi.spyOn(onboardingRepo, 'saveOnboardingStep').mockResolvedValue({} as never);
    vi.spyOn(onboardingRepo, 'completeOnboarding').mockResolvedValue({} as never);
    vi.spyOn(kwRepo, 'trackKeywords').mockResolvedValue({});
    vi.spyOn(auditsRepo, 'startAuditRun').mockRejectedValue(new apiMod.ApiError('An audit run is already in progress for this store', 409, 'AUDIT_RUN_IN_PROGRESS'));
    const message = await backendActionFor({ type: 'ONBOARDING_COMPLETE' }, () => answered())?.run();
    expect(message).toMatch(/already running/);
  });

  it('rejects, and does not complete setup, when the server refuses a step', async () => {
    vi.spyOn(onboardingRepo, 'saveOnboardingStep').mockImplementation(async (payload) => {
      if (payload.step === 3) throw new Error('Priority pillars are not valid');
      return {} as never;
    });
    const complete = vi.spyOn(onboardingRepo, 'completeOnboarding').mockResolvedValue({} as never);
    const audit = vi.spyOn(auditsRepo, 'startAuditRun').mockResolvedValue(job);
    await expect(backendActionFor({ type: 'ONBOARDING_COMPLETE' }, () => answered())?.run()).rejects.toThrow('Priority pillars are not valid');
    expect(complete).not.toHaveBeenCalled();
    expect(audit).not.toHaveBeenCalled();
  });

  it('rejects before sending anything when an answer is missing', async () => {
    const save = vi.spyOn(onboardingRepo, 'saveOnboardingStep').mockResolvedValue({} as never);
    await expect(backendActionFor({ type: 'ONBOARDING_COMPLETE' }, () => answered({ automationConsent: '' }))?.run()).rejects.toThrow('Choose how changes to your store are approved.');
    expect(save).not.toHaveBeenCalled();
  });

  it('says so when setup is saved but the first audit could not be started', async () => {
    vi.spyOn(onboardingRepo, 'saveOnboardingStep').mockResolvedValue({} as never);
    const complete = vi.spyOn(onboardingRepo, 'completeOnboarding').mockResolvedValue({} as never);
    vi.spyOn(kwRepo, 'trackKeywords').mockResolvedValue({});
    vi.spyOn(auditsRepo, 'startAuditRun').mockRejectedValue(new Error('An audit is already running.'));
    await expect(backendActionFor({ type: 'ONBOARDING_COMPLETE' }, () => answered())?.run()).rejects.toThrow('Your setup is saved, but the first audit could not be started: An audit is already running. Start it from the dashboard.');
    expect(complete).toHaveBeenCalledTimes(1);
  });

  it('reports keywords that could not be tracked instead of claiming they were', async () => {
    vi.spyOn(onboardingRepo, 'saveOnboardingStep').mockResolvedValue({} as never);
    vi.spyOn(onboardingRepo, 'completeOnboarding').mockResolvedValue({} as never);
    vi.spyOn(kwRepo, 'trackKeywords').mockRejectedValue(new Error('limit'));
    vi.spyOn(auditsRepo, 'startAuditRun').mockResolvedValue(job);
    expect(await backendActionFor({ type: 'ONBOARDING_COMPLETE' }, () => answered())?.run()).toMatch(/keywords could not be added to the rank tracker/);
  });
});

describe('ONBOARDING_SAVE for a finished setup', () => {
  it('saves the changed answers through the step endpoint without completing again or starting an audit', async () => {
    const save = vi.spyOn(onboardingRepo, 'saveOnboardingStep').mockResolvedValue({} as never);
    const complete = vi.spyOn(onboardingRepo, 'completeOnboarding').mockResolvedValue({} as never);
    const audit = vi.spyOn(auditsRepo, 'startAuditRun').mockResolvedValue(job);
    expect(await backendActionFor({ type: 'ONBOARDING_SAVE' }, () => answered())?.run()).toBe('Your answers are saved.');
    expect(save.mock.calls.map(([p]) => p.step)).toEqual([1, 2, 3, 5]);
    expect(complete).not.toHaveBeenCalled();
    expect(audit).not.toHaveBeenCalled();
  });

  it('rejects when the server refuses', async () => {
    vi.spyOn(onboardingRepo, 'saveOnboardingStep').mockRejectedValue(new Error('Enter a valid storefront address'));
    await expect(backendActionFor({ type: 'ONBOARDING_SAVE' }, () => answered())?.run()).rejects.toThrow('Enter a valid storefront address');
  });
});

describe('hydrating setup answers for a connected store', () => {
  const snapshot = (over: Partial<onboardingRepo.OnboardingSnapshot['answers']> = {}, completedAt: string | null = null): onboardingRepo.OnboardingSnapshot => ({
    connected: true, currentStep: 1, progress: [], startedAt: null, deferredAt: null, completedAt,
    answers: { organizationName: null, brandName: null, primaryDomain: null, industries: [], sellsDescription: null, businessModels: [], catalogShape: null, targetCountries: [], targetLanguages: [], primaryMarket: null, targetKeywords: [], brandedTerms: [], competitorDomains: [], primaryGoal: null, priorityPillars: [], automationConsent: null, alertFrequency: null, ...over },
    preferences: { contentLanguage: null, priorityResources: [], protectedPaths: [], preferredScanHour: null },
    capabilities: [], schedule: { enabled: false, frequency: 'weekly', preferredHour: null, timeZone: null, nextScanAt: null, lastAnalyzedAt: null },
    trackedQuestions: [], firstAuditAt: null,
    detection: { available: false, unavailableReason: 'Shopify did not answer', shop: null },
    options: { industries: ['Apparel & fashion', 'Home & furniture', 'Other'], businessModels: [], catalogShapes: [], primaryGoals: [], pillars: [], alertFrequencies: [], analysisFrequencies: [] },
  });
  const user = { id: 42, fullName: 'T', email: 't@store.test' } as never;

  it('shows no fixture answers: an unanswered setup stays empty and the unavailable suggestions say why', async () => {
    vi.spyOn(apiMod.api, 'get').mockRejectedValue(new apiMod.ApiError('none', 404, 'NOT_FOUND'));
    vi.spyOn(onboardingRepo, 'fetchOnboarding').mockResolvedValue(snapshot());
    vi.spyOn(onboardingRepo, 'fetchOnboardingSuggestions').mockResolvedValue({
      available: false, unavailableReason: 'Shopify is not reachable', industry: null, catalogShape: null, keywords: [], questions: [], brandedTerms: [], languages: null, detectedCountry: null,
      catalogue: { productTotal: null, collectionCount: 0, sampledProducts: 0 }, content: { publishedProducts: null, publishedCollections: null, pages: null, articles: null }, resources: { products: [], collections: [] },
    });
    const { state } = await hydrateLiveStateDetailed(user);
    const s = state.onboarding.setup;
    expect(s.industries).toEqual([]);
    expect(s.markets).toEqual([]);
    expect(s.language).toBe('');
    expect(s.improveFirst).toEqual([]);
    expect(s.targetKeywords).toEqual([]);
    expect(s.competitors).toEqual([]);
    expect(s.automationConsent).toBe('');
    expect(JSON.stringify(state.onboarding)).not.toMatch(/Northline|oakandlinen|\.test/);
    expect(state.onboarding.live?.detection).toEqual({ available: false, reason: 'Shopify did not answer' });
    expect(state.onboarding.live?.suggestions).toMatchObject({ available: false, reason: 'Shopify is not reachable', keywords: [], industry: null, languages: null });
    expect(state.onboarding.live?.industryOptions).toContain('Home & furniture');
  });

  it('keeps what the merchant saved, as the server stored it, and the real suggestions beside it', async () => {
    vi.spyOn(apiMod.api, 'get').mockRejectedValue(new apiMod.ApiError('none', 404, 'NOT_FOUND'));
    vi.spyOn(onboardingRepo, 'fetchOnboarding').mockResolvedValue({
      ...snapshot({ organizationName: 'Cedar & Loom', industries: ['Home & furniture'], targetCountries: ['Canada', 'US'], priorityPillars: ['content', 'speed'], automationConsent: 'none', targetKeywords: ['linen throw'] }),
      preferences: { contentLanguage: 'fr-CA', priorityResources: [], protectedPaths: [], preferredScanHour: null },
    });
    vi.spyOn(onboardingRepo, 'fetchOnboardingSuggestions').mockResolvedValue({
      available: true, unavailableReason: null, industry: { value: 'Home & furniture', confidence: 'high', basis: 'Your collections mention sofas.' }, catalogShape: null,
      keywords: [{ value: 'linen sofa', source: 'Collection: Sofas' }], questions: [], brandedTerms: [], languages: [{ locale: 'fr-CA', name: 'French', primary: true, published: true }], detectedCountry: 'Canada',
      catalogue: { productTotal: null, collectionCount: 1, sampledProducts: 0 }, content: { publishedProducts: null, publishedCollections: null, pages: null, articles: null }, resources: { products: [], collections: [] },
    });
    const { state } = await hydrateLiveStateDetailed(user);
    const s = state.onboarding.setup;
    expect(s.industries).toEqual(['Home & furniture']);
    expect(s.markets).toEqual(['Canada', 'United States']);
    expect(s.language).toBe('fr-CA');
    expect(s.improveFirst).toEqual(['content', 'speed']);
    expect(s.automationConsent).toBe('none');
    expect(state.onboarding.live?.suggestions?.keywords).toEqual([{ value: 'linen sofa', source: 'Collection: Sofas' }]);
    expect(state.onboarding.live?.suggestions?.industry?.value).toBe('Home & furniture');
  });

  it('does not ask for suggestions once setup is finished', async () => {
    vi.spyOn(apiMod.api, 'get').mockRejectedValue(new apiMod.ApiError('none', 404, 'NOT_FOUND'));
    vi.spyOn(onboardingRepo, 'fetchOnboarding').mockResolvedValue(snapshot({}, '2026-01-02T00:00:00.000Z'));
    const suggestions = vi.spyOn(onboardingRepo, 'fetchOnboardingSuggestions');
    const { state } = await hydrateLiveStateDetailed(user);
    expect(suggestions).not.toHaveBeenCalled();
    expect(state.onboarding.live?.suggestions).toBeNull();
  });

  it('shows a failed suggestions read as unavailable with the server\'s reason', async () => {
    vi.spyOn(apiMod.api, 'get').mockRejectedValue(new apiMod.ApiError('none', 404, 'NOT_FOUND'));
    vi.spyOn(onboardingRepo, 'fetchOnboarding').mockResolvedValue(snapshot());
    vi.spyOn(onboardingRepo, 'fetchOnboardingSuggestions').mockRejectedValue(new Error('Shopify rate limit'));
    const { state } = await hydrateLiveStateDetailed(user);
    expect(state.onboarding.live?.suggestions).toMatchObject({ available: false, reason: 'Shopify rate limit' });
  });
});
