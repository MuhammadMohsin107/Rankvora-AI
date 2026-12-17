// ─── Dashboard contracts ─────────────────────────────────────────────
// The page-facing shapes that data/dashboard/dashboard.repository.ts assembles from the API.
//
// This file previously also exported `dashboardMockData`, a ~256-line fixture that nothing
// imported and whose SEO sub-pillar ids had drifted out of date ('alt-text', 'handles' instead
// of the real 'image-alt-text', 'handles-redirects'). Anyone wiring it up for a demo would have
// got broken sub-pillar links, so it has been removed rather than corrected.

export type Severity = 'critical' | 'high' | 'medium' | 'low';
export type PillarKey = 'seo' | 'content' | 'speed' | 'ai-discovery';
/** `not-measured` is deliberately NOT a score band. It means the engine produced no measurable
 * result, and it exists so "we could not measure this" can never be rendered as "critical". */
export type ScoreStatus = 'excellent' | 'good' | 'needs-work' | 'critical' | 'not-measured';
export type TrendDirection = 'up' | 'down' | 'stable';

export interface OverallScore {
  score: number;
  status: ScoreStatus;
  statusLabel: string;
  trend: TrendDirection;
  trendValue: number;
  /** False when the audit recorded overallAvailable:false — `score` is then a placeholder and
   * the UI must show a "not measured" state instead of the number or a status band. */
  measured: boolean;
  /** e.g. "2,000 of 10,000 products analyzed · 20% coverage". Null when the audit covered
   * everything, or when the store total could not be read. Shown so a score computed from a
   * partial catalogue is never presented as a whole-store result. */
  coverageNote: string | null;
}

export interface SubPillar {
  id: string;
  label: string;
}

export interface PillarScore {
  key: PillarKey;
  label: string;
  /**
   * null when this audit produced no measurable result for the pillar — either no check is
   * registered for it yet, or every check it does have reported `unavailable`.
   *
   * The pillar is still present in the list. A pillar that could not be measured must render as
   * "Not analyzed yet", never vanish from the dashboard and never be shown as a real 0.
   */
  score: number | null;
  status: ScoreStatus;
  statusLabel: string;
  description: string;
  icon: string;
  checksTotal: number;
  checksPassed: number;
  subPillars: SubPillar[];
  /** Outstanding issues in this pillar. */
  openIssues: number;
}

export interface PriorityIssue {
  id: string;
  title: string;
  description: string;
  severity: Severity;
  pillar: PillarKey;
  pillarLabel: string;
  actionLabel: string;
  /** The merchant has marked it reviewed; it is still outstanding, so it stays on the list. */
  reviewed: boolean;
  /** Where the fix is: the sub-pillar page when the app has one, else the pillar dashboard. */
  route: string;
  /** As the audit counted it: "39" + "pages". */
  affectedCount: number;
  affectedLabel: string;
  /** What `affectedCount` is out of, when the check recorded it — "39 of 120 pages". */
  population: number | null;
  /** The sub-area the finding belongs to ("Image alt text"), shown beside the pillar tag. */
  areaLabel?: string;
  /** The sub-area's id, as stored — which areas Rankvora AI can write a fix for is keyed by it. */
  subPillar?: string;
  /**
   * NO `impact`, NO `effort` AND NO `scoreLift`. Impact and effort were words each check typed in
   * by hand, the same for every store, and `scoreLift` is the share of one area's items a finding
   * touches, not a number of score points. What an issue carries is what the audit determined.
   */
  recommendation?: string;
  /** The first evidence line the audit recorded for this finding in this store, if any. */
  evidence?: string | null;
}

/** One area of a pillar in the latest audit. */
export interface AreaRow {
  key: string;
  pillar: PillarKey;
  pillarLabel: string;
  label: string;
  /** null when the area was not measured. */
  score: number | null;
  status: ScoreStatus;
  statusLabel: string;
  /** Items with an issue, counted the way the area's own page counts them. Null when unmeasured. */
  withIssues: number | null;
  /** Items the check analyzed, and found healthy, as the audit saved them. Null when unmeasured. */
  analyzed?: number | null;
  healthy?: number | null;
  /** Why the check could not measure the area, in the check's own words. Null when it was measured. */
  unavailableReason?: string | null;
  openIssues: number;
  route: string;
}

/** One measured audit. */
export interface HistoryPoint {
  id: number;
  runAt: string;
  overall: number;
  /** null: that audit measured nothing in the pillar. */
  pillars: Partial<Record<PillarKey, number | null>>;
  /** Areas that audit measured, across the pillars shown. Null when the server did not say. */
  areasMeasured: number | null;
}

/** What one audit read of the store, from the metadata the engine saved with it. */
export interface ScanCoverage {
  /** Products, collections, pages and articles the audit read from Shopify. Null when the audit did not say. */
  resources: { products: number; collections: number; pages: number; articles: number } | null;
  /** The storefront crawl: pages loaded and planned. Null when the audit predates the record of it. */
  crawl: { available: boolean; pagesLoaded: number; pagesAttempted: number; reason: string | null; /** What the storefront answered when it said "try again later" (429, 503...). Absent on audits saved before it was recorded. */ refusedStatus?: number | null } | null;
  /** Whether the storefront crawl produced any rendered page, when the audit says. */
  crawlCovered: boolean | null;
}

export interface DashboardData {
  overallScore: OverallScore;
  pillars: PillarScore[];
  priorityIssues: PriorityIssue[];
  areas: AreaRow[];
  /** Oldest first. */
  history: HistoryPoint[];
  /** Products the latest audit read, and how many the store has when Shopify said. */
  productsScanned: { analyzed: number; available: number | null } | null;
  /** What the latest audit read and how much of the storefront it could load. Absent on an older server. */
  scan?: ScanCoverage;
  /** Items the audit found healthy, of the items it analyzed. */
  healthyItems: number;
  analyzedItems: number;
  lastUpdated: string;
  storeName: string;
  storeUrl: string;
}
