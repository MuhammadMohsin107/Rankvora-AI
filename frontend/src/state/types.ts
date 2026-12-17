// Shared domain types for the RankVora AI demo. All data is fictional.

import type { DashboardSignals } from '../data/dashboard/signals.repository';

export type PillarId = 'seo' | 'content' | 'speed' | 'ai';
export type Severity = 'critical' | 'high' | 'medium' | 'low';
export type ResourceType = 'product' | 'collection' | 'page' | 'article' | 'homepage' | 'template' | 'store';
export type MeasureStatus = 'measured' | 'not-measured' | 'error';
export type FindingStatus = 'open' | 'awaiting-approval' | 'applying' | 'verifying' | 'resolved' | 'failed';
export type SupportedAction = 'none' | 'prepare' | 'automatic';
export type ActionCategory = 'metadata' | 'approved-content' | 'image-descriptions' | 'factual-fields' | 'structured-data' | 'redirects';
export type ActionCategorySetting = 'off' | 'review' | 'auto';
export type OperatingMode = 'analysis' | 'autopilot' | 'hybrid';

export interface SubArea {
  id: string; pillar: PillarId; name: string; description: string; unit: string;
  analyzed: number; status: MeasureStatus; statusNote?: string; dependsOn?: string; related: string[];
  /** Connected store only: the engine's own score for this area (null when it was not measured). */
  liveScore?: number | null;
  /** Connected store only: items the engine analyzed, and found healthy, in this area. */
  analyzedCount?: number;
  healthyCount?: number;
}

/** Connected store only: the scores the audit engine saved, shown as they are. */
export interface LiveScores {
  /** null when the audit measured nothing. */
  overall: number | null;
  /** A pillar's engine score; null or absent when the audit measured nothing in it. */
  pillars: Partial<Record<PillarId, number | null>>;
}

export interface IssueType {
  id: string; pillar: PillarId; alsoIn: PillarId[]; subArea: string; title: string; severity: Severity;
  summary: string; why: string; recommendation: string; resourceType: ResourceType; unit: string;
  supportedAction: SupportedAction; actionCategory?: ActionCategory; field?: string;
}

export interface IssueResult {
  issueId: string; status: 'open' | 'passed' | 'unknown'; affectedIds: string[]; affectedCount: number;
  observed: string; expected: string; evidence: string[]; findingStatus: FindingStatus; fixAvailable: boolean;
  lastAssessedAt: string | null; verifiedAt?: string | null; severityOverride?: Severity;
  /** Connected store only: what the server says about fixing this issue, and which of its findings a fix is run on. */
  liveFix?: LiveFix;
}
/** The server's verdict on the findings behind one issue. `findingIds` is empty when none of them can be written to the store. */
export interface LiveFix {
  findingIds: number[]; subPillar: string; generator: 'ai' | 'template' | null; fieldLabel: string;
  /** Why it cannot be fixed here, in the server's words, when `findingIds` is empty. */
  note: string | null;
}

export interface Variant { id: string; title: string; sku: string; price: number; available: number; }
export interface Product {
  id: string; handle: string; title: string; type: string; material: string; color: string;
  collectionIds: string[]; price: number; variants: Variant[]; description: string;
  seoTitle: string; seoDescription: string; imageAlt: string; imageCount: number; status: 'active' | 'draft';
  locale: 'en'; updatedAt: string; category: string; attributes: Record<string, string>;
  gtin?: string; inventory: number; metafields: Record<string, string | null>;
  /** Live store only: the storefront address, or null when the product is not on the Online Store channel. Left out in the demo. */
  onlineStoreUrl?: string | null;
}
export interface Collection {
  id: string; handle: string; title: string; description: string; seoTitle: string; seoDescription: string;
  productIds: string[]; status: 'active' | 'draft'; locale: 'en'; updatedAt: string; color: string; imageAlt?: string;
}
export interface InfoPage {
  id: string; handle: string; title: string; body: string; seoTitle: string; seoDescription: string;
  status: 'active' | 'draft'; locale: 'en'; updatedAt: string; kind: 'policy' | 'info'; /** Set (possibly empty) when the page has an image. */ imageAlt?: string;
}
export interface Article {
  id: string; handle: string; title: string; topic: ArticleTopic; status: 'published' | 'draft' | 'scheduled' | 'planned' | 'awaiting-approval';
  publishedAt?: string; scheduledFor?: string; outline: string[]; body: string; seoTitle: string; seoDescription: string;
  locale: 'en'; updatedAt: string; sources: string[]; approvalId?: string; wordCount: number; imageAlt?: string;
  /** The keyword the article was written for, and whether automation wrote it. */ keyword?: string; auto?: boolean;
}
export type ArticleTopic = 'product-guide' | 'collection-guide' | 'product-care' | 'comparison' | 'policy-explanation';

export interface DraftRevision { id: string; at: string; actor: string; note: string; status: DraftStatus; }
export type DraftStatus = 'proposed' | 'awaiting-approval' | 'approved' | 'applying' | 'verifying' | 'applied' | 'verified' | 'rejected' | 'kept-current' | 'failed' | 'rolled-back';
export interface ContentDraft {
  id: string; resourceType: ResourceType; resourceId: string; field: string; fieldLabel: string;
  current: string; proposed: string; status: DraftStatus; sources: string[]; validation: { check: string; ok: boolean; note: string }[];
  createdAt: string; updatedAt: string; history: DraftRevision[]; approvalId?: string; batchId?: string; issueId?: string;
}

export interface ChangeLine { resourceType: ResourceType; resourceId: string; resourceTitle: string; field: string; fieldLabel?: string; before: string; after: string; }
export type ApprovalStatus = 'waiting' | 'approved' | 'rejected' | 'applied' | 'expired';
export interface ApprovalItem {
  id: string; pillar: PillarId; actionCategory: ActionCategory; title: string; summary: string;
  changes: ChangeLine[]; status: ApprovalStatus; createdAt: string; decidedAt?: string; policy: string;
  issueId?: string; batchId?: string; draftIds: string[]; evidence: string[]; permissionNote: string;
}

export type BatchStatus = 'proposed' | 'awaiting-approval' | 'approved' | 'applying' | 'verifying' | 'verified' | 'failed' | 'rolled-back';
export interface BatchEvent { at: string; status: BatchStatus | 'created' | 'undo-requested' | 'retry'; note: string; actor: string; }
export interface ChangeBatch {
  id: string; kind: 'change' | 'scan'; title: string; pillar: PillarId; status: BatchStatus; actor: string; policy: string;
  createdAt: string; updatedAt: string; changes: ChangeLine[]; evidence: string[]; undoEligible: boolean;
  approvalId?: string; issueId?: string; draftIds: string[]; timeline: BatchEvent[]; actionCategory?: ActionCategory;
  transitionAt?: string | null; failureReason?: string; verificationNote?: string; previousResult?: IssueResult | null;
  /** Set by the page that saved the change, so it can offer Undo for exactly that save. */ ref?: string;
}

export interface ScanPhase { id: string; name: string; status: 'pending' | 'running' | 'done' | 'skipped'; progress: number; detail: string; }
export interface ScanRun {
  id: string; startedAt: string; finishedAt: string | null; status: 'running' | 'complete' | 'partial' | 'failed';
  trigger: 'manual' | 'scheduled' | 'onboarding'; urlsPlanned: number; urlsCrawled: number; phases: ScanPhase[];
  areasMeasured: number; areasTotal: number; notes: string[]; scoresAfter?: Partial<Record<PillarId | 'overall', number | null>>;
  /** Connected store only: why the storefront crawl read fewer pages than were planned, when it did. */
  crawlNote?: string;
}

export type AiProvider = 'ChatGPT' | 'Claude' | 'Gemini' | 'Perplexity';
export interface AiObservation {
  id: string; provider: AiProvider; model: string; surface: 'API sample'; date: string; market: 'US' | 'CA'; language: 'en';
  brandMentioned: boolean; productsRecommended: string[]; citedUrls: string[]; competitors: string[]; excerpt: string;
}
export interface AiPrompt {
  id: string; question: string; brand: string; intent: string; market: 'US' | 'CA'; language: 'en'; frequency: 'Weekly' | 'Monthly' | 'Daily';
  observations: AiObservation[]; trend: { date: string; mentionRate: number; citations: number }[]; lastRunAt: string; runs: number;
}

export interface TrafficDay { date: string; search: number; referral: number; aiReferral: number; direct: number; engagedSessions: number; conversions: number; revenue: number; organicClicks: number; impressions: number; }

export interface SpeedTest {
  id: string; templateId: string; url: string; device: 'mobile' | 'desktop'; runAt: string;
  lab: { lcp: number; cls: number; tbt: number; fcp: number; speedIndex: number; ttfb: number };
  field?: { lcp: number; cls: number; inp: number; sampleSize: number; period: string } | null;
  opportunities: { id: string; title: string; savingsMs: number; detail: string; resource: string }[];
  diagnostics: { label: string; value: string }[]; elementLcp: string; longTasks: { source: string; ms: number }[];
}
export interface SpeedTemplate { id: string; name: string; sampleUrl: string; urlsRepresented: number; }

export interface IndexInspection { url: string; verdict: 'Indexed' | 'Not indexed' | 'Crawled, not indexed' | 'Excluded by noindex'; lastCrawl: string; canonical: string; }
export interface BotTest { crawler: string; path: string; status: number; allowed: boolean; title: string; bytes: number; note: string; at: string; }

export type ConnectionProvider = 'Shopify' | 'Microsoft Clarity' | 'Google Search Console' | 'Google Analytics 4' | 'PageSpeed Insights' | 'Bing Webmaster Tools' | 'Google Merchant Center' | 'Google Business Profile' | 'AI assistants' | 'Keyword and backlink data';
export interface BacklinkDomain { domain: string; firstSeen: string; lastSeen: string; links: number; targetUrl: string; targetStatus: number; change: 'new' | 'lost' | 'stable'; anchor: string; }
export interface BacklinkSnapshot { source: string; observedAt: string; referringDomains: number; totalLinks: number; newDomains: number; lostDomains: number; domains: BacklinkDomain[]; landingPageProblems: { url: string; status: number; linkingDomains: number; suggestion: string }[]; history: { date: string; referringDomains: number }[]; }
export interface ClarityData { daily: { date: string; sessions: number; rage: number; dead: number; quickBack: number }[]; pages: { url: string; template: string; sessions: number; rage: number; dead: number; scroll: number }[]; insights: { title: string; detail: string; tone: 'critical' | 'warning' | 'info' }[]; }
export interface SearchQuery { query: string; clicks: number; impressions: number; position: number; previous: number; url: string; }
export interface SupportTicket { id: string; subject: string; topic: string; status: 'open' | 'answered' | 'closed'; createdAt: string; updatedAt: string; messages: { from: 'you' | 'support'; text: string; at: string }[]; }
export interface ContentPlan { id: string; keyword: string; createdAt: string; sample?: boolean; topics: { title: string; topic: ArticleTopic; intent: string; volume: number; difficulty: number; articleId?: string }[]; }

/** One customer question, the answer Rankvora holds for it and the page it belongs to. `onPage` means it is shown on that page as a question and answer, with FAQ markup. */
export interface QaItem { id: string; question: string; answer: string; resourceType: 'product' | 'collection' | 'page' | 'article' | ''; resourceId: string; onPage: boolean; source: 'found' | 'you' | 'ai'; updatedAt: string }

/** AI Content Studio automation: AI picks keywords, writes and schedules without the merchant. */
export interface StudioAutomation { on: boolean; perWeek: number; days: string[]; keywordSource: 'tracked' | 'ai' | 'both'; length: 'short' | 'standard' | 'long'; tone: 'match' | 'friendly' | 'expert'; publish: 'auto' | 'review'; internalLinks: boolean; images: boolean }

export interface FeatureState { on?: boolean; template?: string[]; options?: Record<string, string | boolean> }
export interface AreaSettingsState { features: Record<string, FeatureState> }
/** One changed value in a feature's history. Older entries are seeded; new ones come from change batches. */
export interface HistoryEntry { id: string; areaId: string; resourceType: ResourceType; resourceId: string; resourceTitle: string; fieldLabel: string; before: string; after: string; status: BatchStatus; at: string; source: string; batchId?: string }

export type ConnectionStatus = 'connected' | 'skipped' | 'expired' | 'failed' | 'disconnected';
export interface Connection {
  id: string; provider: ConnectionProvider; status: ConnectionStatus; account?: string; property?: string; lastSync?: string;
  /** Connected but switched off by the merchant: the account is kept, its data is not used. */ paused?: boolean;
  /** Per-integration settings saved from its settings page. */ settings?: Record<string, string | boolean>;
  description: string; dependentFeatures: string[]; availableProperties: { id: string; label: string }[]; error?: string; builtIn?: boolean;
  /** Live only: no connector exists for this provider yet, so there is nothing to connect. */ unavailable?: boolean;
  /** Live only: why Connect cannot be used right now (for example, Google sign-in is not set up on the server). */ connectBlockedReason?: string;
}

export interface Schedule {
  auditInterval: 'on-demand' | 'daily' | 'every-3-days' | 'weekly' | 'monthly';
  /** Live only: whether the server runs scheduled audits for this store at all. Undefined until the server has answered. */
  enabled?: boolean;
  /** Live only: when the server will start the next scheduled audit (its own answer, in the store's timezone). */
  nextScanAt?: string | null;
  time: string; timezone: string; weekday: string; monthDay: number;
  aiPromptChecks: 'off' | 'monthly' | 'weekly' | 'daily';
  contentPreparation: 'off' | 'weekly' | 'monthly';
  articlePublication: 'draft-only' | 'after-approval' | 'scheduled-approved';
  notifications: 'action-needed' | 'weekly-digest' | 'both' | 'critical-only';
}

export interface Permissions {
  mode: OperatingMode;
  scope: 'entire-store' | 'selected-collections';
  selectedCollectionIds: string[];
  excludedResourceIds: string[];
  contentPolicy: 'fill-missing' | 'propose-improvements' | 'keep-existing';
  dailyLimit: 5 | 10 | 25 | 50;
  categories: Record<ActionCategory, ActionCategorySetting>;
}

export interface GuidedSetup {
  storeName: string; brandName: string; industries: string[]; markets: string[]; language: string;
  improveFirst: string[]; targetKeywords: string[]; priorityPageIds: string[]; leaveAloneIds: string[];
  audience: 'consumers' | 'business' | 'both' | 'not-sure' | ''; tone: 'clear' | 'friendly' | 'expert' | 'premium' | 'match-existing' | '';
  shippingSource: string; returnsSource: string; articleTopics: string[];
  brandDescription: string; brandVariants: string[]; socialProfiles: string[]; sellsFrom: 'online' | 'showrooms' | ''; locations: string[];
  competitors: string[]; customerQuestions: string[]; assistants: string[]; crawlerPolicy: 'allow-all' | 'search-only' | 'block-all' | ''; publishAiFiles: boolean;
  factSource: 'metafields' | 'attributes' | 'description' | ''; warrantySource: string; claims: string[];
  /** Connected store only: how changes are approved. Empty means not answered yet, which is never consent. */
  automationConsent?: 'none' | 'ask' | 'low_risk' | '';
}
/** What the server said about a connected store during setup. Absent in the demo. */
export interface OnboardingLive {
  /** The industry labels the server accepts. Empty when the server did not say. */
  industryOptions: string[];
  /** False when the server could not read the shop's details; `reason` says why. */
  detection: { available: boolean; reason: string | null };
  /** Derived from the merchant's own catalogue. Null when not read; `available: false` when the server could not derive them. */
  suggestions: {
    available: boolean; reason: string | null;
    industry: { value: string; basis: string } | null;
    keywords: { value: string; source: string }[];
    languages: { locale: string; primary: boolean }[] | null;
    detectedCountry: string | null;
  } | null;
}
export interface Onboarding {
  completed: boolean; step: number; setup: GuidedSetup; completedAt?: string; live?: OnboardingLive;
  /**
   * Connected store only: where the first analysis stands, from the server. Absent until the server has
   * answered — "unknown" is not "not analysed yet", and nothing may be decided from it while absent.
   */
  audit?: { firstAuditAt: string | null; running: boolean; stage: string | null };
}

export interface BillingState {
  planId: 'free' | 'growth' | 'scale';
  allowances: { label: string; key: string; used: number; limit: number; unit: string }[];
  renewsOn: string; pendingPlanId?: 'free' | 'growth' | 'scale'; invoices: { id: string; date: string; amount: number; status: 'paid' | 'open' }[];
}

export interface NotificationPrefs { events: Record<string, boolean>; digest: 'weekly' | 'daily' | 'off'; digestDay: string; recipients: string[]; }

export interface ScoreSnapshot { date: string; overall: number | null; seo: number | null; content: number | null; speed: number | null; ai: number | null; note?: string; issuesOpen: number; issuesResolved: number; }

export type ScenarioId =
  | 'returning' | 'first-install' | 'scan-running' | 'assessment-incomplete' | 'measurement-failure' | 'critical-finding'
  | 'connection-expired' | 'no-approvals' | 'failed-verification';

export interface StoreProfile {
  name: string; domain: string; myshopifyDomain: string; category: string; country: string; currency: string; timezone: string;
  counts: { products: number; collections: number; pages: number; articles: number; publicUrls: number };
  theme: { name: string; version: string; appEmbeds: string[] };
}

export interface AiDiscoverySettings {
  indexNowKey: string | null; indexNowPublished: boolean; llmsGeneratedAt: string | null; llmsPublished: boolean; agentsPublished: boolean;
  /** AI crawlers switched off in robots.txt. Unset until the merchant saves a choice; the onboarding answer applies until then. */ blockedCrawlers?: string[];
  // The fields below are only filled for a connected store, from what the server really reported.
  /** What each of /agents.md, /llms.txt and /llms-full.txt really answers on the storefront. */ agentFiles?: LiveAgentFileView[];
  /** The Rankvora templates built on request in this session, ready to paste into the theme. */ agentTemplates?: AgentTemplateView[] | null;
  /** The address the IndexNow key file must answer at. */ indexNowKeyFileUrl?: string | null;
  /** The last check of that file made in this session, for the key it was made for. */ indexNowCheck?: { forKey: string; usable: boolean; explanation: string; checkedAt: string } | null;
  /** The AI assistants the server can ask, and whether each is set up. */ assistants?: { id: string; label: string; configured: boolean; selected: boolean; model: string | null }[];
  /** Sessions from AI assistants over the last `days` days, as Google Analytics counted them. Null when it could not be read. */ aiReferrals?: { sessions: number; days: number } | null;
  /** Limits and state of question tracking as the server reports them. */ promptTracking?: { aiConfigured: boolean; maxQueries: number; minSamples: number; model: string | null };
}
export interface LiveAgentFileView { path: string; url: string; state: string; httpStatus: number | null; bytes: number | null; upToDate: boolean | null; detail: string }
export interface AgentTemplateView { filename: string; path: string; content: string; includes: string[]; omitted: string[] }
/** One signal of the product-readiness check, counted over the products the server assessed. */
export interface ReadinessSignalView { label: string; healthy: number; needsWork: number; critical: number; notMeasured: number }
export interface ReadinessWorstView { title: string; status: string; issue: string; url: string | null }
export interface LiveReadinessView { checkedAt: string; analyzed: number; available: number | null; truncated: boolean; unpublished: number; healthy: number; needsWork: number; critical: number; averageScore: number | null; signals: ReadinessSignalView[]; worst: ReadinessWorstView[] }
/** What the server knows about one tracked keyword. Positions are Search Console averages; null means no data. */
export interface TrackedKeywordLive { position: number | null; previousPosition: number | null; clicks: number; impressions: number; history: { date: string; position: number }[]; source: string }

export interface DemoState {
  version: number;
  scenario: ScenarioId;
  store: StoreProfile;
  onboarding: Onboarding;
  permissions: Permissions;
  schedule: Schedule;
  subAreas: SubArea[];
  /** Set only for a connected store. Absent in the demo, whose scores are worked out from its sample data. */
  liveScores?: LiveScores;
  issueTypes: IssueType[];
  results: IssueResult[];
  resolvedIssueIds: string[];
  products: Product[];
  collections: Collection[];
  pages: InfoPage[];
  articles: Article[];
  drafts: ContentDraft[];
  approvals: ApprovalItem[];
  batches: ChangeBatch[];
  scans: ScanRun[];
  prompts: AiPrompt[];
  traffic: TrafficDay[];
  trafficPartialFrom?: string | null;
  /**
   * Live only: the outcome readings the server took from Google (organic clicks, AI referral visits, ...).
   * Each is `ready` with a real number, or `unavailable` with the reason and the sentence to show, so a
   * source that is not connected or did not answer is never shown as a 0. Null = the server did not answer at all.
   */
  dashboardSignals?: DashboardSignals | null;
  speedTemplates: SpeedTemplate[];
  speedTests: SpeedTest[];
  indexInspections: IndexInspection[];
  botTests: BotTest[];
  productReadiness: { checkedAt: string | null; live?: LiveReadinessView | null };
  backlinks: BacklinkSnapshot | null;
  clarity: ClarityData;
  queries: SearchQuery[];
  truthResolutions: Record<string, string>;
  tickets: SupportTicket[];
  plans: ContentPlan[];
  /** Rich text saved from the editor, by resource id. The plain text stays on the resource for the audit. */
  html: Record<string, string>;
  focusKeywords: Record<string, string>;
  studio: StudioAutomation;
  qa: QaItem[];
  trackedKeywords: { keyword: string; addedAt: string; live?: TrackedKeywordLive }[];
  /** Keywords from the merchant's setup that are not tracked yet. Only filled for a connected store. */
  keywordSuggestions?: string[];
  areaSettings: Record<string, AreaSettingsState>;
  areaHistory: HistoryEntry[];
  connections: Connection[];
  billing: BillingState;
  notifications: NotificationPrefs;
  aiSettings: AiDiscoverySettings;
  scoreHistory: ScoreSnapshot[];
  flags: { forceVerificationFailure: boolean; loadingDemo: boolean; errorDemo: boolean };
  clock: { now: string };
}
