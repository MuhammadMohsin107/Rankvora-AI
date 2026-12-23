// ─── REPRO RE-010: POST /api/ai-fixes/apply keeps writing, and marking rows failed, after Shopify has said "token revoked" / is down ───────
//
// REGRESSION TEST (failed before the fix) (P2). services/fix-apply.service.ts applyFixProposals loops over up to 100 approved proposals, calls
// writeField() per row and, whatever the failure, runMutation() (line ~336-353) turns EVERY StoreDataError / transport error into
// `{ ok: false, detail }`; the loop then markFailed()s the row (line ~536) and carries on with the next one. Nothing distinguishes
// "this value was rejected" (per-row, correct) from "Shopify will refuse every row" (TOKEN_REVOKED, MISSING_SCOPES, RATE_LIMITED, API_UNAVAILABLE).
// Proven with a local fake of Shopify (no real call):
//   (a) a revoked token (401): 4 rows -> 5 Shopify calls, HTTP 200 `{applied:0, failed:4}` and every row permanently status 'failed'; with 100 rows it is
//       ~100 doomed calls. Every other Shopify route answers this as 409 SHOPIFY_RECONNECT_REQUIRED (lib/shopify-errors.ts) and leaves the rows alone.
//   (b) a Shopify outage (503): each row costs 1 + maxRetries(3) = 4 calls and ~4.5 s of backoff (250*2^n), so 4 rows = 20 calls / 18 s inside ONE
//       HTTP request; 100 rows = ~450 s. Total time is bounded per call but not per request, so a Worker invocation / the browser's fetch dies first
//       and the merchant never gets the per-row report.
// Fix: in the loop, stop on the first StoreDataError whose code is TOKEN_REVOKED (-> ApiError 409 SHOPIFY_RECONNECT_REQUIRED), MISSING_SCOPES, RATE_LIMITED
// or a retryable API_UNAVAILABLE after the retries are exhausted once or twice in a row; leave the remaining rows as they were (approved) and say why.

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { eq } from 'drizzle-orm';
import { call, insertReturning, makeTenant, seedAuditWithFinding, startApp, stopApp, type Tenant } from './helpers/qa-inventory-core.js';

const { aiFixProposals, findings } = await import('../db/schema.js');
const { db } = await import('../db/client.js');
const { writeDocument } = await import('../services/store-document.service.js');

let tenant: Tenant;
let mode: '401' | '503' = '401';
let shopifyCalls = 0;
const proposalIds: number[] = [];

before(async () => {
  await startApp();
  const blocking = globalThis.fetch;
  globalThis.fetch = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
    if (!url.hostname.endsWith('.myshopify.com')) return blocking(input, init);
    shopifyCalls += 1;
    return mode === '401' ? new Response('{"errors":"Invalid API key or access token"}', { status: 401 }) : new Response('upstream down', { status: 503 });
  }) as typeof fetch;
  tenant = await makeTenant('re010');
  // The store's plan, as billing keeps it after the first look (fresh for an hour). Saving fixes checks the plan's
  // allowance first; with the plan already known that check asks Shopify nothing, so the count below is the saves' own.
  await writeDocument(tenant.storeId, 'billing-plan', { planId: 'free', interval: 'monthly', test: false, status: 'ACTIVE', renewsOn: null, subscriptionId: null, checkedAt: new Date().toISOString() });
  const { findingId } = await seedAuditWithFinding(tenant.storeId);
  await db.update(findings).set({ pillar: 'seo', subPillar: 'title-tags' }).where(eq(findings.id, findingId));
  for (let i = 1; i <= 4; i += 1) {
    proposalIds.push((await insertReturning(aiFixProposals, {
      findingId, storeId: tenant.storeId, resourceType: 'product', resourceId: String(i), field: 'seo.title',
      currentValue: 'old', proposedValue: `A perfectly good product title number ${i} here`, reason: 'r', status: 'approved',
    })).id);
  }
});
after(async () => { await stopApp(); });

async function statuses(): Promise<string[]> {
  return (await db.select({ status: aiFixProposals.status }).from(aiFixProposals).orderBy(aiFixProposals.id)).map((row) => row.status);
}

describe('RE-010 apply has no circuit breaker', () => {
  it('(a) a revoked token stops the batch at the first row: 409 SHOPIFY_RECONNECT_REQUIRED, the rows stay approved', async () => {
    mode = '401';
    shopifyCalls = 0;
    const reply = await call('/api/ai-fixes/apply', { method: 'POST', token: tenant.token(), body: { fixes: proposalIds.map((proposalId) => ({ proposalId })) } });
    assert.ok(shopifyCalls <= 2, `${shopifyCalls} Shopify calls for 4 rows after the first 401`);
    assert.equal(reply.status, 409, `${reply.status} ${reply.text.slice(0, 160)}`);
    assert.equal(reply.json?.code, 'SHOPIFY_RECONNECT_REQUIRED');
    assert.deepEqual(await statuses(), ['approved', 'approved', 'approved', 'approved'], 'the rows were permanently marked failed for a problem that is not theirs');
  });

  it('(b) a Shopify outage does not run every row through its own full retry ladder inside one request', async () => {
    mode = '503';
    shopifyCalls = 0;
    await call('/api/ai-fixes/apply', { method: 'POST', token: tenant.token(), body: { fixes: proposalIds.map((proposalId) => ({ proposalId })) } });
    assert.ok(shopifyCalls <= 8, `${shopifyCalls} Shopify calls (4 rows x 4 attempts); the batch should give up after the second row`);
  });
});
