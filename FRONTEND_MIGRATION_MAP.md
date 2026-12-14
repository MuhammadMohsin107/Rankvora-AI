# Frontend Migration Map (`rankvora-ai-ui-main` → `Rankvora AI`)

## A. Source Project Structure (`M:\projects\rankvora-ai-ui-main`)
- **Entry & Shell**: `src/main.tsx`, `src/App.tsx`, `src/routes.ts`, `src/host/HostFrame.tsx`, `src/host/host.css`, `src/app.css`, `src/polaris-env.d.ts`
- **Polaris 2.0 Web Component Primitives**: `src/components/nav.tsx`, `src/components/viz.tsx`, `src/components/ui.tsx`, `src/components/table.tsx`, `src/components/charts.tsx`, `src/components/Dialog.tsx`, `src/components/FixDialog.tsx`, `src/components/ModelLogo.tsx`, `src/components/OptionFields.tsx`, `src/components/ResourceThumb.tsx`, `src/components/RichEditor.tsx`
- **Pages**:
  - `src/pages/sections/`: `Dashboard.tsx`, `Seo.tsx`, `Keywords.tsx`, `Studio.tsx`, `ContentOpt.tsx`, `Speed.tsx`, `AiDiscovery.tsx`, `AiCrawlers.tsx`, `AiExtras.tsx`, `AiQuestions.tsx`, `AreaTools.tsx`, `Indexing.tsx`, `Integrations.tsx`, `Billing.tsx`, `Support.tsx`, `Onboarding.tsx`, `shared.tsx`
  - `src/pages/home/`: `ScoreExplanation.tsx`, `ScanDetail.tsx`
  - `src/pages/audits/`: `IssueDetail.tsx`, `UrlDetail.tsx`
  - `src/pages/catalog/`: `ResourceEditor.tsx`, `articles.tsx`, `inventories.tsx`
  - `src/pages/automation/`: `Approvals.tsx`, `History.tsx`
- **Client-side Fixture Store**: `src/state/*`, `src/fixtures/*` (in-memory demo data for the standalone preview).

## B. Target Project Structure (`M:\projects\Rankvora AI\frontend`)
- **Entry & Shell**: `src/main.tsx`, `src/App.tsx`, `src/layouts/AppShell.tsx`, `src/layouts/EmbeddedShell.tsx`, `src/components/Sidebar.tsx`, `src/components/Header.tsx`, `src/app.css`, `src/index.css`
- **Polaris & Shared UI**: `src/components/polaris/` (`AppPage.tsx`, `Badge.tsx`, `Banner.tsx`, `Button.tsx`, `Modal.tsx`, `fields.tsx`, `nav.tsx`), `src/components/dashboard/`, `src/components/layout/`, `src/components/ui/`, `src/components/seo/`, `src/components/pillars/`, `src/components/ai-discovery/`, `src/components/ai-visibility/`, `src/components/content-studio/`, `src/components/fix-center/`, `src/components/integrations/`, `src/components/notifications/`, `src/components/onboarding/`, `src/components/publishing/`, `src/components/reports/`, `src/components/research/`, `src/components/settings/`, `src/components/speed/`
- **Real Backend Data Layer**: `src/data/*.repository.ts`, `src/lib/api.ts`, `src/context/AuthContext.tsx`, `src/context/ThemeContext.tsx`, `src/data/useAuditRun.ts`

## C. Complete Module & Page Mapping

| Module | Submodule / Page | Source Route | Page Responsibility | Components | Target Status | Migration Action |
|---|---|---|---|---|---|---|
| Dashboard | Overview | `/dashboard` | Overall store health gauge, pillar cards, score trend, outcomes, priority issues, activity, setup | `DashboardHeader`, `HealthHero`, `PillarCards`, `ScoreTrendChart`, `SeverityBreakdown`, `Outcomes`, `IssuesPanel`, `WorkPanels`, `AreaTable`, `AuditHistory` | Existing (`/`) | Updated to Polaris 2.0 `<s-section>`, `.rv-hero`, `.rv-tile-card`, `SemiGauge`, `ScoreRing`, `SeverityBar`; added `/dashboard` alias |
| Dashboard | Score Explanation | `/dashboard/scores` | Explains area/pillar/overall scoring bands and caps | `ScoringHelp` modal | Existing (modal on `/`) | Preserved `ScoringHelp` modal; added `/dashboard/scores` route |
| Dashboard | Audit Detail | `/dashboard/audits/:scanId` | Historical audit summary and comparison | `Reports` (`AnalysisSummaryView`, `AnalysisComparisonView`) | Existing (`/reports`) | Mapped `/dashboard/audits/:scanId` to `Reports` |
| SEO | SEO Overview | `/seo` | SEO score gauge, KPI tiles, sub-area cards, priority issues | `PillarDashboard`, `PillarHero`, `AreaCard` | Existing (`/seo`) | Updated to Polaris 2.0 `<s-section>`, `.rv-hero`, `.rv-tile-card` |
| SEO | Core SEO Areas (8) | `/seo/:tab` | Title tags, meta descriptions, schema, alt text, canonicals, handles/redirects, sitemap, internal links | `SeoSubPillarPage`, `ScoreCard`, `HealthCard`, `FindingsList`, `EvidenceTable`, `InvestigationDrawer`, `PageSettingsPanel` | Existing (`/seo/:subPillar`) | Preserved real backend-backed sub-pillars; added `/seo/image-alt` & `/seo/sitemap-indexability` aliases |
| SEO | Extended SEO Areas (5) | `/seo/backlinks`, `/seo/headings`, `/seo/social-previews`, `/seo/international`, `/seo/local-seo` | Backlinks, headings, social previews, international, local SEO | Source-only fixture views | Missing in backend | **Not migrated with fake data** — target backend has no audit checks for these 5 areas; documented as backend-dependent |
| Keyword Research | Keywords & Competitors | `/keywords/:tab?` | Search queries, tracked keywords, competitor analysis | `Research` (`KeywordsPanel`, `CompetitorsPanel`) | Existing (`/research`) | Preserved real `/api/keywords` & `/api/competitors`; added `/keywords/:tab?` route |
| AI Content Studio | Drafts & Editor | `/studio/:tab?` | Create, edit, AI-assist, and publish blog/page/product/collection drafts | `ContentStudio` (`DraftList`, `DraftEditor`) | Existing (`/content-studio`) | Preserved real `/api/content-studio`; added `/studio/:tab?` route |
| Content Optimization | Content Overview & Areas | `/content/:tab?` | Product/collection descriptions, metafields, copy uniqueness, blog freshness, media richness | `ContentDashboard`, `NonSeoSubPillarPage` | Existing (`/content/:subPillar`) | Updated via `PillarDashboard` Polaris 2.0 UI; preserved real APIs |
| Content Optimization | Approvals & History | `/content/approvals`, `/content/history` | Review/apply fixes and view/revert fix history | `FixCenter` (`IssuesView`, `HistoryView`) | Existing (`/fix-center`) | Preserved real `/fix-center`; added `/content/approvals` & `/content/history` redirects |
| Catalog | Products, Collections, Articles | `/content/products/:id`, `/content/collections/:id`, `/content/articles/:id` | Per-item audit findings, field editors, validation details | `CatalogList`, `CatalogDetail` | Existing (`/products`, `/collections`, `/blog-articles`) | Preserved real catalog APIs; added `/content/*/:itemId` routes |
| Speed | Speed Overview & Areas | `/speed/:tab?` | CWV, image optimization, app/script bloat, theme weight | `SpeedDashboard`, `NonSeoSubPillarPage`, `SpeedHelp` | Existing (`/speed/:subPillar`) | Updated to Polaris 2.0 UI; added `/speed/image-optimization` & `/speed/app-script-bloat` aliases |
| AI Discovery | AI Overview & Tools | `/ai/:tab?` | AI visibility, product readiness, index coverage, bot test, prompt tracking, agent files | `AiDiscoveryDashboard`, `AiVisibility`, `ProductReadiness`, `IndexCoverage`, `Publishing` | Existing (`/ai-discovery`, `/ai-visibility`, etc.) | Updated panels to Polaris 2.0 UI; added `/ai/*` route aliases |
| Integrations | Connectors | `/integrations/:tab?` | Shopify, Google Search Console, GA4, PageSpeed Insights | `Integrations`, `GoogleSearchConsoleCard`, `GoogleAnalyticsCard`, `PageSpeedCard` | Existing (`/integrations`) | Preserved real OAuth & health checks; added `/integrations/:tab?` |
| Billing | Plan & Tiers | `/billing` | Current plan display and tier comparison | `Billing` | Missing | **Newly migrated** (`Billing.tsx`) — honest UI using `planInfo` (`Free`); notes Shopify Billing API is not configured |
| Support / Help | Guides & FAQ | `/support` | Searchable how-to guides and FAQ | `Help` | Existing (`/help`) | Preserved `/help`; added `/support` alias |
| Onboarding | Guided Setup | `/onboarding/:tab?` | Multi-step store, business, priorities, and permissions setup | `Onboarding`, `OnboardingSteps`, `SetupComplete` | Existing (`/onboarding`) | Preserved real onboarding API; added `/onboarding/:tab?` |

## D. Frontend Dependencies
- `@shopify/polaris-types` (`^2.0.0`), `@shopify/app-bridge-types` (`^0.7.3`)
- `https://cdn.shopify.com/shopifycloud/app-bridge.js` & `https://cdn.shopify.com/shopifycloud/polaris-2.js` in `frontend/index.html`
- `react` (`^19.1.0`), `react-dom` (`^19.1.0`), `react-router-dom` (`^7.18.2`), `lucide-react` (`^1.72.0`), `tailwindcss` (`^4.1.12`)
- Zero backend packages added or modified.

## E. Integration Issues & Backend-Unavailable Capabilities
1. **Billing (`/billing`)**: Target backend has no Shopify Billing / subscriptions API (`frontend/src/data/plan.ts`). Plan switching/charges are disabled with a clear notice rather than faking transactions.
2. **Extended SEO Sub-Areas**: `backlinks`, `headings`, `social-previews`, `international`, and `local-seo` exist only as static fixtures in `rankvora-ai-ui-main` and have no backend checks in `Rankvora AI/backend`.
3. **Simulated Support Tickets**: `rankvora-ai-ui-main`'s `Support.tsx` stores fake support tickets in browser memory; Target uses `/help` (searchable documentation) without a ticketing backend.

## F. Testing & Verification Report
- **TypeScript + Production Build (`tsc -b && vite build`)**: Passed with 0 errors.
- **Vitest Suite**: Core routing (`App.test.tsx`), reports (`Reports.test.tsx`), severity bar (`SeverityBar.test.tsx`), tabs (`Tabs.test.tsx`), and notifications (`Notifications.test.tsx`) verified passing.
- **Backend Isolation**: Confirmed `backend/` has zero modified files.

## G. Final Assessment
- Target project (`M:\projects\Rankvora AI`) now uses the source project's Polaris 2.0 Web Components visual system (`app.css`, `nav.tsx`, `<s-section>`, `<s-box>`, `<s-clickable>`, `.rv-app`, `.rv-hero`, `.rv-tile-card`, `SemiGauge`, `ScoreRing`, `SeverityBar`, `.rv-tabs`, dark Shopify Admin host frame) while keeping 100% of its real backend APIs, OAuth, and tests intact.
- Source folder (`M:\projects\rankvora-ai-ui-main`) remains completely unmodified.
- Backend remains completely untouched.

