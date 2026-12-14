# Frontend Migration & Integration Map

**Target Project:** `M:\projects\Rankvora AI`
**Source UI Foundation:** `M:\projects\rankvora-ai-ui-main` (Polaris Web Components 2.0 `src`)
**Scope:** Frontend-only integration — `backend/` was not modified (`git status -sb -- backend/` clean on `main`).

---

## 1. Source Frontend Architecture & Module Inventory

The active frontend preserves the source `frontend/src` architecture built with Shopify Polaris Web Components 2.0 (`https://cdn.shopify.com/shopifycloud/polaris-2.js`, typed via `@shopify/polaris-types`) and Shopify App Bridge (`https://cdn.shopify.com/shopifycloud/app-bridge.js`, `<s-app-nav>`):

- **Entry & Shell (`frontend/src/`)**:
  - `main.tsx`: Mounts `App` with `host/host.css` and `app.css`.
  - `App.tsx`: Wraps the application in `BrowserRouter`, `AuthProvider`, `StoreProvider`, `ToastProvider`, `PolarisGate`, `RequireAuth`, and `HostFrame`; exposes `/login` (`SignedOutEntry` -> `OpenFromShopify` or `EmbeddedUnavailable`).
  - `host/HostFrame.tsx`: Renders `<s-app-nav>` inside embedded Shopify Admin (`isEmbedded() === true`) or the standalone application frame outside the admin (hiding `DevToolbar` and demo badges when live-authenticated).
  - `routes.ts` & `pages/routeElements.tsx`: Canonical route manifest across 11 primary navigation sections (`PRIMARY_NAV`).

---

## 2. Complete Page & Module Inventory

| Module (`SectionId`) | Page / Submodule | Route | Source Component | Backend Integration Status |
|---|---|---|---|---|
| **Auth** | Signed-out Shopify Store Entry | `/login` | `pages/auth/OpenFromShopify.tsx` | Connected via `POST /api/shopify/open` |
| **Auth** | Embedded Session Error | *(inline gate)* | `components/auth/EmbeddedUnavailable.tsx` | Connected via `AuthContext` (`openEmbeddedSession`) |
| **Onboarding** | Guided Store Setup (5 tabs) | `/onboarding/:tab?` | `pages/sections/Onboarding.tsx` | Connected (`GET/PUT /api/onboarding`, `POST /api/onboarding/complete`, `POST /api/audits/run`) |
| **Dashboard** | Store Health Overview | `/dashboard` | `pages/sections/Dashboard.tsx` | Connected (`/api/dashboard/summary`, `/api/reports/trend`, `/api/stores/current`, `/api/findings`) |
| **Dashboard** | Score Explanation | `/dashboard/scores` | `pages/home/ScoreExplanation.tsx` | Hydrated via live score & sub-area state |
| **Dashboard** | Audit Run Detail | `/dashboard/audits/:scanId` | `pages/home/ScanDetail.tsx` | Connected (`/api/reports/audits`, `/api/reports/audits/:id`) |
| **SEO** | SEO Pillar Overview & 13 Tabs | `/seo/:tab?` | `pages/sections/Seo.tsx` | Audit findings & page settings connected (`title-tags`, `meta-descriptions`, `schema`, `image-alt`, `canonicals`, `handles-redirects`, `sitemap-indexability`, `internal-links`) |
| **SEO** | URL Evidence Detail | `/seo/url/*` | `pages/audits/UrlDetail.tsx` | Hydrated from live audit findings |
| **Keywords** | Keyword Research (5 tabs) | `/keywords/:tab?` | `pages/sections/Keywords.tsx` | Connected (`/api/research/keywords/tracked`, `/queries`, `/ideas`) |
| **AI Content Studio** | Articles, Keywords, Writer, Automation, Calendar | `/studio/:tab?` | `pages/sections/Studio.tsx` | Draft list connected (`/api/content-studio/drafts`, `/capabilities`) |
| **AI Content Studio** | Article Detail / Editor | `/studio/articles/:id` | `pages/catalog/ResourceEditor.tsx` | Hydrated via Content Studio drafts |
| **Content Optimization** | Home, Products, Collections, Articles, Pages | `/content/:tab?` | `pages/sections/ContentOpt.tsx` | Product fields connected (`/api/ai-discovery/product-fields`) |
| **Content Optimization** | Resource Detail Editors | `/content/products/:id`, `/collections/:id`, `/pages/:id`, `/articles/:id` | `pages/catalog/ResourceEditor.tsx` | Hydrated from live store resources & findings |
| **Content Optimization** | Approvals Queue & Detail | `/content/approvals`, `/content/approvals/:id` | `pages/automation/Approvals.tsx` | Mapped from pending/active state |
| **Content Optimization** | Change History & Undo | `/content/history`, `/content/history/:id` | `pages/automation/History.tsx` | Connected (`/api/ai-fixes/history`, `/api/ai-fixes/:id/revert`) |
| **Speed** | Speed Overview & 4 Tabs | `/speed/:tab?` | `pages/sections/Speed.tsx` | Core Web Vitals & live PSI runs connected (`/api/pagespeed/status`, `/api/pagespeed/run`) |
| **AI Discovery** | Overview, Visibility, Q&A, Mentions, Products, Crawlers | `/ai/:tab?` | `pages/sections/AiDiscovery.tsx`, `AiQuestions.tsx`, `AiExtras.tsx`, `AiCrawlers.tsx` | Connected (`/api/ai-discovery/settings`, `/visibility`, `/visibility/run`, `/bot-test`, `/publishing/indexnow`, `/publishing/agent-files/status`, `/ai-discovery/index-coverage`) |
| **AI Discovery** | Prompt Detail | `/ai/prompts/:id` | `pages/sections/AiDiscovery.tsx` (`PromptDetail`) | Connected (`/api/ai-discovery/visibility`) |
| **Integrations** | 10 Integration Tabs (GSC, GA4, PSI, Shopify, AI, etc.) | `/integrations/:tab?` | `pages/sections/Integrations.tsx` | Connected (`Shopify`, `GSC`, `GA4`, `PageSpeed Insights`, `AI assistants`, `/api/integrations`) |
| **Billing** | Plan & Usage | `/billing` | `pages/sections/Billing.tsx` | UI-only preview module (no billing backend router) |
| **Support** | Help & Support Requests | `/support` | `pages/sections/Support.tsx` | UI-only preview module (no support ticket backend router) |
| **Shared Audits** | Issue & Area Detail Views | `/issue/:issueId`, `/area/:areaId` | `pages/audits/IssueDetail.tsx`, `pages/sections/shared.tsx` | Connected to live findings & page settings (`/api/page-settings`) |

---

## 3. Recovered Original Integration Code (from `396d907`)

Selective non-UI infrastructure recovered and integrated without restoring the legacy Tailwind UI:

- `frontend/src/vite-env.d.ts` — Vite client module types (`*.css` imports in `main.tsx`)
- `frontend/src/shopify-elements.d.ts` — `<s-app-nav>` React 19 JSX intrinsic declaration
- `frontend/src/context/AuthContext.tsx` — `AuthProvider`, `useAuth`, and added `useOptionalAuth`
- `frontend/src/lib/` — `api.ts`, `embedded.ts`, `polaris.ts`, `reportClientError.ts`, `csv.ts`, `lazyPage.ts`, `scrollChaining.ts`
- `frontend/src/config/modules.ts` — Feature/pillar visibility gating
- `frontend/src/data/` — All original API repositories (`api.types.ts`, `audits.repository.ts`, `auth.repository.ts`, `shopify.repository.ts`, `google.repository.ts`, `analytics.repository.ts`, `pagespeed.repository.ts`, `onboarding.repository.ts`, `dashboard/dashboard.repository.ts`, `findings.repository.ts`, `fixCenter.repository.ts`, `integrations.repository.ts`, `aiDiscovery.repository.ts`, `aiVisibility.repository.ts`, `indexCoverage.repository.ts`, `publishing.repository.ts`, `keywords.repository.ts`, `contentStudio.repository.ts`, `productFields.repository.ts`, `productImages.repository.ts`, `notifications.repository.ts`, `pageSettings.repository.ts`, `reports.repository.ts`, `user.repository.ts`, `seo/subpillar.repository.ts`)
- `frontend/src/components/auth/` & `frontend/src/layouts/AuthLayout.tsx` & `frontend/src/pages/auth/OpenFromShopify.tsx` — Adapted from deleted Tailwind utilities to native Polaris Web Components 2.0 (`<s-section>`, `<s-banner>`, `<s-text-field>`, `<s-button>`, `<s-stack>`) and inline/`.rv-app` layout styling
- `frontend/src/test/setup.ts` & original unit test suites under `src/data/*.test.ts` and `src/lib/lazyPage.test.tsx`

---

## 4. Real Data Synchronization (`frontend/src/state/backendSync.ts` & `store.tsx`)

- **`createEmptyLiveState(user)`**: Creates a clean, unmeasured baseline (`store.name: ''`, `products: []`, `scans: []`, `scoreHistory: []`, all sub-areas `'not-measured'`, all results `'unknown'`). Prevents `"Northline Home"` fixture data from flashing or appearing as real merchant data during live sessions.
- **`hydrateLiveState(user)`**: Runs parallel `Promise.allSettled` fetches across `/stores/current`, `/shopify/status`, `/onboarding`, `/dashboard/summary`, `/reports/audits`, `/findings`, `/ai-fixes/history`, `/integrations`, `/google/status`, `/google/ga4/status`, `/pagespeed/status`, `/ai-discovery/*`, `/publishing/*`, `/research/keywords/*`, `/content-studio/drafts`, and `/notifications`, mapping server payloads into `DemoState`.
- **`syncActionToBackend(action, predicted, refresh)`**: Forwards live UI mutations (`START_SCAN`, `ONBOARDING_COMPLETE`, `KEYWORDS_TRACK`, `KEYWORDS_UNTRACK`, `PROMPT_ADD`, `PROMPT_REMOVE`, `PROMPT_RUN`, `AI_GENERATE_INDEXNOW_KEY`, `BOT_TEST`, `RUN_SPEED_TEST`, `INSPECT_URLS`, `SYNC_SHOPIFY`, `DISCONNECT`, `UNDO`, `AREA_SAVE`) to the backend and triggers live re-hydration.
- **Persistence guard**: When authenticated (`isLive === true`), `StoreProvider` bypasses writing fixture state to `localStorage` (`rankvora.demo.state.v40`).

---

## 5. Backend Coverage Gaps (Not Created — Backend Untouched)

The following source UI modules/tabs have no corresponding backend endpoints in `backend/src/app.ts`; their frontend views remain intact using unmeasured/empty live defaults when unbacked, without inventing mock APIs:

1. **Billing (`/billing`)** — No `/api/billing` endpoint exists in backend (`planId` defaults cleanly to `'free'`).
2. **Support Tickets (`/support`)** — No support ticketing endpoint exists (`tickets` defaults to `[]`).
3. **External Connector Tabs in Integrations**:
   - **Microsoft Clarity (`clarity`)**, **Bing Webmaster Tools (`bing`)**, **Google Merchant Center (`gmc`)**, **Google Business Profile (`gbp`)**, **Keyword & Backlink Data (`kw`)** have no OAuth/connector endpoints in `backend/` and show as not connected (`skipped` / `disconnected`).
4. **Additional SEO Audit Tabs**: `backlinks`, `headings`, `social-previews`, `international`, and `local-seo` remain visible in navigation and show `'Not measured'` unless backend checks populate rows for them.

---

## 6. Verification Summary

- **TypeScript + Vite Production Build (`$env:VITE_SHOPIFY_API_KEY='test-key'; npm run build`)**: Passed cleanly (`dist/` built in 2.37s, 0 TypeScript errors).
- **Vitest Suite (`npm test`)**: **9 / 9 test files passed, 75 / 75 tests passed**:
  - `src/state/backendSync.test.ts` (3 tests)
  - `src/App.test.tsx` (11 tests)
  - `src/lib/lazyPage.test.tsx` (4 tests)
  - `src/data/onboarding.repository.test.ts` (12 tests)
  - `src/data/search.test.ts` (10 tests)
  - `src/data/notifications.repository.test.ts` (18 tests)
  - `src/data/fixBounds.test.ts` (5 tests)
  - `src/data/pageSettings.registry.test.ts` (10 tests)
  - `src/data/catalog.repository.test.ts` (2 tests)
- **Backend Safety (`git status -sb -- backend/`)**: Completely untouched (`## main...origin/main`).
- **Source Project (`M:\projects\rankvora-ai-ui-main`)**: Untouched.
