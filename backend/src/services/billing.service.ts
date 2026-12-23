import { and, eq, gte, sql } from 'drizzle-orm';
import { db } from '../db/client.js';
import { aiFixProposals, audits } from '../db/schema.js';
import { env } from '../config/env.js';
import { ApiError } from '../middleware/error.js';
import { resolveShopifyClient } from '../audit-engine/store-data/index.js';
import { StoreDataError } from '../audit-engine/store-data/types.js';
import { describeError } from '../lib/logger.js';
import { adminAppUrl, findShopForStore } from './shopify-embedded.service.js';
import { readDocument, writeDocument } from './store-document.service.js';
import {
  METERS,
  METER_KEYS,
  PLANS,
  monthWindow,
  planById,
  planForSubscriptionName,
  subscriptionNameFor,
  yearlyMonthlyEquivalent,
  yearlyPrice,
  type MeterKey,
  type PlanDef,
  type PlanId,
} from './billing-plans.js';

/**
 * ─── Billing through Shopify ─────────────────────────────────────────
 *
 * Shopify is the source of truth for what a store pays. A paid plan is an app subscription the merchant approved
 * on Shopify's own screen; this file never sees a card and records no price of its own. Reading "which plan is
 * this store on" is asking Shopify for its active subscription, and a store with none is on Free.
 *
 *   subscribe   creates the subscription and returns Shopify's approval address. Nothing is charged, and the
 *               plan does not change, until the merchant approves there.
 *   cancel      Free is the absence of a subscription, so choosing it cancels the active one (prorated).
 *   status      the plan from Shopify, plus this month's REAL usage counted from the database.
 *
 * TEST CHARGES UNLESS BILLING_LIVE=true (config/env.ts): the approval screen is real, nothing is billed.
 *
 * ─── Why the plan is cached ──────────────────────────────────────────
 * Allowances are checked on the audit and fix paths, and those must not depend on Shopify answering. The plan
 * read from Shopify is kept in a store document and re-read when it is over an hour old; if Shopify cannot be
 * reached, the last known plan stands. A store never seen by billing is Free.
 */

const PLAN_KEY = 'billing-plan';
const PLAN_FRESH_MS = 60 * 60 * 1000;

export type BillingInterval = 'monthly' | 'yearly';

export interface CurrentPlan {
  planId: PlanId;
  /** Null on Free, which has no subscription. */
  interval: BillingInterval | null;
  /** True when the subscription is a Shopify test charge: approved, nothing billed. */
  test: boolean;
  status: string | null;
  /** When the paid period ends and renews, from Shopify. Null on Free. */
  renewsOn: string | null;
  subscriptionId: string | null;
}

interface CachedPlan extends CurrentPlan {
  checkedAt: string;
}

const FREE: CurrentPlan = { planId: 'free', interval: null, test: false, status: null, renewsOn: null, subscriptionId: null };

interface ActiveSubscription {
  id: string;
  name: string;
  status: string;
  test: boolean;
  currentPeriodEnd: string | null;
  lineItems: Array<{ plan?: { pricingDetails?: { __typename?: string; interval?: string } } }>;
}

const ACTIVE_SUBSCRIPTIONS = /* GraphQL */ `
  query ActiveSubscriptions {
    currentAppInstallation {
      activeSubscriptions {
        id
        name
        status
        test
        currentPeriodEnd
        lineItems { plan { pricingDetails { __typename ... on AppRecurringPricing { interval } } } }
      }
    }
  }
`;

const CREATE_SUBSCRIPTION = /* GraphQL */ `
  mutation CreateSubscription(
    $name: String!
    $returnUrl: URL!
    $test: Boolean
    $lineItems: [AppSubscriptionLineItemInput!]!
    $replacementBehavior: AppSubscriptionReplacementBehavior
  ) {
    appSubscriptionCreate(name: $name, returnUrl: $returnUrl, test: $test, lineItems: $lineItems, replacementBehavior: $replacementBehavior) {
      confirmationUrl
      userErrors { field message }
    }
  }
`;

const CANCEL_SUBSCRIPTION = /* GraphQL */ `
  mutation CancelSubscription($id: ID!) {
    appSubscriptionCancel(id: $id, prorate: true) {
      userErrors { field message }
    }
  }
`;

/** A failure talking to Shopify, said once, in words for the merchant. The transport's own text stays in the log. */
function shopifyProblem(error: unknown, doing: string): ApiError {
  if (error instanceof ApiError) return error;
  if (error instanceof StoreDataError && error.code === 'NOT_CONNECTED') {
    return new ApiError(409, 'Connect your Shopify store first.', 'SHOPIFY_NOT_CONNECTED');
  }
  console.error(`[scorelo-billing] ${doing} failed — ${describeError(error)}`);
  return new ApiError(502, 'Shopify could not be reached to check billing. Try again shortly.', 'BILLING_UNAVAILABLE');
}

async function readActiveSubscription(storeId: number): Promise<ActiveSubscription | null> {
  // Passive: reading billing must not mark a token revoked or renew it; the merchant's own action decides that.
  const client = await resolveShopifyClient(storeId, { passive: true });
  const data = await client.graphql<{ currentAppInstallation?: { activeSubscriptions?: ActiveSubscription[] } }>(ACTIVE_SUBSCRIPTIONS);
  const active = data.currentAppInstallation?.activeSubscriptions ?? [];
  // Only a subscription this app created is a plan. Anything else on the installation is not ours to interpret.
  return active.find((subscription) => subscription.status === 'ACTIVE' && planForSubscriptionName(subscription.name)) ?? null;
}

function currentFrom(subscription: ActiveSubscription | null): CurrentPlan {
  if (!subscription) return FREE;
  const plan = planForSubscriptionName(subscription.name)!;
  const interval = subscription.lineItems?.[0]?.plan?.pricingDetails?.interval;
  return {
    planId: plan.id,
    interval: interval === 'ANNUAL' ? 'yearly' : 'monthly',
    test: subscription.test === true,
    status: subscription.status,
    renewsOn: subscription.currentPeriodEnd ?? null,
    subscriptionId: subscription.id,
  };
}

async function remember(storeId: number, plan: CurrentPlan): Promise<void> {
  const cached: CachedPlan = { ...plan, checkedAt: new Date().toISOString() };
  await writeDocument(storeId, PLAN_KEY, cached);
}

/**
 * The plan this store is on, asked of Shopify. Throws when Shopify cannot answer: the Billing page says so rather
 * than showing a plan it does not know.
 */
export async function refreshCurrentPlan(storeId: number): Promise<CurrentPlan> {
  let subscription: ActiveSubscription | null;
  try {
    subscription = await readActiveSubscription(storeId);
  } catch (error) {
    throw shopifyProblem(error, 'reading the active subscription');
  }
  const plan = currentFrom(subscription);
  await remember(storeId, plan);
  return plan;
}

/**
 * The plan to enforce allowances by: the stored one while it is fresh, otherwise Shopify's answer, and the last
 * known one when Shopify cannot be reached. Never throws.
 */
export async function planInForce(storeId: number): Promise<CurrentPlan> {
  const cached = await readDocument<CachedPlan>(storeId, PLAN_KEY);
  const fresh = cached && Date.now() - Date.parse(cached.checkedAt) < PLAN_FRESH_MS;
  if (cached && fresh && planById(cached.planId)) return cached;
  try {
    return await refreshCurrentPlan(storeId);
  } catch {
    return cached && planById(cached.planId) ? cached : FREE;
  }
}

export interface UsageLine {
  key: MeterKey;
  label: string;
  unit: string;
  used: number;
  limit: number;
}

/** What this store has really done this month, counted from the database. No estimate, no stored counter. */
export async function usageThisMonth(storeId: number): Promise<Record<MeterKey, number>> {
  const { start } = monthWindow();
  const [auditRows, fixRows] = await Promise.all([
    db
      .select({ n: sql<number>`count(*)` })
      .from(audits)
      .where(and(eq(audits.storeId, storeId), eq(audits.source, 'engine'), gte(audits.runAt, start))),
    db
      .select({ n: sql<number>`count(*)` })
      .from(aiFixProposals)
      .where(and(eq(aiFixProposals.storeId, storeId), eq(aiFixProposals.status, 'applied'), gte(aiFixProposals.decidedAt, start))),
  ]);
  return { audits: Number(auditRows[0]?.n ?? 0), fixes: Number(fixRows[0]?.n ?? 0) };
}

/**
 * Refuses an action that would take the store past its plan's monthly allowance.
 *
 * `adding` is how many the action would use. The refusal names the plan, the allowance and what is used, and
 * sends the merchant to Billing, so it reads as a choice and not as a fault.
 */
export async function assertWithinAllowance(storeId: number, meter: MeterKey, adding = 1): Promise<void> {
  const current = await planInForce(storeId);
  const plan = planById(current.planId) ?? PLANS[0]!;
  const limit = plan.limits[meter];
  const used = (await usageThisMonth(storeId))[meter];
  if (used + adding <= limit) return;
  const what = METERS[meter].label.toLowerCase();
  throw new ApiError(
    403,
    used >= limit
      ? `Your ${plan.name} plan includes ${limit.toLocaleString('en-US')} ${what} a month, and all of them are used. They reset on the 1st. Upgrade in Billing to continue now.`
      : `This would use ${adding.toLocaleString('en-US')} ${what}, and your ${plan.name} plan has ${(limit - used).toLocaleString('en-US')} of ${limit.toLocaleString('en-US')} left this month. Upgrade in Billing, or do fewer at once.`,
    'PLAN_LIMIT_REACHED',
  );
}

export interface PlanView {
  id: PlanId;
  name: string;
  blurb: string;
  monthlyPrice: number;
  /** What a year costs, and that as a monthly figure. Null on Free. */
  yearlyPrice: number | null;
  yearlyMonthlyPrice: number | null;
  limits: Record<MeterKey, number>;
  features: string[];
}

export interface BillingStatus {
  plans: PlanView[];
  current: CurrentPlan;
  usage: UsageLine[];
  period: { start: string; end: string };
  /** True while charges are Shopify test charges (BILLING_LIVE is not "true"): approval is real, billing is not. */
  testCharges: boolean;
  shopConnected: boolean;
}

function viewOf(plan: PlanDef): PlanView {
  return {
    id: plan.id,
    name: plan.name,
    blurb: plan.blurb,
    monthlyPrice: plan.monthlyPrice,
    yearlyPrice: plan.monthlyPrice ? yearlyPrice(plan.monthlyPrice) : null,
    yearlyMonthlyPrice: plan.monthlyPrice ? yearlyMonthlyEquivalent(plan.monthlyPrice) : null,
    limits: plan.limits,
    features: plan.features,
  };
}

export async function getBillingStatus(storeId: number): Promise<BillingStatus> {
  const shop = await findShopForStore(storeId);
  // No installed shop means no Shopify to ask: Free, said as such, and the page offers no purchase.
  const current = shop ? await refreshCurrentPlan(storeId) : FREE;
  const plan = planById(current.planId) ?? PLANS[0]!;
  const used = await usageThisMonth(storeId);
  const { start, end } = monthWindow();
  return {
    plans: PLANS.map(viewOf),
    current,
    usage: METER_KEYS.map((key) => ({ key, label: METERS[key].label, unit: METERS[key].unit, used: used[key], limit: plan.limits[key] })),
    period: { start: start.toISOString(), end: end.toISOString() },
    testCharges: !env.billingLive,
    shopConnected: Boolean(shop),
  };
}

/** Shopify's own addresses only: the merchant's browser is sent here, so nothing else may be returned as one. */
function isShopifyAddress(address: string): boolean {
  try {
    const url = new URL(address);
    return url.protocol === 'https:' && (url.hostname === 'shopify.com' || url.hostname.endsWith('.shopify.com') || url.hostname.endsWith('.myshopify.com'));
  } catch {
    return false;
  }
}

/**
 * Starts a plan change. For a paid plan, returns Shopify's approval address (nothing changes until it is
 * approved there). For Free, cancels the active subscription and returns no address.
 */
export async function changePlan(storeId: number, planId: PlanId, interval: BillingInterval): Promise<{ confirmationUrl: string | null }> {
  const target = planById(planId);
  if (!target) throw new ApiError(400, 'Unknown plan.', 'PLAN_UNKNOWN');
  const shop = await findShopForStore(storeId);
  if (!shop) throw new ApiError(409, 'Connect your Shopify store first. Plans are billed through Shopify.', 'SHOPIFY_NOT_CONNECTED');

  const current = await refreshCurrentPlan(storeId);

  if (target.monthlyPrice === 0) {
    if (!current.subscriptionId) throw new ApiError(409, 'You are already on the Free plan.', 'ALREADY_ON_PLAN');
    try {
      const client = await resolveShopifyClient(storeId);
      const result = await client.graphql<{ appSubscriptionCancel?: { userErrors?: Array<{ message: string }> } }>(CANCEL_SUBSCRIPTION, { id: current.subscriptionId });
      const errors = result.appSubscriptionCancel?.userErrors ?? [];
      if (errors.length > 0) {
        console.error(`[scorelo-billing] cancel refused: ${errors.map((e) => e.message).join('; ')}`);
        throw new ApiError(502, 'Shopify did not cancel the subscription. Try again, or cancel it from your Shopify admin.', 'BILLING_REFUSED');
      }
    } catch (error) {
      throw shopifyProblem(error, 'cancelling the subscription');
    }
    await refreshCurrentPlan(storeId);
    return { confirmationUrl: null };
  }

  if (current.planId === target.id && current.interval === interval) {
    throw new ApiError(409, `You are already on the ${target.name} plan, billed ${interval}.`, 'ALREADY_ON_PLAN');
  }

  const price = interval === 'yearly' ? yearlyPrice(target.monthlyPrice) : target.monthlyPrice;
  // What the merchant pays per month, now and after: a higher monthly cost applies at once, a lower one waits for
  // the period already paid for to end.
  const currentPlan = planById(current.planId);
  const currentMonthly = currentPlan
    ? current.interval === 'yearly' ? yearlyMonthlyEquivalent(currentPlan.monthlyPrice) : currentPlan.monthlyPrice
    : 0;
  const targetMonthly = interval === 'yearly' ? yearlyMonthlyEquivalent(target.monthlyPrice) : target.monthlyPrice;

  const returnUrl = env.shopifyApiKey ? adminAppUrl(shop, '/billing?subscribed=1') : `${env.frontendUrl.replace(/\/+$/, '')}/billing?subscribed=1`;

  let confirmationUrl: string | undefined;
  try {
    const client = await resolveShopifyClient(storeId);
    const result = await client.graphql<{ appSubscriptionCreate?: { confirmationUrl?: string; userErrors?: Array<{ message: string }> } }>(CREATE_SUBSCRIPTION, {
      name: subscriptionNameFor(target),
      returnUrl,
      test: !env.billingLive,
      lineItems: [{ plan: { appRecurringPricingDetails: { price: { amount: price, currencyCode: 'USD' }, interval: interval === 'yearly' ? 'ANNUAL' : 'EVERY_30_DAYS' } } }],
      replacementBehavior: targetMonthly >= currentMonthly ? 'APPLY_IMMEDIATELY' : 'APPLY_ON_NEXT_BILLING_CYCLE',
    });
    const errors = result.appSubscriptionCreate?.userErrors ?? [];
    if (errors.length > 0) {
      console.error(`[scorelo-billing] subscription refused: ${errors.map((e) => e.message).join('; ')}`);
      throw new ApiError(502, 'Shopify did not accept that plan. Try again shortly.', 'BILLING_REFUSED');
    }
    confirmationUrl = result.appSubscriptionCreate?.confirmationUrl;
  } catch (error) {
    throw shopifyProblem(error, 'creating the subscription');
  }

  if (!confirmationUrl || !isShopifyAddress(confirmationUrl)) {
    console.error('[scorelo-billing] Shopify returned no usable approval address');
    throw new ApiError(502, 'Shopify did not return an approval page. Try again shortly.', 'BILLING_UNAVAILABLE');
  }
  return { confirmationUrl };
}
