// ─── Billing through Shopify (npm test) ─────────────────────────────────────────────────────────────
// Shopify is the source of truth for a store's plan, so these run against a local stand-in for Shopify's GraphQL
// (nothing leaves the machine). What is proven:
//   - the plan is what Shopify says, a store with no subscription is Free, and a failure to ask is said, not guessed;
//   - choosing a paid plan asks Shopify for an approval address and changes nothing itself; the price and interval
//     are the plan's, the charge is a TEST charge until BILLING_LIVE is "true", and an address that is not
//     Shopify's is never handed to the browser;
//   - usage is counted from the database, and an allowance refuses with a reason the merchant can act on;
//   - the stored plan keeps allowances working while Shopify cannot be reached.

import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, it } from 'node:test';
import { call, db, env, insertReturning, makeTenant, schema, startApp, stopApp } from './helpers/qa-tenant-isolation.js';

const { and, eq } = await import('drizzle-orm');
const { assertWithinAllowance, planInForce } = await import('../services/billing.service.js');
const { PLANS, yearlyPrice } = await import('../services/billing-plans.js');

type Tenant = Awaited<ReturnType<typeof makeTenant>>;
let a: Tenant;

const realFetch = globalThis.fetch;
interface Seen { operation: string; variables: Record<string, any> }
const seen: Seen[] = [];
/** What Shopify answers for each operation. */
let subscription: null | Record<string, unknown> = null;
let shopifyDown = false;
let createAnswer: () => Record<string, unknown>;
let cancelAnswer: () => Record<string, unknown>;

const active = (name: string, over: Record<string, unknown> = {}) => ({
  id: 'gid://shopify/AppSubscription/1', name, status: 'ACTIVE', test: true, currentPeriodEnd: '2027-01-15T00:00:00Z',
  lineItems: [{ plan: { pricingDetails: { __typename: 'AppRecurringPricing', interval: 'EVERY_30_DAYS' } } }], ...over,
});
const approve = () => ({ appSubscriptionCreate: { confirmationUrl: 'https://admin.shopify.com/store/x/charges/1/confirm', userErrors: [] } });

before(async () => {
  await startApp();
  a = await makeTenant('bill-a');
  const blocking = globalThis.fetch;
  globalThis.fetch = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
    if (url.hostname === a.shop && url.pathname.endsWith('/graphql.json')) {
      if (shopifyDown) return new Response('{}', { status: 503 });
      const body = JSON.parse(String(init?.body));
      const operation = /(?:query|mutation)\s+(\w+)/.exec(body.query)?.[1] ?? '';
      seen.push({ operation, variables: body.variables ?? {} });
      const data = operation === 'ActiveSubscriptions'
        ? { currentAppInstallation: { activeSubscriptions: subscription ? [subscription] : [] } }
        : operation === 'CreateSubscription' ? createAnswer() : cancelAnswer();
      return new Response(JSON.stringify({ data }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    return blocking(input, init);
  }) as typeof fetch;
});
after(async () => {
  globalThis.fetch = realFetch;
  await stopApp();
});
beforeEach(async () => {
  seen.length = 0;
  subscription = null;
  shopifyDown = false;
  createAnswer = approve;
  cancelAnswer = () => ({ appSubscriptionCancel: { userErrors: [] } });
  (env as Record<string, unknown>).billingLive = false;
  await db.delete(schema.pageSettings).where(and(eq(schema.pageSettings.storeId, a.storeId), eq(schema.pageSettings.slug, 'sys:billing-plan')));
  await db.delete(schema.audits).where(eq(schema.audits.storeId, a.storeId));
});

const status = () => call('/api/billing', { token: a.token() });
const choose = (planId: string, interval = 'monthly') => call('/api/billing/plan', { method: 'POST', token: a.token(), body: { planId, interval } });
const seedAudits = async (n: number) => { for (let i = 0; i < n; i += 1) await insertReturning(schema.audits, { storeId: a.storeId, overallScore: 70, source: 'engine', metadata: {} }); };

describe('what plan a store is on', () => {
  it('is Free when Shopify holds no subscription, with the month’s real usage against the Free allowances', async () => {
    await seedAudits(3);
    const reply = await status();
    assert.equal(reply.status, 200, reply.text);
    const data = reply.json.data;
    assert.equal(data.current.planId, 'free');
    assert.equal(data.current.subscriptionId, null);
    const audits = data.usage.find((line: { key: string }) => line.key === 'audits');
    assert.equal(audits.used, 3);
    assert.equal(audits.limit, PLANS[0]!.limits.audits);
    assert.equal(data.usage.find((line: { key: string }) => line.key === 'fixes').used, 0);
    assert.equal(data.testCharges, true);
  });

  it('is the plan Shopify’s active subscription names, with its interval, renewal date and test flag', async () => {
    subscription = active('Rankvora AI Growth', { lineItems: [{ plan: { pricingDetails: { __typename: 'AppRecurringPricing', interval: 'ANNUAL' } } }] });
    const data = (await status()).json.data;
    assert.deepEqual(
      [data.current.planId, data.current.interval, data.current.test, data.current.renewsOn],
      ['growth', 'yearly', true, '2027-01-15T00:00:00Z'],
    );
    assert.equal(data.usage[0].limit, PLANS[1]!.limits.audits, 'the allowances are the plan’s');
  });

  it('ignores a subscription that is not one of this app’s plans', async () => {
    subscription = active('Some other thing');
    assert.equal((await status()).json.data.current.planId, 'free');
  });

  it('says it could not check, rather than showing a plan it does not know', async () => {
    shopifyDown = true;
    const reply = await status();
    assert.equal(reply.status, 502);
    assert.equal(reply.json.code, 'BILLING_UNAVAILABLE');
  });

  it('lists the plans with the yearly price worked out once, here', async () => {
    const plans = (await status()).json.data.plans;
    assert.deepEqual(plans.map((p: { id: string }) => p.id), ['free', 'growth', 'scale']);
    assert.equal(plans[0].yearlyPrice, null);
    assert.equal(plans[1].yearlyPrice, yearlyPrice(79));
    assert.equal(plans[1].yearlyPrice, 758.4);
  });

  it('needs a session', async () => {
    assert.equal((await call('/api/billing')).status, 401);
  });
});

describe('choosing a paid plan', () => {
  it('asks Shopify for an approval address with the plan’s name, price and interval, as a test charge', async () => {
    const reply = await choose('growth');
    assert.equal(reply.status, 200, reply.text);
    assert.equal(reply.json.data.confirmationUrl, 'https://admin.shopify.com/store/x/charges/1/confirm');
    const create = seen.find((s) => s.operation === 'CreateSubscription')!;
    assert.equal(create.variables.name, 'Rankvora AI Growth');
    assert.equal(create.variables.test, true, 'a charge is a test charge until BILLING_LIVE is "true"');
    assert.deepEqual(create.variables.lineItems[0].plan.appRecurringPricingDetails, { price: { amount: 79, currencyCode: 'USD' }, interval: 'EVERY_30_DAYS' });
    assert.match(create.variables.returnUrl, /\/billing\?subscribed=1$/);
    assert.equal((await status()).json.data.current.planId, 'free', 'nothing changes until Shopify says it was approved');
  });

  it('charges the yearly price, once a year', async () => {
    await choose('scale', 'yearly');
    const details = seen.find((s) => s.operation === 'CreateSubscription')!.variables.lineItems[0].plan.appRecurringPricingDetails;
    assert.deepEqual(details, { price: { amount: yearlyPrice(199), currencyCode: 'USD' }, interval: 'ANNUAL' });
  });

  it('is a real charge only when BILLING_LIVE is set', async () => {
    (env as Record<string, unknown>).billingLive = true;
    await choose('growth');
    assert.equal(seen.find((s) => s.operation === 'CreateSubscription')!.variables.test, false);
    assert.equal((await status()).json.data.testCharges, false);
  });

  it('applies a higher price at once and a lower one at the end of the period already paid for', async () => {
    subscription = active('Rankvora AI Growth');
    await choose('scale');
    assert.equal(seen.find((s) => s.operation === 'CreateSubscription')!.variables.replacementBehavior, 'APPLY_IMMEDIATELY');
    seen.length = 0;
    subscription = active('Rankvora AI Scale');
    await choose('growth');
    assert.equal(seen.find((s) => s.operation === 'CreateSubscription')!.variables.replacementBehavior, 'APPLY_ON_NEXT_BILLING_CYCLE');
  });

  it('refuses the plan the store is already on, without calling Shopify to create anything', async () => {
    subscription = active('Rankvora AI Growth');
    const reply = await choose('growth');
    assert.equal(reply.status, 409);
    assert.equal(reply.json.code, 'ALREADY_ON_PLAN');
    assert.ok(!seen.some((s) => s.operation === 'CreateSubscription'));
  });

  it('never hands the browser an address that is not Shopify’s', async () => {
    createAnswer = () => ({ appSubscriptionCreate: { confirmationUrl: 'https://evil.example/pay', userErrors: [] } });
    const reply = await choose('growth');
    assert.equal(reply.status, 502);
    assert.ok(!reply.text.includes('evil.example'));
    createAnswer = () => ({ appSubscriptionCreate: { confirmationUrl: 'http://admin.shopify.com/x', userErrors: [] } });
    assert.equal((await choose('growth')).status, 502, 'not over plain http either');
  });

  it('reports Shopify’s refusal in its own words, without repeating Shopify’s', async () => {
    createAnswer = () => ({ appSubscriptionCreate: { confirmationUrl: null, userErrors: [{ message: 'Name already taken for shop bill-a' }] } });
    const reply = await choose('growth');
    assert.equal(reply.status, 502);
    assert.equal(reply.json.code, 'BILLING_REFUSED');
    assert.ok(!reply.text.includes('bill-a'));
  });

  it('rejects an unknown plan or interval before it reaches Shopify', async () => {
    assert.equal((await choose('platinum')).status, 400);
    assert.equal((await choose('growth', 'weekly')).status, 400);
    assert.deepEqual(seen, []);
  });
});

describe('going back to Free', () => {
  it('cancels the active subscription at Shopify', async () => {
    subscription = active('Rankvora AI Growth');
    const reply = await choose('free');
    assert.equal(reply.status, 200, reply.text);
    assert.equal(reply.json.data.confirmationUrl, null);
    assert.equal(seen.find((s) => s.operation === 'CancelSubscription')!.variables.id, 'gid://shopify/AppSubscription/1');
  });

  it('says so when there is nothing to cancel', async () => {
    const reply = await choose('free');
    assert.equal(reply.status, 409);
    assert.equal(reply.json.code, 'ALREADY_ON_PLAN');
  });
});

describe('monthly allowances', () => {
  it('refuses an analysis the merchant starts once the Free allowance is used, and says what to do', async () => {
    await seedAudits(PLANS[0]!.limits.audits);
    const reply = await call('/api/audits/run', { method: 'POST', token: a.token() });
    assert.equal(reply.status, 403);
    assert.equal(reply.json.code, 'PLAN_LIMIT_REACHED');
    assert.match(reply.json.error ?? reply.json.message ?? reply.text, /Upgrade in Billing/);
  });

  it('lets the same store analyse once it is on a bigger plan', async () => {
    await seedAudits(PLANS[0]!.limits.audits);
    subscription = active('Rankvora AI Growth');
    const reply = await call('/api/audits/run', { method: 'POST', token: a.token() });
    assert.equal(reply.status, 202, reply.text);
  });

  it('refuses a batch of fixes that would pass the allowance, and a batch that fits goes through', async () => {
    const free = PLANS[0]!.limits.fixes;
    await assert.rejects(assertWithinAllowance(a.storeId, 'fixes', free + 1), (error: unknown) => (error as { code?: string }).code === 'PLAN_LIMIT_REACHED');
    await assert.doesNotReject(assertWithinAllowance(a.storeId, 'fixes', free));
  });

  it('keeps the last known plan when Shopify cannot be reached, so a paying store is not locked out', async () => {
    subscription = active('Rankvora AI Growth');
    await status();
    shopifyDown = true;
    // Make the stored plan stale so Shopify is asked again, and fails.
    const row = await db.select().from(schema.pageSettings).where(and(eq(schema.pageSettings.storeId, a.storeId), eq(schema.pageSettings.slug, 'sys:billing-plan')));
    await db.update(schema.pageSettings).set({ values: { ...(row[0]!.values as object), checkedAt: '2020-01-01T00:00:00Z' } }).where(eq(schema.pageSettings.id, row[0]!.id));
    assert.equal((await planInForce(a.storeId)).planId, 'growth');
    await seedAudits(PLANS[0]!.limits.audits + 1);
    await assert.doesNotReject(assertWithinAllowance(a.storeId, 'audits'));
  });

  it('is Free for a store billing has never seen and Shopify cannot answer for', async () => {
    shopifyDown = true;
    assert.equal((await planInForce(a.storeId)).planId, 'free');
  });
});
