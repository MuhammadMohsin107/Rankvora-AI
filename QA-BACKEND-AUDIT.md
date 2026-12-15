# Rankvora AI — Backend QA audit (endpoint coverage, findings, gaps)

Generated from the audit workflow wf_9add36dd-eb8. Local, in-memory only. Nothing committed.

## Endpoint coverage (209 unique method+path rows)

| Route | Method | Auth | Tenant isolation | Test status | Evidence |
|---|---|---|---|---|---|
| /api/health | GET | public (liveness probe) | n/a, global | PASS | AUTH: 200 {status:'ok',database:'connected'}. routes/health.ts:10 |
| /api/auth/shopify/embedded | POST | public by design: needs `Authorization: Bearer <Shopify ID token>`, rateLimit 30/min/IP | identity is the shop in the verified ID token | PASS | AUTH: no token 401 AUTHENTICATION_REQUIRED; garbage 401 SHOPIFY_ID_TOKEN_INVALID plus retry header; IC-006 repro drives the full open with a Shopify stand-in; existing shopify-embedded.test.ts (15 refs) |
| /api/shopify/open | POST | public, rateLimit 20/min/IP | none (anonymous). Reveals only installed:true/false for a shop | PASS | VAL: valid handle -> admin.shopify.com URL; installed shop -> own admin URL; 8 hostile values -> 400; unknown key -> 400; 429 RATE_LIMITED with Retry-After; existing shopify-open.test.ts |
| /api/shopify/install | GET | authenticate | getCurrentStoreId; storeId is NOT accepted (IC-007) | PARTIAL | VAL: returns authorize URL on the named shop with signed state; evil hosts -> 400. TEN: ?storeId -> 400 (IC-007). AUTH 401 |
| /api/shopify/callback | GET | public by necessity (Shopify redirect): OAuth HMAC plus signed state | state JWT carries userId+storeId, re-checked through getCurrentStoreId | PASS | AUTH: no params -> 302 to /integrations?shopify=failed&reason=invalid_callback; ?error=access_denied -> cancelled; hostile ?error reflected as 'failed'; existing shopify-account.test.ts callback suite |
| /api/shopify/status | GET | authenticate | getCurrentStoreId (owner scoped) | PASS | VAL: connected state, scopes listed, no token field. TEN 404 for foreign storeId. AUTH 401 |
| /api/shopify/sync | POST | authenticate | getCurrentStoreId | PARTIAL | TEN 404 foreign store; AUTH 401; VAL unknown query 400; probe: Shopify unreachable -> 502 SHOPIFY_SYNC_FAILED. Happy path not run (needs full catalogue stand-in). IC-009 no rate limit |
| /api/shopify/disconnect | POST | authenticate | getCurrentStoreId | PARTIAL | VAL: 200 not_connected, then the same token is 401 SHOPIFY_NOT_INSTALLED (IC-011). TEN 404 foreign store |
| /api/shopify/webhooks/app-uninstalled | POST | public, HMAC-SHA256 over raw body (X-Shopify-Hmac-Sha256) | shop from unsigned X-Shopify-Shop-Domain header (IC-008) | PASS | AUTH: no/wrong/tampered signature 401 SHOPIFY_WEBHOOK_HMAC_INVALID; signed without shop header 400; signed for unknown shop 200 empty; text/plain content type 401 |
| /api/shopify/webhooks/app-scopes-update | POST | public, HMAC over raw body | header shop domain (IC-008) | PASS | AUTH same five-case HMAC matrix; existing shopify-embedded.test.ts (2 refs) checks scope update |
| /api/shopify/webhooks/customers-data-request | POST | public, HMAC over raw body | header shop domain | PASS | AUTH HMAC matrix + signed unknown shop -> 200 |
| /api/shopify/webhooks/customers-redact | POST | public, HMAC over raw body | header shop domain | PASS | AUTH HMAC matrix + signed unknown shop -> 200 |
| /api/shopify/webhooks/shop-redact | POST | public, HMAC over raw body | header shop domain plus body shop_id; erasure refuses installed or reused addresses | PASS | AUTH HMAC matrix + signed unknown shop -> 200 'nothing-held'; existing shop-redact.test.ts |
| /api/link-scans | POST | authenticate then rateLimit 6/min | getCurrentStoreId | PASS | VAL: 202 then 409 while active; 429 reached; TEN 404; AUTH 401; existing link-scan.test.ts |
| /api/link-scans/latest | GET | authenticate | getCurrentStoreId + connected shop filter | PASS | TEN 404 foreign; B's list has none of A's; existing link-scan.test.ts (5 refs) |
| /api/link-scans/:id | GET | authenticate | ownScan: id AND store | PASS | TEN: B reading A's scan id -> 404, A reads own 200; VAL abc -> 400 |
| /api/link-scans/:id/links | GET | authenticate | ownScan | PASS | TEN 404 for A's scan; existing link-scan.test.ts covers filters and paging |
| /api/link-scans/:id/links/:urlId/sources | GET | authenticate | ownScan plus urlId within scan | PASS | AUTH 401; TEN 404; existing link-scan.test.ts |
| /api/link-scans/:id/export | GET | authenticate | ownScan | PARTIAL | TEN: A's scan export -> 404 for B; no row cap (IC-013); CSV cells not formula-defused (IC-005) |
| /api/link-scans/:id/cancel | POST | authenticate | ownScan; update guarded by status | PASS | TEN: B cancel on A's completed scan -> 404, row unchanged |
| /api/google/auth-url | GET | authenticate | getCurrentStoreId, store signed into state | PARTIAL | AUTH 401; TEN 404; VAL unknown query 400. Happy path not run (Google not configured in tests) |
| /api/google/callback | GET | public by necessity (Google redirect), signed state | state | PARTIAL | AUTH: bare call -> 302, never JSON/500; existing shopify-embedded.test.ts (4 refs) |
| /api/google/status | GET | authenticate | getCurrentStoreId | PARTIAL | AUTH 401, TEN 404, VAL 400 sweeps only |
| /api/google/sites | GET | authenticate | getCurrentStoreId | PARTIAL | sweeps only |
| /api/google/site | POST | authenticate | getCurrentStoreId (valid body used in TEN) | PARTIAL | TEN 404 with valid body {siteUrl}; AUTH 401 |
| /api/google/performance | GET | authenticate | getCurrentStoreId | PARTIAL | sweeps only |
| /api/google/disconnect | POST | authenticate | getCurrentStoreId | PARTIAL | sweeps only |
| /api/google/ga4/status | GET | authenticate | getCurrentStoreId | PARTIAL | sweeps only |
| /api/google/ga4/properties | GET | authenticate | getCurrentStoreId | PARTIAL | sweeps only |
| /api/google/ga4/property | POST | authenticate | getCurrentStoreId | PARTIAL | TEN 404 with valid body {propertyId} |
| /api/google/ga4/performance | GET | authenticate | getCurrentStoreId | PARTIAL | sweeps only |
| /api/pagespeed/status | GET | authenticate | getCurrentStoreId | PARTIAL | sweeps only; existing pagespeed.test.ts is service-level |
| /api/pagespeed/run | POST | authenticate | getCurrentStoreId; URL from store record | PARTIAL | sweeps only; no rate limit on route (cost) |
| /api/pagespeed/run-page | POST | authenticate | getCurrentStoreId; only handle used on the store's own host | PARTIAL | TEN 404 with valid body |
| /api/users/me | GET | authenticate | own user id from token | PASS | VAL/TEN: returns caller's row (id = caller); no credential column exists (publicUser.ts) |
| /api/users/me | PUT | authenticate | own user id | FAIL | VAL passes: update, 409 EMAIL_IN_USE (case-insensitive), unknown/forbidden fields 400. FAIL: {} -> 500 (IC-001 repro), email squat (IC-006 repro), malformed JSON 500 (IC-002 repro) |
| /api/stores | GET | authenticate | stores.ownerId = caller | PASS | VAL: returns only own store, no secrets; TEN: B's list = [B's store] |
| /api/stores/current | GET | authenticate | getCurrentStoreId/findCurrentStore | PASS | VAL own store; TEN foreign storeId -> 404; bad storeId 400 |
| /api/stores/current | PUT | authenticate | resolveStore (owner scoped) | FAIL | VAL passes: valid edits saved; private/loopback/metadata/credentialed URLs 400; unknown fields (ownerId,id) 400; enum/range checks. FAIL: {} -> 500 (IC-001); dns names to private IPs accepted (IC-012). TEN 404 foreign |
| /api/stores/current/refresh-from-shopify | POST | authenticate | findCurrentStore | FAIL | IC-004 repro: Shopify unreachable -> 500 (sync gives 502). TEN 404 foreign |
| /api/stores/profile-options | GET | authenticate | n/a (static vocabulary) | PASS | VAL 200 with industries list; AUTH 401 |
| /api/onboarding | GET | authenticate | getCurrentStoreId | PASS | VAL: state returned, step 1; TEN 404; takes about 3.6 s when Shopify is unreachable (IC-009) |
| /api/onboarding/suggestions | GET | authenticate | getCurrentStoreId | PARTIAL | probe: Shopify down -> 200 {available:false, unavailableReason}; TEN 404. Happy path not run |
| /api/onboarding/step | PUT | authenticate | getCurrentStoreId | PASS | VAL: saves a draft; 10 invalid bodies 400; bad domain 400 ONBOARDING_INVALID_DOMAIN; TEN 404 with valid body |
| /api/onboarding/reopen | POST | authenticate | getCurrentStoreId | PARTIAL | probe 200; TEN 404 |
| /api/onboarding/complete | POST | authenticate | getCurrentStoreId | PASS | VAL: 400 ONBOARDING_INCOMPLETE until steps answered; TEN 404 |
| /api/integrations | GET | authenticate | integrations.storeId = resolved store | PASS | VAL sorted by provider; TEN: B sees none of A's rows |
| /api/integrations/:provider | PATCH | authenticate | (storeId, provider) after getCurrentStoreId | FAIL | VAL passes: edit stamps lastSyncedAt server-side; client lastSyncedAt 400; shopify/search-console/analytics/pagespeed 409 INTEGRATION_CONNECTOR_MANAGED; unknown provider 404. TEN: B cannot touch A's row. FAIL: {} -> 500  |
| /api/audits/capabilities | GET | authenticate | n/a (engine capabilities) | PASS | VAL lists implementedSubPillars and fixableSubPillars; AUTH 401 |
| /api/audits/run | POST | authenticate | getCurrentStoreId; unique active-job index | PASS | VAL: 202 queued, second 409 AUDIT_RUN_IN_PROGRESS, job readable; TEN 404 foreign. IC-009 no rate limit |
| /api/audits | GET | authenticate | audits.storeId | PASS | VAL limit 101 -> 400, 0 -> 400; TEN foreign 404 and B list clean |
| /api/audits/latest | GET | authenticate | audits.storeId | PASS | VAL: bad pillar 400; empty store 404 AUDIT_NOT_FOUND (IC-014); TEN 404 |
| /api/audits/latest/:pillar/:subPillar | GET | authenticate | audits.storeId | PASS | VAL: unknown pillar 400; unmeasured sub-pillar 404; bad percent-encoding 500 (IC-002) |
| /api/audits/:id/scores | GET | authenticate | audit.storeId = store | PASS | TEN: B reading A's audit id -> 404, A 200; VAL abc -> 400 |
| /api/jobs/:id | GET | authenticate | jobs.storeId = store | PASS | TEN: A's job id -> 404 for B, 200 for A; VAL abc 400. Raw row includes error text (IC-010) |
| /api/findings | GET | authenticate | findings joined to audits.storeId, latest audit | PASS | VAL: filters/enums/limit/search with SQL metachars -> 200; TEN: B list excludes A |
| /api/findings/ai-status | GET | authenticate | n/a (server capability) | PASS | probe 200 {enabled:false,model:null}; AUTH 401. No key returned |
| /api/findings/ai-fix-status | GET | authenticate | n/a | PASS | probe 200; AUTH 401 |
| /api/findings/:id | GET | authenticate | findings->audits.storeId | PASS | TEN: A's finding 404 for B, 200 for A; VAL -1/abc/huge -> 400 |
| /api/findings/:id/status | PATCH | authenticate | update restricted to findings in the store's audits | PASS | TEN: B cannot change A's finding; A can (reviewed); VAL invalid status 400 |
| /api/findings/:id/ai-recommendation | POST | authenticate | getCurrentStoreId plus finding in store | PARTIAL | probe 200 deterministic fallback (AI off); TEN 404; AUTH 401 |
| /api/findings/bulk-status | POST | authenticate | all ids must belong to store; all-or-nothing | FAIL | TEN: mixed own+foreign ids -> 404 and nothing changed; VAL body bounds. FAIL: duplicate ids -> 404 (IC-003 repro) |
| /api/findings/:id/ai-fix-plan | POST | authenticate | getCurrentStoreId plus finding in store | PARTIAL | probe 200 planned:false (AI off); TEN 404 |
| /api/findings/:id/ai-fix-proposals | GET | authenticate | proposal.storeId | PARTIAL | TEN: A's finding -> 404 for B; probe 200 [] |
| /api/ai-fixes/plan | POST | authenticate | getCurrentStoreId | PARTIAL | TEN 404 with valid body; AUTH 401 |
| /api/ai-fixes/apply | POST | authenticate then rateLimit 20/15min | getCurrentStoreId; proposals by storeId | PARTIAL | TEN 404 valid body; happy path covered by existing fix-apply.test.ts (service level). 100 kB body cap (IC-002) |
| /api/ai-fixes/decisions | POST | authenticate | proposal.storeId; returns 200 with per-id failed[] for foreign ids | PASS | TEN: B approving A's proposal -> 200, approved [], failed 'Store not found'; A's row stays proposed |
| /api/ai-fixes/history | GET | authenticate | getCurrentStoreId | PARTIAL | TEN 404, B listing clean; existing fix-history-revert.test.ts is service level |
| /api/ai-fixes/:id/revert | POST | authenticate then rateLimit 60/15min | proposal.storeId | PARTIAL | TEN: B revert of A's proposal id -> 4xx, row unchanged |
| /api/ai-fixes/:id/decision | POST | authenticate | proposal.storeId | PASS | TEN: B approve of A's proposal -> 4xx, status stays 'proposed' |
| /api/product-images/capabilities | GET | authenticate | getCurrentStoreId | PARTIAL | sweeps only |
| /api/product-images/missing | GET | authenticate | getCurrentStoreId | PARTIAL | sweeps only |
| /api/product-images/products/:productId | GET | authenticate | getCurrentStoreId | PARTIAL | sweeps only |
| /api/product-images/products/:productId/media/:mediaId | GET | authenticate | getCurrentStoreId | PARTIAL | sweeps only |
| /api/product-images/products/:productId/upload | POST | authenticate then rateLimit 60/15min (per user) | getCurrentStoreId | PARTIAL | TEN: image/png body with foreign storeId -> 404; empty/wrong type -> 415 |
| /api/product-images/products/:productId/generate | POST | authenticate then rateLimit 40/h (per user) | getCurrentStoreId | PARTIAL | TEN 404; AUTH 401 |
| /api/product-images/products/:productId/apply-generated | POST | authenticate then rateLimit 60/15min (per user) | getCurrentStoreId; signed token | PARTIAL | TEN 404 with valid body |
| /api/notifications | GET | authenticate | notifications.storeId | PASS | VAL limit 200 ok, 201/0 -> 400, bad enums 400; TEN: B list excludes A's |
| /api/notifications/read-all | PATCH | authenticate | store scoped | PASS | TEN: B's call leaves A's notification unread |
| /api/notifications/:id/read | PATCH | authenticate | id AND storeId | PASS | TEN: B on A's id -> 404, unchanged; VAL abc 400 |
| /api/notifications/read | DELETE | authenticate | store scoped | PASS | TEN: B's clear leaves A's notification in place |
| /api/notifications/:id | DELETE | authenticate | id AND storeId | PASS | TEN: B on A's id -> 404, row still exists |
| /api/page-settings/image-alt-text/template | GET | authenticate | getCurrentStoreId | PARTIAL | sweeps only; service-level image-alt-text tests exist |
| /api/page-settings/image-alt-text/template | PUT | authenticate | getCurrentStoreId | PARTIAL | TEN 404 with valid body |
| /api/page-settings/:pillar/:subPillar | GET | authenticate | getCurrentStoreId | PARTIAL | sweeps only |
| /api/page-settings/:pillar/:subPillar | PUT | authenticate | getCurrentStoreId | PARTIAL | TEN 404 with valid body |
| /api/page-settings/:slug | GET | authenticate | getCurrentStoreId | PARTIAL | sweeps only |
| /api/page-settings/:slug | PUT | authenticate | getCurrentStoreId | PARTIAL | TEN 404 with valid body |
| /api/schema/catalog | GET | authenticate | n/a (static catalogue) | PARTIAL | probe 200; AUTH 401; VAL unknown key 400 |
| /api/schema/templates | GET | authenticate | getCurrentStoreId | PARTIAL | sweeps only |
| /api/schema/templates/:type/:context | GET | authenticate | getCurrentStoreId | PARTIAL | sweeps only |
| /api/schema/templates/:type/:context | PUT | authenticate | getCurrentStoreId | PARTIAL | TEN 404 with valid body |
| /api/schema/templates/:type/:context/preview | POST | authenticate | getCurrentStoreId | PARTIAL | TEN 404 |
| /api/ai-discovery/visibility | GET | authenticate | getCurrentStoreId | PARTIAL | sweeps; existing ai-visibility.test.ts is service level |
| /api/ai-discovery/visibility/engines | PUT | authenticate | getCurrentStoreId | PARTIAL | TEN 404 valid body |
| /api/ai-discovery/visibility/run | POST | authenticate then rateLimit 30/10min (per user) | getCurrentStoreId | PARTIAL | TEN 404 valid body |
| /api/ai-discovery/sentiment | GET | authenticate | getCurrentStoreId | PARTIAL | sweeps only |
| /api/ai-discovery/sentiment | POST | authenticate then rateLimit 6/h | getCurrentStoreId | PARTIAL | TEN 404 |
| /api/ai-discovery/fanout | GET | authenticate | getCurrentStoreId | PARTIAL | sweeps only |
| /api/ai-discovery/fanout | POST | authenticate then rateLimit 10/10min | getCurrentStoreId | PARTIAL | TEN 404 valid body |
| /api/ai-discovery/competitors | GET | authenticate | getCurrentStoreId | PARTIAL | sweeps only |
| /api/ai-discovery/competitors | POST | authenticate | getCurrentStoreId | PARTIAL | TEN 404 valid body |
| /api/ai-discovery/competitors | PATCH | authenticate | getCurrentStoreId | PARTIAL | TEN 404 valid body |
| /api/ai-discovery/competitors | DELETE | authenticate | getCurrentStoreId | PARTIAL | TEN 404 with ?domain |
| /api/ai-discovery/competitors/compare | POST | authenticate then rateLimit 10/10min | getCurrentStoreId | PARTIAL | TEN 404 |
| /api/ai-discovery/settings | GET | authenticate | getCurrentStoreId | PARTIAL | sweeps only |
| /api/ai-discovery/indexnow-key | POST | authenticate | getCurrentStoreId | PARTIAL | TEN 404 |
| /api/ai-discovery/indexnow-key | DELETE | authenticate | getCurrentStoreId | PARTIAL | TEN 404 |
| /api/ai-discovery/prompt-queries | GET | authenticate | getCurrentStoreId | PARTIAL | sweeps only |
| /api/ai-discovery/prompt-queries | POST | authenticate | getCurrentStoreId | PARTIAL | TEN 404 valid body |
| /api/ai-discovery/prompt-queries/run | POST | authenticate then rateLimit 30/10min | getCurrentStoreId | PARTIAL | TEN 404 |
| /api/ai-discovery/prompt-queries/:id | PATCH | authenticate | getCurrentStoreId plus id | PARTIAL | TEN 404 valid body; features agent has IF006 prompt-query-404 repro |
| /api/ai-discovery/prompt-queries/:id | DELETE | authenticate | getCurrentStoreId plus id | PARTIAL | TEN 404 |
| /api/ai-discovery/prompt-history | GET | authenticate | getCurrentStoreId | PARTIAL | sweeps only |
| /api/ai-discovery/referrals | GET | authenticate | getCurrentStoreId | PARTIAL | sweeps only |
| /api/ai-discovery/index-coverage | GET | authenticate | getCurrentStoreId | PARTIAL | sweeps; existing index-coverage.test.ts service level |
| /api/ai-discovery/index-coverage/export | GET | authenticate | getCurrentStoreId | PARTIAL | sweeps only |
| /api/ai-discovery/index-coverage/start | POST | authenticate then rateLimit 20/h (per user) | getCurrentStoreId | PARTIAL | TEN 404 |
| /api/ai-discovery/index-coverage/batch | POST | authenticate then rateLimit 300/15min | getCurrentStoreId | PARTIAL | TEN 404 |
| /api/ai-discovery/index-coverage/recheck | POST | authenticate | getCurrentStoreId | PARTIAL | TEN 404 valid body |
| /api/ai-discovery/product-readiness | GET | authenticate | getCurrentStoreId | PARTIAL | sweeps only |
| /api/ai-discovery/product-fields | GET | authenticate then rateLimit 120/5min | getCurrentStoreId | PARTIAL | sweeps only |
| /api/ai-discovery/bots | GET | authenticate | n/a (static list) | PASS | probe 200 bot list; AUTH 401 |
| /api/ai-discovery/bot-test | POST | authenticate | getCurrentStoreId; path must stay on own host | PARTIAL | TEN 404 valid body; existing ssrf-guards.test.ts; features agent IF003 |
| /api/publishing/indexnow | GET | authenticate | getCurrentStoreId | PARTIAL | sweeps; existing publishing-indexnow.test.ts |
| /api/publishing/indexnow/verify | POST | authenticate then rateLimit 20/min | getCurrentStoreId | PARTIAL | TEN 404 |
| /api/publishing/indexnow/sitemap | GET | authenticate then rateLimit 20/min | getCurrentStoreId | PARTIAL | TEN 404 |
| /api/publishing/indexnow/submit | POST | authenticate then rateLimit 20/min | getCurrentStoreId | PARTIAL | TEN 404 valid body |
| /api/publishing/indexnow/settings | PUT | authenticate | getCurrentStoreId | PARTIAL | TEN 404 valid body |
| /api/publishing/agent-files/status | GET | authenticate then rateLimit 20/min | getCurrentStoreId | PARTIAL | TEN 404 |
| /api/publishing/agent-files | GET | authenticate then rateLimit 20/min | getCurrentStoreId | PARTIAL | TEN 404 |
| /api/publishing/schema | GET | authenticate | getCurrentStoreId | PARTIAL | sweeps; existing publishing-schema.test.ts (11 HTTP refs) |
| /api/publishing/schema/publish | POST | authenticate then rateLimit 20/min | getCurrentStoreId | PARTIAL | TEN 404; existing publishing-schema.test.ts |
| /api/publishing/schema/check | POST | authenticate then rateLimit 20/min | getCurrentStoreId | PARTIAL | TEN 404 |
| /api/content-studio/capabilities | GET | authenticate | getCurrentStoreId | PARTIAL | TEN 404; existing content-studio.test.ts (12 HTTP refs) |
| /api/content-studio/drafts | GET | authenticate | getCurrentStoreId | PARTIAL | sweeps |
| /api/content-studio/drafts | POST | authenticate | getCurrentStoreId | PARTIAL | TEN 404 valid body |
| /api/content-studio/drafts/:id | GET | authenticate | getCurrentStoreId plus 16-hex id | PARTIAL | TEN 404 |
| /api/content-studio/drafts/:id | PUT | authenticate | getCurrentStoreId | PARTIAL | TEN 404 valid body |
| /api/content-studio/drafts/:id | DELETE | authenticate | getCurrentStoreId | PARTIAL | TEN 404 |
| /api/content-studio/drafts/:id/review | POST | authenticate | getCurrentStoreId | PARTIAL | TEN 404 |
| /api/content-studio/drafts/:id/publish | POST | authenticate then rateLimit 30/15min | getCurrentStoreId | PARTIAL | TEN 404 valid body |
| /api/content-studio/drafts/:id/check | POST | authenticate | getCurrentStoreId | PARTIAL | TEN 404 |
| /api/content-studio/drafts/:id/release | POST | authenticate | getCurrentStoreId | PARTIAL | TEN 404 |
| /api/content-studio/ai-draft | POST | authenticate then rateLimit 40/h | getCurrentStoreId | PARTIAL | TEN 404 valid body |
| /api/content-studio/preview | POST | authenticate | none: renders caller's markup only | PARTIAL | TEN: foreign storeId accepted (200, no store data) |
| /api/content-studio/blogs | GET | authenticate | getCurrentStoreId | PARTIAL | TEN 404 |
| /api/content-studio/resources | GET | authenticate | getCurrentStoreId | PARTIAL | TEN 404 with ?type=product |
| /api/content-studio/resources/:type/:resourceId | GET | authenticate | getCurrentStoreId | PARTIAL | TEN 404 |
| /api/research/keywords/queries | GET | authenticate | getCurrentStoreId | PARTIAL | TEN 404; existing keyword-research.test.ts (8 HTTP refs) |
| /api/research/keywords/tracked | GET | authenticate | getCurrentStoreId | PARTIAL | TEN 404 |
| /api/research/keywords/tracked | POST | authenticate | getCurrentStoreId | PARTIAL | TEN 404 valid body |
| /api/research/keywords/tracked | DELETE | authenticate | getCurrentStoreId | PARTIAL | TEN 404 with ?keyword |
| /api/research/keywords/ideas | POST | authenticate then rateLimit 30/h (per user) | getCurrentStoreId | PARTIAL | TEN 404 |
| /api/speed-help/images | GET | authenticate then rateLimit 120/5min | getCurrentStoreId (inline) | PARTIAL | TEN 404; existing speed-help.test.ts service level |
| /api/speed-help/images/:mediaId/file | GET | authenticate then rateLimit 120/15min | getCurrentStoreId | PARTIAL | TEN 404 |
| /api/speed-help/theme | GET | authenticate then rateLimit 20/5min | getCurrentStoreId | PARTIAL | TEN 404 |
| /api/dashboard/summary | GET | authenticate | getCurrentStoreId; audits.storeId | PARTIAL | VAL: empty store 404 AUDITS_NOT_FOUND (IC-014); TEN 404 foreign; probe 200 with seeded audit (not asserted) |
| /api/dashboard/signals | GET | authenticate | getCurrentStoreId | PASS | TEN 404; probe 200 with honest 'not configured' cards; existing dashboard-signals.test.ts |
| /api/reports/trend | GET | authenticate | getCurrentStoreId | PASS | probe 200; limit 0 -> 400; TEN 404; existing report-pages.test.ts |
| /api/reports/comparison | GET | authenticate | audits looked up within store | PASS | probe: same ids 400 SAME_ANALYSIS; other tenant's previousId 404; TEN 404 |
| /api/reports/audits | GET | authenticate | audits.storeId | PASS | VAL limit 101 -> 400; TEN B list clean |
| /api/reports/audits/:id | GET | authenticate | audit in store | PASS | TEN: A's audit id -> 404 for B; VAL abc 400 |
| /api/reports/export | GET | authenticate | audit lookups within store | FAIL | TEN: foreign auditId 404; CSV 200 with BOM and attachment filename built from a slugged name. FAIL: formula cells not defused (IC-005 repro) |
| /api/client-errors | POST | authenticate | keyed on userId | PASS | VAL: valid -> 204; 8 malformed bodies -> 400; flood of 14 still 204; existing client-error.test.ts |
| /api/csp-report | POST | public (browser reports carry no credentials); rateLimit 30/min/IP, 8 kB cap | n/a, never stored | PASS | AUTH: good report, junk and 20 kB body all 204; query/id_token stripped in log line ('?id_token=SECRET' not logged); existing csp-report.test.ts |
| /api/shopify/status (representative authenticated route) | GET | authenticate | Token to shop to owner; ?storeId of another account gives 404 | PASS | qa-auth-shopify-session-token.test.ts HTTP suite (tenant A vs B, storeId switch refused, header-scheme junk refused). No token or ciphertext in the response (qa-auth-shopify-oauth.test.ts). |
| /api/shopify/webhooks/customers-data-request and /customers-redact | POST | HMAC over raw body | Acknowledgement and stamp only | PASS | qa-auth-shopify-webhooks.test.ts: bad signature gives 401; valid gives 200 empty; twice is harmless. Code only stamps lastWebhookAt (services/shopify-webhook.service.ts:87-95), on the stated premise that no customer PII  |
| Body parsing on webhooks | POST | n/a | n/a | FAIL | Probe: a 200 kB body or malformed JSON on a webhook returned 500 with a stack-bearing error log, even with no signature. Same root cause as the other agent's IF001. Cause: express.json (app.ts:89) throws before any HMAC  |
| CORS (app.ts:57-69) | ANY | n/a | n/a | PASS | qa-auth-shopify-general.test.ts: only FRONTEND_URL and localhost:5173 get ACAO plus credentials; evil, null, suffix-trick, https-variant, admin.shopify.com and myshopify origins get none; foreign preflight grants nothing |
| /api/findings, /api/findings/:id, /:id/status, /bulk-status, /:id/ai-fix-proposals, /:id/ai-recommendation, /:id/ai-fix-plan | GET/PATCH/POST | ID token (authenticate) | store from getCurrentStoreId; id joined to audits.store_id; bulk is all-or-nothing | PASS | qa-tenant-isolation-records.test.ts: B's calls with A's ids return 404 with no A data, and A's snapshot is unchanged. Control calls as A succeed. finding.service.ts:121-170. Shop-swap exception: TI-001. |
| /api/audits/*, /api/reports/*, /api/dashboard/*, /api/jobs/:id | GET/POST | ID token | store-scoped; audits additionally guarded by connected shop | PASS | qa-tenant-isolation-records.test.ts: A's audit, job and report ids return 404 for B, and the 'not yours' answer is identical to 'does not exist'. audit.service.ts:48, report.service.ts:118, job.service.ts:180. |
| /api/notifications/* | GET/PATCH/DELETE | ID token | every read, update and delete has a store predicate | PASS | B's read, read-all, delete and clear-read leave A's rows untouched (records test and addressing test). |
| /api/ai-fixes/* (plan, apply, decisions, :id/decision, :id/revert, history) | GET/POST | ID token | proposals loaded by (store_id, id); manual fixes verify the finding via getFinding | PASS | B's approve, reject, apply and revert on A's proposal ids change nothing (snapshot equal). The bulk route answers 200 with failed[]. fix-apply.service.ts:651, ai-fix.service.ts:832. |
| /api/link-scans/* | GET/POST | ID token | ownScan(userId,scanId,storeId); url rows via scan.id | PASS | B gets 404 on A's scan, links, sources, export and cancel. link-scan.service.ts:168-170,254. |
| /api/integrations*, /api/google/*, /api/shopify/status\|sync\|disconnect | GET/PATCH/POST | ID token | store-scoped; B's disconnect removes only B's connection | PARTIAL | records test: no response to B or A carries any token or ciphertext. B's disconnect leaves A's connection and sign-in intact. Google callback ownership gap: TI-005. |
| /api/page-settings/*, /api/schema/templates/*, /api/onboarding/*, /api/stores/current, /api/users/me | GET/PUT/POST | ID token | keyed by (store_id, slug\|type\|context); users by the authenticated id | PASS | B writes to the same slug and schema type land under B (A's row byte-identical). Body keys storeId, ownerId and id are 400 (strict schemas). |
| /api/ai-discovery/*, /api/research/*, /api/publishing/*, /api/content-studio/* | GET/POST/PUT/PATCH/DELETE | ID token | prompt queries by (id, store_id); drafts, keywords and competitors are per-store 'sys:' documents | PASS | B's patch and delete on A's prompt query id and draft id (get, put, delete, review, publish, check, release) are refused or no-ops. A's markers never appear in B's responses. |
| /api/shopify/webhooks/{app-uninstalled,app-scopes-update,customers-data-request,customers-redact,shop-redact} | POST | HMAC over the raw body, no session | tenant = X-Shopify-Shop-Domain header, exact match, only after the HMAC passes | PASS | qa-tenant-isolation-webhooks-oauth.test.ts: unsigned, wrong, other-secret, other-body and hex signatures are 401 on all 5 topics and change nothing. A signed webhook for B changes only B. shop/redact is a no-op for an in |
| Authentication: Authorization Bearer ID token (all authenticated routes) | ANY | HS256 ID token | identity only from the verified token | PASS | qa-tenant-isolation-addressing.test.ts (39 tests): 13 storeId shapes, headers, cookies and body ids are ignored or refused. Forged, alg=none, expired, wrong-aud, iss≠dest and look-alike-host tokens are 401. Uninstalled a |
| /api/link-scans (POST, GET /latest, GET /:id, /:id/links, /:id/export, /:id/cancel) | POST/GET | authenticate on the whole router | ownScan() scopes by resolved store; foreign scan id gives 404 on read, export and cancel and the scan keeps running | PARTIAL | qa-background-link-scan-lifecycle.test.ts (12 tests): 5 concurrent starts give one 202 and four 409 LINK_SCAN_IN_PROGRESS; cancel idempotent; cancelled scan not resurrected by a late batch. Start limit is per caller addr |
| cron */30 * * * * -> worker.ts scheduled() | CRON | Cloudflare-internal only; no HTTP route can trigger it (/__scheduled gets the API JSON 404) | each store is processed with its own row; auto-analysis passes store.ownerId to createAuditJob (owner-scoped) | PASS | qa-background-worker-entry.test.ts: Workflow created once per due store with params exactly {jobId}; id matches ^audit-<id>-<8 hex>$; due-ness judged at scheduledTime; a refused Workflow create leaves the job failed and  |
| AuditWorkflow.run (Workflow instance) | WORKFLOW | internal binding; instances are created only by useAuditRunStarter / useLinkScanStarter | jobId/linkScanId only; storeId read from the DB row (extra payload fields ignored, tested) | PARTIAL | qa-background-worker-entry.test.ts: step 'run audit' options are exactly {retries:{limit:0,delay:'1 second'},timeout:'30 minutes'}; job ends terminal; no credential in logs or job.error. FAIL cases: a failing or timed-ou |
| RateLimiter Durable Object hit()/alarm() | DO | internal; worker.ts hashes limiter name and key with sha256, so no IP or email in the DO name | n/a (counter per limiter and key) | PASS | qa-background-worker-entry.test.ts: fixed-window counts 1..n, one alarm per window, new window exactly at resetAt, alarm deleteAll; cloudflare/rate-limiter.ts:25-37. Real DO single-threading not testable locally. |
| server.ts timers (auto-analysis, weekly summary) and boot close-out | TIMER | n/a | same service functions as the cron | PARTIAL | qa-background-node-timers.test.ts on mock timers: double start is a no-op, first sweep only after the start delay, interval sweeps do not duplicate an active run, failInterruptedJobs closes queued and running and leaves  |
| GET /api/dashboard/summary | GET | authenticate (Shopify ID token); MOCK_AUTH only in NODE_ENV=development | store resolved by ownerId; latest engine audit only; refuses other shop (AUDIT_STALE_STORE) | PASS | dashboard.service.ts:13-49. qa-data-integrity-roundtrip.test.ts proves latest.overallScore equals the stored audit row, scores equal audit_scores rows, a repeated read is identical, and merchant B gets 404 AUDITS_NOT_FOU |
| GET /api/dashboard/signals | GET | authenticate | store-scoped; each signal isolated | PASS | dashboard-signals.service.ts header and mobileSpeedSignal/aiMentionSignal. Existing tests/dashboard-signals.test.ts covers the unavailable states. Probe DI-007 shows the mobile LCP card can use a stale prior-storefront P |
| GET /api/findings, /api/findings/:id, /api/findings/priority | GET | authenticate | audit.storeId filter; cross-tenant returns 404/empty (proved). Stale-shop guard missing (DI-001) | PARTIAL | finding.service.ts:64,102,121. Round trip proved list equals stored findings; qa-data-integrity-repro-DI001 fails for the stale-shop case. |
| GET /api/reports/* and CSV export | GET | authenticate | engineAuditsOf(storeId) + shop rule; foreign audit id gives REPORT_NOT_FOUND | PARTIAL | report.service.ts. qa-data-integrity-report-compare.test.ts proves null/'Not measured' semantics, comparison gone/notRechecked, trend excludes placeholder 0. CSV text cells are not formula-neutralised (DI-005). |
| GET /api/audits/latest, /api/audits/:id/scores, /api/audits/sub-pillar | GET | authenticate | store-scoped; latest and sub-pillar guard the shop rule; list and by-id do not | PASS | audit.service.ts:18-60,141-215. Round trip proves per-sub-pillar totals/findings equal DB rows and unavailable sub-pillars carry unavailableReason. |
| GET/POST /api/research/* (keywords) | GET/POST | authenticate | per-store page_settings documents; proved A vs B | PARTIAL | keyword-research.service.ts. qa-data-integrity-research-roundtrip.test.ts: with no Google, console.state='not_configured', no clicks/impressions/position, no ideas without AI (AI_NOT_CONFIGURED). Concurrent add loses a k |
| GET /api/ai-visibility, /api/ai-discovery/* | GET/POST | authenticate | storeId in every query; proved B sees none of A's answers | PASS | ai-visibility.service.ts, prompt-history.service.ts, competitor.service.ts. Research-roundtrip test: empty store has null rates and no series, 1 answer is provisional, competitor answers before addedAt are not counted. D |
| POST /api/jobs (audit run) -> runner.persistAudit | POST | authenticate | job.storeId; audit rows written in one batch with the audit | PASS | runner.ts:184-312. Round trip: stored pillar and overall scores are recomputable from the stored sub-pillar rows, metadata.resourceCounts equals the snapshot, two stores' audits do not mix. |
| ALL routes (hostile path ids) | ANY | per route | not the focus; store is resolved from the signed-in user | PASS | qa-resilience-http-edge.test.ts. 16 hostile ids (abc, -1, 0, 1.5, 1e3, 0x10, >2^53, SQL metacharacters, %00, 3000 chars, bad percent-encoding, ../, script tags) never produce a 5xx on any route from listRoutes(). The dat |
| ALL GET routes (hostile query strings) | GET | signed in | n/a | PASS | qa-resilience-http-edge.test.ts. limit[]=1, limit[a][b], page=-1, page=1e17, limit=1e9, limit=NaN, storeId[]=1, duplicate storeId and a 20 000-character query: no 5xx. limit=1e9, 0, negative and 1000000 are 400. 20 000 c |
| All write routes (bodies) | POST/PUT/PATCH/DELETE | signed in and anonymous | n/a | PASS | qa-resilience-error-handler.test.ts and qa-resilience-http-edge.test.ts. Wrong field types, missing fields, extra fields (strict schemas), __proto__/constructor keys, empty body, form-encoded and text/plain bodies, and h |
| ALL routes (malformed JSON, oversize, charset, content-encoding) | POST/PUT | anonymous and signed in | n/a | PASS | qa-resilience-edge-repro-RE001-body-parser-errors-are-500.test.ts, 98/98 passing in the working tree: malformed JSON, bare null/string/number, a body over 100 kb (413 PAYLOAD_TOO_LARGE), unsupported charset and content-e |
| POST /api/product-images/products/:id/upload | POST | signed in, per-user rate limit | store from user | PASS | qa-resilience-http-edge.test.ts. Missing or wrong type, empty body and non-image bytes give 415. A PNG labelled JPEG or one with absurd dimensions is refused before Shopify is contacted. A body over 20 MB is 413 IMAGE_TO |
| Duplicate submissions (/api/audits/run, /api/link-scans, tracked questions, competitors, settings upserts, PUT /api/users/me) | POST/PUT | signed in | n/a | PASS | qa-resilience-http-edge.test.ts. Concurrent double start of an audit or link scan gives one accepted and the rest a clean 409. Concurrent duplicate tracked question or competitor gives one 201 and the rest 409. Idempoten |
| Unknown paths, wrong methods, auth header edge cases, CORS | ANY | n/a | n/a | PASS | qa-resilience-http-edge.test.ts. Unknown path or wrong method gives JSON 404 with a request id. Missing, malformed or forged Authorization gives JSON 401 on every authenticated route. A non-allow-listed Origin gets no CO |
| Error handler middleware/error.ts | n/a | n/a | n/a | PASS | qa-resilience-error-handler.test.ts, 12/12. ApiError (sync and async), validation errors, and sync Error, async rejection, string and plain-object throws all give clean JSON. No stack, file path, SQL value, e-mail or sec |
| DB failure (GET /api/notifications, writes, authenticate) | GET/POST | signed in | n/a | PASS | qa-resilience-database-failure.test.ts, 3/3. A dropped table gives JSON 500 plus requestId with no SQL or values, other routes keep working and it recovers. A failing write is a clean error, not a hang or a 200. A failin |
| POST /api/pagespeed/run, POST /api/pagespeed/run-page, GET /api/pagespeed/status | POST/GET | signed in | store from user | PASS | qa-resilience-pagespeed.test.ts, 8/8. Network error, 429, 500 HTML, garbled 200, empty JSON and a JSON null each give 502 PAGESPEED_RUN_FAILED with a readable sentence. No key or upstream text leaks. Every Google request |
| POST /api/shopify/sync and ShopifyClient (all Shopify-backed routes) | POST | signed in, 6/min and 30/h per user | store from user | PARTIAL | qa-resilience-shopify-client.test.ts (18/18) and qa-resilience-shopify-revoked-token.test.ts (6/6) pass. A permanent 5xx makes at most maxRetries+1 requests with bounded growing backoff. 4xx other than 429 is never retri |
| POST /api/ai-fixes/apply | POST | signed in, 20 per 15 min per IP (see IF-011) | store predicate in query | FAIL | qa-resilience-edge-repro-RE010-apply-no-circuit-breaker.test.ts. With a 401 from Shopify, 4 rows make 5 calls, the response is HTTP 200 with failed:4, and every row is permanently status 'failed' (no 409). With a 503 out |
| GET /api/google/status, /sites, /ga4/*, Search Console and Analytics reads | GET | signed in | store from user | FAIL | qa-resilience-edge-repro-RE003-google-transient-failures.test.ts, 0/4. A Google 5xx or dropped connection while renewing a token is reported as 401 GOOGLE_RECONNECT_REQUIRED and flips both integrations to needs_attention |
| GET /api/google/callback | GET | anonymous (state-bound) | state | PASS | Scratch probe, since deleted. code[]/state[] arrays, error[a]=b, duplicate params, no params and a 10 kB state all give a 302 to the frontend with google=failed and a reason code (GOOGLE_NOT_CONFIGURED in the test env).  |
| PUT /api/page-settings/:slug | PUT | signed in | store from user | FAIL | qa-resilience-edge-repro-RE006-page-settings-unbounded-rows.test.ts. 120 distinct slugs of 150 characters or more with ~90 kb each are all accepted (about 10.8 MB for one store), with no row cap or rate limit. A slug wit |
| POST /api/csp-report | POST | anonymous, 30/min per IP | n/a | PASS | Scratch probe. Content-Type application/csp-report with malformed JSON gives 204. The same bytes sent as application/json give 400 {error:'Invalid JSON'}, because the global parser runs first. This is cosmetic and browse |

## Findings (84 + 7 from coverage critic)

| ID | Sev | Verdict | Outcome | Title | File |
|---|---|---|---|---|---|
| IC-006 | P1 | NEEDS_APPROVAL | - | Any merchant can park another person's email on their own account and block that person's first sign-up | backend/src/services/user.service.ts:26 |
| IC-001 | P2 | CONFIRMED | FIXED | An edit with nothing to change returns 500 on PUT /users/me, PUT /stores/current and PATCH /integrations/:provider | backend/src/services/user.service.ts:37 |
| IC-002 | P2 | CONFIRMED | FIXED | Malformed JSON, oversized bodies, a `null` body and bad percent-encoding return 500 instead of 400/413 | backend/src/middleware/error.ts:24 |
| IC-003 | P2 | CONFIRMED | FIXED | POST /api/findings/bulk-status with a repeated id is answered 404 'not found' although every id is real | backend/src/services/finding.service.ts:156 |
| IC-004 | P2 | CONFIRMED | FIXED | POST /api/stores/current/refresh-from-shopify returns 500 when Shopify is unreachable (sync returns a clean 502) | backend/src/services/store-profile.service.ts:225 |
| IC-005 | P3 | CONFIRMED | FIXED | The report CSV export does not neutralise spreadsheet formulas (the store name is written raw) | backend/src/services/report.service.ts:464 |
| IC-007 | P3 | CONFIRMED | FIXED | GET /api/shopify/install cannot be pointed at a store: storeId is rejected although the handler resolves one | backend/src/schemas/shopify.schema.ts:9 |
| IC-008 | P3 | REFUTED | - | Webhooks trust the unsigned X-Shopify-Shop-Domain header and have no rate limit or body/shop cross-check | backend/src/controllers/shopify.controller.ts:149 |
| IC-009 | P3 | CONFIRMED | FIXED | Costly Shopify-backed actions have no rate limit or cooldown | backend/src/routes/shopify.ts:47 |
| IC-010 | P3 | CONFIRMED | FIXED | Internal error text can reach the merchant through GET /api/jobs/:id | backend/src/services/job.service.ts:62 |
| IC-011 | P3 | NEEDS_APPROVAL | - | POST /api/shopify/disconnect (no UI caller for Shopify) logs the caller out of the API immediately | backend/src/services/shopify-oauth.service.ts:570 |
| IC-012 | P3 | REFUTED | - | Save-time storefront URL check is literal-only: names that resolve to private IPs are accepted | backend/src/schemas/store.schema.ts:9 |
| IC-013 | P3 | UNVERIFIABLE | - | Link-scan CSV export reads every problem row into memory with no cap | backend/src/services/link-scan.service.ts:310 |
| IC-014 | P3 | NEEDS_APPROVAL | - | 'No audit yet' is a 404 on dashboard, audits/latest and reports, but a 200 with nulls on link-scans/latest | backend/src/services/dashboard.service.ts:30 |
| IF-001 | P2 | CONFIRMED | ALREADY_FIXED | Malformed or oversized JSON body is answered 500 (not 400 or 413), before authentication | backend/src/middleware/error.ts:24 |
| IF-002 | P2 | CONFIRMED | FIXED | Two Shopify-backed read routes turn any Shopify failure into a 500 (and never say 'reconnect') | backend/src/services/schema-template.service.ts:151 |
| IF-003 | P2 | CONFIRMED | FIXED | Publishing fetches (IndexNow key file, sitemap, agent files, schema check) are not DNS-guarded: a storefront host that resolves to a private IP is requested | backend/src/services/storefront-publishing.ts:151 |
| IF-008 | P2 | CONFIRMED | FIXED | Index-coverage sitemap reader requests arbitrary child-sitemap URLs and follows redirects with no network guard | backend/src/services/url-inspection.service.ts:240 |
| IF-004 | P2 | CONFIRMED | FIXED | AI planning and PageSpeed routes spend paid or quota-limited calls with no rate limit | backend/src/routes/ai-fixes.ts:27 |
| IF-005 | P3 | CONFIRMED | FIXED | Deeply nested schema template (~1,000+ levels) passes the 100 kb body limit and crashes zod with a 500 RangeError | backend/src/schemas/schemaTemplate.schema.ts:34 |
| IF-006 | P3 | CONFIRMED | FIXED | PATCH/DELETE of an unknown or foreign prompt-question id answers 200 (the 404 is dead code) | backend/src/services/ai-discovery.service.ts:221 |
| IF-007 | P3 | CONFIRMED | FIXED | Generic page-settings PUT bypasses the alt-text template validation (stored under the plain slug 'image-alt-text.template') | backend/src/schemas/pageSettings.schema.ts:5 |
| IF-009 | P3 | CONFIRMED | FIXED | Google OAuth state is replayable for 10 minutes and the callback does not re-check that state.sub still owns state.storeId | backend/src/services/google-oauth.service.ts:200 |
| IF-010 | P3 | NEEDS_APPROVAL | - | Generic page-settings has no cap on the number of rows or their size per store | backend/src/routes/page-settings.ts:43 |
| IF-011 | P3 | CONFIRMED | FIXED | Weak outbound and size controls elsewhere: speed-help scriptSize and image download, and IP-keyed apply/revert limiters | backend/src/services/speed-help.service.ts:314 |
| IF-012 | P3 | NEEDS_APPROVAL | - | Upstream error text and (outside production) internal messages are returned in error bodies | backend/src/lib/shopify-errors.ts:20 |
| IF-013 | P3 | NEEDS_APPROVAL | - | Live Google and Shopify reads are unthrottled per request | backend/src/routes/google.ts:69 |
| IF-014 | P3 | NEEDS_APPROVAL | - | POST /api/ai-fixes/decisions answers 200 with every id in failed[] for another merchant's storeId | backend/src/services/ai-fix.service.ts:921 |
| IF-015 | P3 | NEEDS_APPROVAL | - | Staged AI image token is not single-use | backend/src/lib/images/staged-image-token.ts:55 |
| AS-001 | P1 | CONFIRMED | FIXED | OAuth install can be started for any shop, and the state is not bound to the browser: a victim's shop can be filed under an attacker's account | backend/src/controllers/shopify.controller.ts:32 |
| AS-002 | P2 | CONFIRMED | FIXED | Webhook shop identity comes from the unsigned X-Shopify-Shop-Domain header; signed body shop, topic and freshness are never checked, so a replayed delivery can erase or uninstall a different shop | backend/src/controllers/shopify.controller.ts:149 |
| AS-004 | P2 | CONFIRMED | FIXED | app/uninstalled is not idempotent or order-safe and leaves the refresh token behind | backend/src/services/shopify-webhook.service.ts:32 |
| AS-006 | P2 | NEEDS_APPROVAL | - | shop/redact for a shop whose app/uninstalled webhook was missed is skipped forever, so GDPR erasure never happens | backend/src/services/shop-erasure.service.ts:74 |
| AS-003 | P3 | CONFIRMED | FIXED | ID-token verifier does not require exp, jti or sid | backend/src/lib/shopify-id-token.ts:65 |
| AS-005 | P3 | CONFIRMED | FIXED | Hardening gaps: MOCK_AUTH honoured when NODE_ENV is unset; X-Powered-By exposed; log redactor does not mask Shopify tokens, JWTs or OAuth codes | backend/src/config/env.ts:35 |
| AS-007 | P3 | CONFIRMED | ALREADY_FIXED | Malformed or oversized JSON on a webhook (even unsigned) returns 500 and logs a stack, before any HMAC check | backend/src/app.ts:89 |
| AS-008 | P3 | CONFIRMED | FIXED | OAuth state is reusable for its 10-minute life and the callback never checks Shopify's timestamp freshness | backend/src/services/shopify-oauth.service.ts:338 |
| TI-001 | P1 | CONFIRMED | FIXED | A store re-connected to another shop keeps serving the FIRST shop's findings, fix history, notifications and signals to the new shop's staff | backend/src/services/finding.service.ts:29 |
| TI-002 | P2 | CONFIRMED | FIXED | An ID token proves a SHOP, but the request is served from the account's FIRST store | backend/src/middleware/authenticate.ts:59 |
| TI-003 | P3 | CONFIRMED | FIXED | Per-merchant limits on authenticated routes are keyed by IP, so tenants share them | backend/src/routes/ai-fixes.ts:39 |
| TI-004 | P2 | NEEDS_APPROVAL | - | Any merchant can claim any e-mail address, which then blocks that address's real owner from signing up | backend/src/schemas/user.schema.ts:5 |
| TI-005 | P3 | CONFIRMED | FIXED | Google OAuth callback files tokens under the state's storeId without re-checking ownership | backend/src/services/google-oauth.service.ts:234 |
| TI-006 | P2 | NEEDS_APPROVAL | - | Any signed-in merchant can mint a 'connect' link that attaches ANOTHER shop to THEIR account; the OAuth state is not bound to the browser or to the shop that asked | backend/src/controllers/shopify.controller.ts:32 |
| TI-007 | P3 | NEEDS_APPROVAL | - | Anonymous /api/shopify/open reveals which shops have the app installed | backend/src/services/shopify-embedded.service.ts:84 |
| TI-008 | P3 | UNVERIFIABLE | - | wrangler.jsonc top-level vars set NODE_ENV=development, which is the only gate for MOCK_AUTH | backend/wrangler.jsonc:91 |
| DB-001 | P1 | CONFIRMED | FIXED | LIKE patterns longer than D1's 50-byte limit in PageSpeed page lookup (every audit) and link-scan search | backend/src/services/pagespeed.service.ts:591 |
| DB-002 | P2 | CONFIRMED | FIXED | Concurrent first requests for a store race on onboarding_state (plain INSERT -> UNIQUE violation -> 500) | backend/src/services/onboarding.service.ts:245 |
| DB-003 | P3 | CONFIRMED | ALREADY_FIXED | Bulk finding status change answers 404 when the same id is listed twice | backend/src/services/finding.service.ts:150 |
| DB-004 | P2 | CONFIRMED | FIXED | Cron sweeps cost O(stores) queries per tick, read all opted-in stores with no index/LIMIT/rotation, and starve later stores once the D1 query budget is hit | backend/src/services/auto-analysis.service.ts:65 |
| DB-005 | P2 | NEEDS_APPROVAL | - | No retention anywhere except link scans, plus unbounded per-store reads (prompt_checks) | backend/src/services/ai-discovery.service.ts:125 |
| DB-006 | P2 | NEEDS_APPROVAL | - | shop/redact is silently ignored for a shop whose connection was never marked uninstalled (retention gap) | backend/src/services/shop-erasure.service.ts:74 |
| DB-007 | P3 | NEEDS_APPROVAL | - | 'One live Shopify connection per store' and case-insensitive uniqueness are enforced only in code | backend/src/db/schema.ts:528 |
| DB-008 | P3 | NEEDS_APPROVAL | - | users.email uniqueness is case-sensitive while the app compares lower(email); the compare scans users | backend/src/services/shopify-account.service.ts:266 |
| DB-009 | P3 | NEEDS_APPROVAL | - | No DB uniqueness on findings within an audit; carry-over keys on title | backend/src/db/schema.ts:356 |
| DB-010 | P3 | CONFIRMED | FIXED | Local SQLite hides several D1 constraints (LIKE length, 2 MB row, query-count budget, boolean binds) | backend/src/db/client.ts:91 |
| DB-011 | P3 | CONFIRMED | ALREADY_FIXED | Uninstall handler writes in three non-atomic steps and leaves encrypted tokens until redact | backend/src/services/shopify-webhook.service.ts:33 |
| DB-012 | P3 | UNVERIFIABLE | - | shop/redact and shop-identity lookups are whole-table scans (json_extract/lower predicates) | backend/src/services/shop-erasure.service.ts:85 |
| BG-001 | P2 | CONFIRMED | FIXED | Scheduled re-analysis retries failing stores every tick and starves the stores after them (cap of 3, no ORDER BY, no back-off) | backend/src/services/auto-analysis.service.ts:65 |
| BG-002 | P2 | CONFIRMED | FIXED | runAuditJob does not claim its job: a second execution runs the audit again, and a job already closed as failed is resurrected | backend/src/audit-engine/runner.ts:330 |
| BG-003 | P2 | CONFIRMED | FIXED | A Workflow step that times out or fails leaves the audit job (and link scan) active until the sweep, 40-70 minutes, blocking new runs with 409 | backend/src/worker.ts:176 |
| BG-004 | P2 | CONFIRMED | ALREADY_FIXED | The cron's per-store query cost caps how many stores one tick can serve, and later stores are never reached | backend/src/services/auto-analysis.service.ts:65 |
| BG-005 | P3 | CONFIRMED | ALREADY_FIXED | Link-scan start limit described as per merchant is keyed on the caller address, so merchants behind one IP share 6 starts a minute | backend/src/routes/link-scans.ts:22 |
| BG-006 | P3 | CONFIRMED | FIXED | A blank or non-numeric scheduling setting becomes 0 or NaN (STUCK_JOB_RUNNING_MS='' makes the sweep close every running job); first auto-analysis timer is not unref'd | backend/src/config/env.ts:279 |
| BG-007 | P3 | CONFIRMED | ALREADY_FIXED | POST /api/audits/run has no rate limit | backend/src/routes/audits.ts:15 |
| BG-008 | P3 | CONFIRMED | FIXED | Every audit records a 'prompt tracking: No AI assistant is set up' warning when no AI key is configured, even for stores with no tracked questions | backend/src/services/prompt-tracking.service.ts:416 |
| BG-009 | P3 | UNVERIFIABLE | - | Node runtime has no stuck-job sweep; a hung in-process run holds its store with 409 until the process restarts | backend/src/server.ts:55 |
| DI-001 | P2 | CONFIRMED | ALREADY_FIXED | Fix Center / findings / audit-history reads serve a previous shop's results after a different shop is connected | backend/src/services/finding.service.ts:64 |
| DI-002 | P2 | CONFIRMED | FIXED | Weekly summary notification states the placeholder 0 of an audit that measured nothing as a real score, and measures change against it | backend/src/services/weekly-summary.service.ts:233 |
| DI-003 | P2 | CONFIRMED | FIXED | 'Not checked' records are counted as issues in the weekly summary ('Start with ...') and in the 'recorded N findings' notice | backend/src/services/weekly-summary.service.ts:216 |
| DI-007 | P2 | CONFIRMED | FIXED | PageSpeed home-page reading of a previous storefront is scored (CWV check) and shown (dashboard mobile LCP) as the current store's | backend/src/services/pagespeed.service.ts:560 |
| DI-006 | P2 | CONFIRMED | FIXED | Concurrent keyword additions lose data (whole-document read-modify-write) | backend/src/services/keyword-research.service.ts:184 |
| DI-005 | P3 | CONFIRMED | ALREADY_FIXED | Report CSV writes store name / text starting with = + - @ verbatim (spreadsheet formula injection) | backend/src/services/report.service.ts:464 |
| DI-004 | P3 | CONFIRMED | ALREADY_FIXED | MOCK_AUTH fails open when NODE_ENV is absent | backend/src/config/env.ts:35 |
| DI-008 | P3 | CONFIRMED | ALREADY_FIXED | setPromptQueryActive reports success for a missing or foreign question (unreachable 404) | backend/src/services/ai-discovery.service.ts:216 |
| DI-009 | P3 | NEEDS_APPROVAL | - | Design-level: overall/pillar scores have no minimum-coverage qualifier; AI intent and engine attribution silently default | backend/src/audit-engine/scoring.ts:58 |
| RE-002 | P2 | CONFIRMED | FIXED | ShopifyClient: a JSON null body throws a TypeError, and Retry-After is unbounded and unparseable values give an immediate retry | backend/src/audit-engine/store-data/shopify-client.ts:145 |
| RE-003 | P2 | CONFIRMED | FIXED | Google outage is reported as 'reconnect', a dropped connection is a 500, and no Google call has a timeout | backend/src/services/google-oauth.service.ts:434 |
| RE-004 | P2 | CONFIRMED | FIXED | A revoked Shopify token (401) is not recorded on the integration, and sync answers 502 instead of 409 SHOPIFY_RECONNECT_REQUIRED | backend/src/services/shopify-sync.service.ts:201 |
| RE-005 | P2 | CONFIRMED | FIXED | asyncHandler turns a falsy rejection (undefined, null, '', 0) into a JSON 404 'Not found' | backend/src/middleware/asyncHandler.ts:4 |
| RE-006 | P2 | CONFIRMED | FIXED | PUT /api/page-settings/:slug lets a merchant store unbounded data (no row cap, no rate limit, arbitrary slug characters) | backend/src/schemas/pageSettings.schema.ts:5 |
| RE-007 | P3 | CONFIRMED | FIXED | Lenient z.coerce.number() accepts array-valued, exponent, hex and padded ids and limits | backend/src/schemas/common.schema.ts:5 |
| RE-008 | P3 | CONFIRMED | FIXED | Staged image upload to Shopify storage has no timeout | backend/src/services/shopify-media.service.ts:328 |
| RE-010 | P2 | CONFIRMED | FIXED | fix-apply loop has no circuit breaker: a revoked token or a Shopify outage runs through every row and permanently marks them failed | backend/src/services/fix-apply.service.ts:336 |
| RE-001 | P1 | CONFIRMED | ALREADY_FIXED | Body-parser errors (malformed JSON, oversize, charset, encoding) answered 500 'Internal server error' and logged as server faults | backend/src/middleware/error.ts:23 |
| CR-001 | P2 | critic (unverified) | - | Audit storefront crawler and probe have no network guard and follow redirects off the storefront | backend/src/audit-engine/store-data/storefront-probe.ts:23 |
| CR-002 | P3 | critic (unverified) | - | Network guard caches DNS verdicts forever and caches a failed lookup as safe; Teredo and local-use NAT64 ranges are not refused | backend/src/link-scan/network-guard.ts:122 |
| CR-003 | P3 | critic (unverified) | - | Rate limiter fails OPEN on a Durable Object error, including for every paid AI route and the sign-in route | backend/src/middleware/rateLimit.ts:112 |
| CR-004 | P3 | critic (unverified) | - | POST /api/csp-report: the rate limit and 204-always contract can be bypassed or broken by the app-level JSON parser | backend/src/routes/csp-report.ts:64 |
| CR-005 | P3 | critic (unverified) | - | Unauthenticated, unthrottled endpoints that cost a DB or crypto operation: /api/health, the five Shopify webhooks, and /api/shopify/callback and /install | backend/src/routes/health.ts:10 |
| CR-006 | P3 | critic (unverified) | - | CORS allow-list always includes http://localhost:5173 and http://127.0.0.1:5173 in production | backend/src/app.ts:76 |
| CR-007 | P3 | critic (unverified) | - | Shopify-backed read routes with no per-request throttle: content-studio review/check/resources/blogs, product-images reads, and SSRF-guarded fetchers on drafts/:id/check | backend/src/routes/content-studio.ts:43 |

## Needs approval (not changed)

- **IC-006** (P1) Any merchant can park another person's email on their own account and block that person's first sign-up
  - Why: Removing or changing the editable email field is a breaking change to the PUT /api/users/me contract and to the Settings profile UI.
  - Proposal: Make `email` read-only on PUT /api/users/me (remove it from updateUserSchema; identity comes from Shopify). If it must stay editable, require verification before it counts as taken. Alternatively, on sign-up collision wi
- **IC-011** (P3) POST /api/shopify/disconnect (no UI caller for Shopify) logs the caller out of the API immediately
  - Why: Changes the semantics or existence of a public endpoint (breaking API change).
  - Proposal: Remove the route, or make it only mark the integration not_connected and keep the connection row. Document the intended meaning.
- **IC-014** (P3) 'No audit yet' is a 404 on dashboard, audits/latest and reports, but a 200 with nulls on link-scans/latest
  - Why: A change to the response contract of existing endpoints (frontend depends on the 404).
  - Proposal: Return 200 {latest:null} for 'no audit yet' on the dashboard summary, or document the 404 AUDITS_NOT_FOUND contract and keep the frontend special-casing.
- **IF-010** (P3) Generic page-settings has no cap on the number of rows or their size per store
  - Why: Restricting accepted slugs is an API behaviour change that could break existing frontend settings pages.
  - Proposal: Allow-list pillar/sub-pillar slugs from the check-settings registry, and add a per-store row and value-size cap plus a write limiter. Breaking if the frontend uses ad-hoc slugs, so confirm first.
- **AS-002** (P2) Webhook shop identity comes from the unsigned X-Shopify-Shop-Domain header; signed body shop, topic and freshness are never checked, so a replayed delivery can erase or uninstall a different shop
  - Why: Real dedupe by X-Shopify-Webhook-Id needs a new table (a D1 migration), which is out of scope without approval. The header/body/topic/age checks need no schema change.
  - Proposal: After the HMAC check, parse the body and require its shop (`shop_domain` for shop/redact and customers/*, `myshopify_domain` or `domain` for app/uninstalled) to equal the header, case-insensitively; otherwise 401. Requir
- **AS-006** (P2) shop/redact for a shop whose app/uninstalled webhook was missed is skipped forever, so GDPR erasure never happens
  - Why: Changes an explicit, tested design decision about when customer data is erased (compliance behaviour); needs owner sign-off.
  - Proposal: On shop/redact for a connection that still looks installed, verify with Shopify (a cheap Admin API call with the stored token; 401 means uninstalled, so erase) or compare the delivery's triggered-at with the connection's
- **TI-001** (P1) A store re-connected to another shop keeps serving the FIRST shop's findings, fix history, notifications and signals to the new shop's staff
  - Why: Changes the product rule for what history a re-connected store shows; the 'archive or new store on shop swap' option may need a data migration.
  - Proposal: Apply the existing shop rule to every store-history read. Make latestAuditCondition and the findings, proposals, history, notification and signals queries filter on auditsOfShop(connectedShopOf(storeId)) (audit.service.t
- **TI-002** (P2) An ID token proves a SHOP, but the request is served from the account's FIRST store
  - Why: Changes the contract of the tenancy seam used by every service (req.user shape and default store resolution). Multi-store accounts only exist as legacy data, so the exposure is limited.
  - Proposal: Carry the authenticating store through: have findInstalledOwner return {ownerId, storeId} (it already joins stores), set req.user.storeId, and make optionalStoreId/getCurrentStoreId default to it (still ownership-checked
- **TI-004** (P2) Any merchant can claim any e-mail address, which then blocks that address's real owner from signing up
  - Why: Changes the users.email uniqueness/semantics and may need a schema or data migration.
  - Proposal: Treat the profile e-mail as unverified contact data: either drop the cross-account uniqueness for it, or keep unverified contact e-mail in a separate column and key sign-up collisions only on addresses taken from Shopify
- **TI-006** (P2) Any signed-in merchant can mint a 'connect' link that attaches ANOTHER shop to THEIR account; the OAuth state is not bound to the browser or to the shop that asked
  - Why: Restricts which shop a merchant can connect (agencies that connect a second shop from one admin would be blocked) and adds state storage. This is a product and API decision.
  - Proposal: Smallest fix: expose the authenticated shop from the ID token (req.user.shop in authenticate.ts) and have getInstall require shop === req.user.shop. Add a one-time random nonce to the state, stored server-side or in a co
- **TI-008** (P3) wrangler.jsonc top-level vars set NODE_ENV=development, which is the only gate for MOCK_AUTH
  - Why: Touches wrangler.jsonc, which is off-limits for this audit.
  - Proposal: Remove the mock-auth branch from the Worker bundle, or fail startup when the worker runtime sees MOCK_AUTH set at all. Make the top-level NODE_ENV 'production' and let only `wrangler dev` override it.
- **DB-005** (P2) No retention anywhere except link scans, plus unbounded per-store reads (prompt_checks)
  - Why: Deletes customer data on a schedule; retention periods (audit history, applied-fix history, security events with IP/UA) are product and privacy decisions.
  - Proposal: (a) Window prompt_checks in SQL: `row_number() over (partition by query_id order by checked_at desc, id desc) <= N` or a per-query LIMIT. (b) Add a retention step to the existing cron (runScheduledWork): keep newest N au
- **DB-006** (P2) shop/redact is silently ignored for a shop whose connection was never marked uninstalled (retention gap)
  - Why: Changes when customer data is irreversibly deleted; needs a compliance/product decision on the guard.
  - Proposal: When shop/redact arrives for a connection with uninstalled_at null, treat the shop as uninstalled if the stored token no longer works (one Admin API probe, already available via resolveShopifyClient) or if last token ref
- **DB-007** (P3) 'One live Shopify connection per store' and case-insensitive uniqueness are enforced only in code
  - Why: Schema/migration change (new unique index) that fails if production already holds duplicates.
  - Proposal: Migration 0004: `CREATE UNIQUE INDEX shopify_connections_store_live_idx ON shopify_connections (store_id) WHERE uninstalled_at IS NULL;` and optionally `CREATE UNIQUE INDEX shopify_connections_shop_lower_idx ON shopify_c
- **DB-008** (P3) users.email uniqueness is case-sensitive while the app compares lower(email); the compare scans users
  - Why: Migration adding an expression unique index; fails on existing case-variant duplicates.
  - Proposal: Migration: `CREATE UNIQUE INDEX users_email_lower_idx ON users (lower(email));` after `SELECT lower(email), count(*) FROM users GROUP BY 1 HAVING count(*)>1` returns nothing; then the lower(email)= predicate uses the ind
- **DB-009** (P3) No DB uniqueness on findings within an audit; carry-over keys on title
  - Why: Migration plus a change to the audit save path; failing inserts would fail whole audits if a check emits duplicates.
  - Proposal: Optional migration: drop `findings_status_idx` (unused) and add `CREATE UNIQUE INDEX findings_audit_key_idx ON findings (audit_id, pillar, sub_pillar, title)` after verifying no production duplicates; the runner would th
- **DI-009** (P3) Design-level: overall/pillar scores have no minimum-coverage qualifier; AI intent and engine attribution silently default
  - Why: 
  - Proposal: Expose measuredAreas/totalAreas on the audit (metadata) and the pillar row, and have the UI qualify the overall score ('based on 1 of 34 areas'). Return intent null instead of 'informational' when invalid; return null/un

## Not tested / blocked (per area)

### inventory-core
- Happy paths that need real Shopify, Google, PageSpeed or AI responses: POST /api/shopify/sync, onboarding/suggestions, product-images routes, google/*, pagespeed/*, ai-discovery live checks, publishing, content-studio pu
- GET /api/shopify/callback success path (state signature, HMAC, claim of a shop already connected elsewhere) beyond the redirect-on-failure cases. Existing shopify-account.test.ts covers parts of it.
- Behaviour on Cloudflare Workers/D1: the shared Durable Object rate limiter, CF-Connecting-IP handling and D1's 100-bound-value and 1000-query limits. Tests run on in-memory SQLite and the in-process limiter. No wrangler 
- Production error-body behaviour (NODE_ENV=production hides the 500 `message`). The test env forces NODE_ENV=test, so this was verified by code reading only (error.ts:80, env.ts:358).
- MOCK_AUTH guard (mockAuthEnabled only when NODE_ENV=development and MOCK_AUTH=true): verified by code reading only, because the test env fixes MOCK_AUTH=false.
- CORS preflight and origin allow-list, and the security headers (cloudflareEdge.ts, which are Workers-only).
- IC-009 (no rate limits on sync/refresh/audits-run), IC-010 (jobs.error text) and IC-013 (unbounded link-scan CSV): based on code reading and route-table chains, with no failing repro test written.
- The full end-to-end claim that Disconnect then re-open silently re-links the store: the 401 after disconnect is tested, the re-link is from code reading.
- Concurrency/races: two simultaneous audit starts (relies on the partial unique index jobs_store_active_unique_idx), simultaneous email updates (the TOCTOU noted in user.service.ts:23-25), and concurrent bulk status chang
- Content-studio, ai-discovery, publishing, research, schema and page-settings business logic beyond the shared sweeps. These routers are outside the named scope and presumably covered by the features-area agent (its qa-in
- Frontend behaviour and the 15 known embedded-page.test.ts failures (stale frontend references), not touched.
### inventory-features
- Real Google (OAuth token exchange success, Search Console and GA4 reads and property verification), real Shopify GraphQL success paths, real AI provider answers and image generation, and real PageSpeed: all blocked by th
- Cloudflare Worker behaviour: the Durable-Object shared rate limiter, the NODE_ENV=production error shape, and the claim that Workers cannot reach private networks. The IF-003, IF-008 and IF-011 SSRF findings are Node-run
- Reproducing IF-011's scriptSize redirect and the unbounded image arrayBuffer: needs a faithful fake Shopify theme GraphQL response. Reported from code reading only (PARTIAL).
- IF-009 (state replay) and IF-015 (token replay) have no executable repro; both need an upstream-valid exchange or a staged upload.
- Concurrent-write lost updates on the single-document stores (tracked keywords, drafts index, competitors), and D1 per-request query budgets; only SQLite in-memory was used.
- Multi-store owners (one user owning several stores) and the 'first store' fallback in resolveStore: the account model creates one account per shop and no create-store route exists in this area, so it was not exercised.
- The other inventory agent's routes (auth, shopify, stores, users, onboarding, integrations, audits, jobs, findings, dashboard, reports, notifications, health, client-errors, csp-report, link-scans). The walker output lis
### auth-shopify
- Concurrent first opens of the same new shop on real D1: the in-memory SQLite driver serialises statements, so a race on createAccountForShop's unique-email batch (a possible 409 or 500) could not be exercised. A 3-way pa
- Webhook processing time against Shopify's 5-second budget: shop/redact on a large shop (deep cascades, many D1 round trips) was not measured, since the in-memory DB is not representative of D1.
- Webhook delivery from real Shopify IP ranges through Cloudflare, and the real rate-limiter Durable Object: only the in-memory limiter and a faked shared store (existing rate-limit-shared.test.ts) were exercised.
- Whether anything stored from audits (crawled page text, review snippets, AI-fix content) can contain customer PII, which would make the customers/data_request and customers/redact stamp-only handlers non-compliant. I too
- Real Shopify behaviours the stand-in cannot prove: the exact app/uninstalled and shop/redact payload fields (domain, myshopify_domain, shop_domain, shop_id), the real token-exchange and expiring-token semantics, and the 
- Cloudflare-specific edge behaviour: CF-Connecting-IP spoofing resistance, the Workers log retention of request URLs (observability head_sampling_rate 1 may log the callback's code/state query at the platform level), and 
- Frontend behaviour on a 401 retry, and whether the UI exposes a free-text shop (relevant to the AS-001 fix). /frontend was not touched.
- Express trust proxy and X-Forwarded-For handling on a real multi-hop deployment. Tests only used the loopback default.
### tenant-isolation
- End-to-end Shopify OAuth success path (token exchange plus identity fetch). It needs a faithful Shopify fake; only the guard phase was driven, so the exact TI-006 takeover was not exercised through to a connected shop.
- Google OAuth callback over HTTP (needs Google config; TI-005 drove the service directly with fake client credentials and a stubbed fetch).
- Routes that call Shopify, Google, PageSpeed or an AI provider were only run against refusing fakes (a 403 for *.myshopify.com, an error for others). Their store-scoping was proven, but not the content of upstream respons
- Cloudflare-only pieces: D1 batch semantics, the RateLimiter Durable Object, Workflow param handling and the cron entry (worker.ts). Not run, because Cloudflare and wrangler commands are forbidden; only read.
- Frontend and extensions (out of scope and read-only). Deployed config such as which environment sets MOCK_AUTH (TI-008).
- TI-007 has no executable test; it rests on code reading and the existing shopify-open.test.ts.
- Concurrency races beyond interleaved requests (two simultaneous shop swaps or uninstall during an apply).
### database-d1
- Real Cloudflare D1 behaviour (50-byte LIKE refusal, PRAGMA foreign_keys always on, 2 MB row limit, 50/1000 queries per invocation, batch size limits): remote/wrangler access is forbidden; findings that depend on these (D
- The Drizzle D1 driver (drizzle-orm/d1) differences from the sqlite-proxy driver used locally (batch result shapes, returning() inside batch, boolean/Date bind conversion).
- Row-size 2 MB limit for JSON columns other than link_scan_urls.outlinks (findings.evidence_rows, audit_scores.details, audits.metadata, pagespeed lab/field/opportunities): only the per-check slice(0,20) caps were read, n
- Performance on realistic data volumes (EXPLAIN QUERY PLAN was run without ANALYZE statistics on small seeded data, so index choice was verified, not timings or rows-read).
- Concurrency on real D1: the DB-002 race was reproduced with in-process interleaving only; cross-isolate ordering on D1 not exercised.
- Full read-modify-write races in onboarding-preferences.service.ts, competitor.service.ts and store-document.service.ts (lost updates on JSON page_settings): read, not tested.
- Every remaining service query (ai-fix, content-studio, google-oauth, index-coverage, product-images) was scanned for unbounded SELECTs and IN lists via a script and spot-read, not individually proven.
- Production data (duplicates that would block the proposed unique-index migrations): no access.
### background-jobs
- Real Cloudflare behaviours: Workflow step timeout/at-least-once redelivery, D1 query and CPU limits, Durable Object single-threading, cron overlap on the platform. Forbidden by the safety rules; worker.ts was run under N
- Whether the staging and production env blocks in wrangler.jsonc also declare the cron trigger (I read only the top-level block).
- Large catalogues (25,000 products, thousands of findings/pages): audit CPU and memory, D1 2 MB row and batch limits, 30-minute step budget. Needs real data and the paid CPU limit; only the per-store query counts were mea
- server.ts boot (listen, installLogFormat, failInterruptedJobs ordering) was not executed; only the underlying functions and timers were tested.
- A real Shopify read, storefront crawl, PageSpeed or AI prompt sweep: every outbound call was refused or answered 403 by test fakes (the audit does attempt a googleapis PageSpeed fetch, which the fake refused).
- Link-scan crawling correctness and SSRF guard (existing link-scan.test.ts covers it; not re-audited here).
- Fix-endpoint re-audits (finding.controller.ts:121, product-image.controller.ts:28) beyond confirming they call the same createAuditJob.
- Behaviour when D1 itself is down mid-run (the failed-write path leaves the row active until the sweep; analysed from code only).
### data-integrity
- Live Shopify, Google Search Console, GA4, PageSpeed and AI provider responses: forbidden by the safety rules; only local stubs and typed snapshots were used, so correctness of upstream parsing beyond the code read (pages
- Real D1 behaviour (batch atomicity, 100-parameter limit, concurrency of the MAX(audits.id) subquery): the in-memory SQLite stand-in was used; concurrency/D1 limits belong to the database and background-runner areas.
- Frontend rendering of placeholder zeros and notChecked rows (frontend is out of scope); I only confirmed that frontend/src/data/findings.repository.ts:66 filters notChecked for one list.
- The storefront crawler, canonical/schema/internal-links/agents-md/indexnow checks against rendered HTML and live HTTP: no network allowed; checks were exercised only with crawl=null/storefront=null, so their with-crawl n
- Cloudflare Workflow/queue execution path (src/cloudflare) and scheduled-work sweeps; the shared runAuditJob was tested, not the Worker wrapper.
- Content Studio drafts/publish and AI fix apply/revert write paths to Shopify (writes forbidden); only read-side counts and the AI-unavailable fallback (ai-recommendation.service.ts) were reviewed by reading.
- Index coverage and URL inspection (Google quota accounting) were reviewed by reading only.
- tests/embedded-page.test.ts pre-existing ~15 failures were not touched or analysed.
### resilience-edge
- Real Cloudflare Workers / D1 behaviour (error shapes of D1 batch failures, subrequest limits, request wall-time kills): forbidden by the safety rules; only in-memory SQLite was used.
- A DB failure that happens after a successful Shopify write in fix-apply (backend/src/services/fix-apply.service.ts:519, the `db.update` after a live write): the write would be live but the row not marked applied, and the
- Other multi-item Shopify write loops for the same missing circuit breaker (fix-revert.service.ts, content-publish.service.ts, schema-publish.service.ts, shopify-media.service.ts, agent-files.service.ts): not reviewed ind
- Webhook delivery failure and retry semantics (response code when processing fails), forged webhooks and OAuth edge cases: belong to the auth-shopify area (AS-002, AS-007).
- AI provider error handling inside the real AI fix pipeline end to end (fix planning with a failing provider): provider transport was tested directly (qa-resilience-ai-providers.test.ts). The routes cannot run with AI key
- Rate-limit behaviour on Cloudflare (Durable Object store), including the fail-open path when the shared store is down: needs the Workers runtime. Per-IP keying on authenticated routes is IF-011 / TI-003.
- Client abort mid-body (request.aborted), slow-loris and connection-level limits: need raw sockets; the server limit for an oversize query string (431) was observed, the rest not.
- Link-scan and storefront-fetch failure modes (DNS, timeouts, redirects): the background-jobs and SSRF areas cover these (BG005, IF003, IF008).
- Unmetered cost routes (POST /api/pagespeed/run, /run-page, /api/ai-fixes/plan): already reproduced as IF-004 by another agent in qa-inventory-features-repro-IF004-unthrottled-cost-routes.test.ts; I did not add a duplicat

## Coverage gaps named by the critic

- Audit-time outbound fetchers (audit-engine/storefront/crawler.ts and audit-engine/store-data/storefront-probe.ts) are not covered by any of the 8 areas. The SSRF findings (IF-003, IF-008, IC-012) are about save-time and 
- The network guard itself was not reviewed in depth: no area re-audited link-scan/network-guard.ts (background-jobs says 'not re-audited'). Cache lifetime, cached lookup failures and missing IPv6 ranges are in CR-002.
- Durable Object rate-limiter fail-open/closed policy and the missing per-key fallback were listed as NOT TESTED by auth-shopify and resilience-edge. Nobody judged the policy per route class. See CR-003.
- POST /api/csp-report and POST /api/client-errors were walked but not assessed (the inventory-features agent says the walker listed the other agent's routes but did not assess them). The global-parser versus route-parser 
- GET /api/health: its response body leaks nothing (status flags only, health.ts:11-14), but no area recorded this or the lack of throttling.
- Anonymous Shopify webhook and OAuth callback throughput and rate limiting. IC-008 and AS-002 cover identity and HMAC only (HMAC itself is constant-time and fails closed on an empty secret: shopify-webhook.service.ts:24-2
- CORS origin allow-list and credentialed-CORS behaviour (app.ts:73-87) were explicitly NOT TESTED by inventory-core. Production-config behaviour was not considered; see CR-006.
- Cloudflare shell and frame-ancestors: cloudflare/shell.ts:34-35 allows https://*.myshopify.com to frame the API-adjacent pages when no ?shop is present (Shopify's documented pattern). Not assessed by any area; consider c
- /api/ai-discovery/{visibility,sentiment,fanout,competitors} (the aiVisibilityRouter, 12 routes) are only referenced in passing. Their outbound competitor-site fetches (competitor.service.ts uses the guard) and AI cost li
- Raw image upload route POST /api/product-images/products/:id/upload: bytes-based type and size checks exist (lib/images/image-file.ts), and the rate limit runs before the body read. No area tested a decompression-bomb-st
- Mass-assignment and unknown-key handling across all Zod request schemas (strict versus passthrough) was not swept as a class; only individual routes were probed. client-error.schema.ts is .strict(), which suggests the co
- The Workers entry (worker.ts) /__scheduled path: isApiPath (cloudflare/shell.ts:124-126) routes it into Express, where it 404s. This was not verified on a deployed Worker, and the cron's 'scheduled' handler has no authen
- Log injection through the requestLog path and the Node-side console.* calls was checked by reading only: the query string is not logged and client-error text is quoted by logValue. The `[scorelo-csp]` log line uses clean
- The roughly 50 qa-*-repro-* tests are expected to fail until their bugs are fixed, and fix:inventory-core was cut off mid-edit. No agent re-ran the full suite after the fixes, so the PASS/FIXED outcomes in the summary ar
