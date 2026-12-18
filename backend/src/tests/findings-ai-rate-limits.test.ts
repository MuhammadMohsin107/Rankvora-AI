// ─── POST /api/findings/:id/ai-recommendation and /ai-fix-plan: a per-merchant hourly budget (npm test) ──
// Both routes ask a language model for something and cost money each time, and neither had a limit — the bulk route
// beside them (/api/ai-fixes/plan) does, and so do the content, image and PageSpeed routes. A script holding one valid
// token could have spent the whole month's model budget in minutes.
//
// What this proves, over HTTP against the real app, for each of the two routes:
//   • the first 40 requests an hour from one merchant are answered as before (200);
//   • the 41st is refused with 429 RATE_LIMITED and a Retry-After, before any model is asked;
//   • another merchant, calling at the same moment from the same address, is not affected (the budget is per
//     account, not per address);
//   • the two routes have budgets of their own: spending one leaves the other whole;
//   • the limit sits after sign-in and before validation: a request that is not signed in is a 401 and spends nothing,
//     and one with a bad id from a merchant who is out of budget is refused as a 429, not looked into.
// No model is called: the test environment has no AI credentials, so each answer is the deterministic "not available"
// one. Shopify and the AI providers are never contacted.

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { call, makeTenant, seedAuditWithFinding, startApp, stopApp, type Tenant } from './helpers/qa-inventory-core.js';

/** Each route's budget per merchant per hour. Also written in routes/findings.ts; a change there means a change here. */
const HOURLY_BUDGET = 40;

const ROUTES = [
  { name: 'ai-recommendation', pathFor: (findingId: number | string) => `/api/findings/${findingId}/ai-recommendation` },
  { name: 'ai-fix-plan', pathFor: (findingId: number | string) => `/api/findings/${findingId}/ai-fix-plan` },
] as const;

interface Merchant extends Tenant { findingId: number }

/** A merchant with a store and one finding of its own to ask about. */
async function merchant(label: string): Promise<Merchant> {
  const tenant = await makeTenant(label);
  const { findingId } = await seedAuditWithFinding(tenant.storeId);
  return { ...tenant, findingId };
}

const ask = (who: Merchant, route: (typeof ROUTES)[number], findingId: number | string = who.findingId) =>
  call(route.pathFor(findingId), { method: 'POST', token: who.token(), body: {} });

before(startApp);
after(stopApp);

for (const route of ROUTES) {
  describe(`POST /api/findings/:id/${route.name}`, () => {
    it(`answers ${HOURLY_BUDGET} requests an hour from one merchant, then refuses the next with 429 and a Retry-After`, async () => {
      const who = await merchant(`fl-${route.name}`);
      for (let n = 1; n <= HOURLY_BUDGET; n += 1) {
        const reply = await ask(who, route);
        assert.equal(reply.status, 200, `request ${n} of ${HOURLY_BUDGET}: ${reply.text}`);
      }
      const refused = await ask(who, route);
      assert.equal(refused.status, 429, `request ${HOURLY_BUDGET + 1} was answered with ${refused.status}`);
      assert.equal(refused.json?.code, 'RATE_LIMITED');
      const retryAfter = Number(refused.headers.get('retry-after'));
      assert.ok(Number.isInteger(retryAfter) && retryAfter >= 1 && retryAfter <= 3600, `Retry-After: ${refused.headers.get('retry-after')}`);
      assert.equal((await ask(who, route)).status, 429, 'and it stays refused');
    });

    it('does not slow another merchant down, at the same moment and from the same address', async () => {
      const spender = await merchant(`fl-${route.name}-a`);
      const other = await merchant(`fl-${route.name}-b`);
      for (let n = 0; n < HOURLY_BUDGET; n += 1) await ask(spender, route);
      assert.equal((await ask(spender, route)).status, 429, 'the first merchant is out of budget');
      assert.equal((await ask(other, route)).status, 200, 'the second is not');
      assert.equal((await ask(other, route)).status, 200);
    });

    it('is checked before the request is looked into: out of budget, a bad id is a 429, not a 400', async () => {
      const who = await merchant(`fl-${route.name}-order`);
      for (let n = 0; n < HOURLY_BUDGET; n += 1) await ask(who, route);
      assert.equal((await ask(who, route, 'not-a-number')).status, 429);
    });

    it('is checked after sign-in: a request with no token is a 401 and spends nothing', async () => {
      const who = await merchant(`fl-${route.name}-anon`);
      for (let n = 0; n < HOURLY_BUDGET + 10; n += 1) {
        const reply = await call(route.pathFor(who.findingId), { method: 'POST', token: null, body: {} });
        assert.equal(reply.status, 401, `request ${n + 1}`);
      }
      assert.equal((await ask(who, route)).status, 200, 'the merchant’s own budget is untouched');
    });
  });
}

describe('the two routes keep separate budgets', () => {
  it('spending all of one leaves the other whole', async () => {
    const [first, second] = ROUTES;
    const who = await merchant('fl-both');
    for (let n = 0; n < HOURLY_BUDGET; n += 1) await ask(who, first);
    assert.equal((await ask(who, first)).status, 429);
    assert.equal((await ask(who, second)).status, 200, `${second.name} still has its whole budget`);
  });

  it('and reading findings is not counted against either', async () => {
    const who = await merchant('fl-read');
    for (let n = 0; n < HOURLY_BUDGET; n += 1) await ask(who, ROUTES[0]);
    assert.equal((await ask(who, ROUTES[0])).status, 429);
    const list = await call('/api/findings', { token: who.token() });
    assert.equal(list.status, 200, list.text);
    const one = await call(`/api/findings/${who.findingId}`, { token: who.token() });
    assert.equal(one.status, 200, one.text);
  });
});
