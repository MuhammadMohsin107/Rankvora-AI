/**
 * ─── The plans ───────────────────────────────────────────────────────
 *
 * ONE place that says what a plan is, so the price a merchant approves at Shopify, the allowance the server
 * enforces and the figure the Billing page shows cannot drift apart. Edit here; nothing else holds a price.
 *
 * EVERY PLAN INCLUDES EVERY FEATURE. Plans differ only in how much a store can do each month, because those
 * are the two things that cost money to serve and that Rankvora AI can count for real:
 *
 *   audits   analyses started from the app (each reads the whole catalogue from Shopify)
 *   fixes    fixes saved to the store (each is a write to Shopify)
 *
 * The page does not promise anything not listed here: no support tier, no audit frequency, no feature that is
 * only on a higher plan, because nothing in the product is gated that way.
 *
 * These numbers are a starting point set by the developer, not a market decision — change them freely. Raising a
 * limit takes effect at once; lowering one applies to the next month's count too, since usage is counted live.
 */

export const PLAN_IDS = ['free', 'growth', 'scale'] as const;
export type PlanId = (typeof PLAN_IDS)[number];

export const METER_KEYS = ['audits', 'fixes'] as const;
export type MeterKey = (typeof METER_KEYS)[number];

export const METERS: Record<MeterKey, { label: string; unit: string }> = {
  audits: { label: 'Analyses', unit: 'analyses / month' },
  fixes: { label: 'Saved fixes', unit: 'fixes / month' },
};

export interface PlanDef {
  id: PlanId;
  name: string;
  /** USD per month when paid monthly. 0 = free, which is no subscription at Shopify at all. */
  monthlyPrice: number;
  blurb: string;
  limits: Record<MeterKey, number>;
  features: string[];
}

/** Paying for a year at once costs this much less than twelve months. Shown to the merchant and charged. */
export const YEARLY_DISCOUNT = 0.2;

const EVERYTHING = 'Every feature, with the monthly allowances below';

export const PLANS: PlanDef[] = [
  {
    id: 'free',
    name: 'Free',
    monthlyPrice: 0,
    blurb: 'Every feature, for a store that checks in now and then.',
    limits: { audits: 15, fixes: 25 },
    features: [EVERYTHING, 'Audits, health scores and recommendations', 'Search Console, Analytics, Merchant Center and Business Profile data'],
  },
  {
    id: 'growth',
    name: 'Growth',
    monthlyPrice: 79,
    blurb: 'Room to analyse often and save fixes in bulk.',
    limits: { audits: 90, fixes: 300 },
    features: [EVERYTHING, 'Everything in Free'],
  },
  {
    id: 'scale',
    name: 'Scale',
    monthlyPrice: 199,
    blurb: 'For large catalogues that change every day.',
    limits: { audits: 300, fixes: 1500 },
    features: [EVERYTHING, 'Everything in Growth'],
  },
];

export function planById(id: string | null | undefined): PlanDef | null {
  return PLANS.find((plan) => plan.id === id) ?? null;
}

/** What one year costs when paid at once, rounded to the cent. */
export function yearlyPrice(monthlyPrice: number): number {
  return Math.round(monthlyPrice * 12 * (1 - YEARLY_DISCOUNT) * 100) / 100;
}

/** The yearly price as a monthly figure, for display ("$63.20 a month, billed yearly"). */
export function yearlyMonthlyEquivalent(monthlyPrice: number): number {
  return Math.round((yearlyPrice(monthlyPrice) / 12) * 100) / 100;
}

/** The name given to the subscription at Shopify, which is also how a subscription is recognised later. */
export const subscriptionNameFor = (plan: PlanDef): string => `Rankvora AI ${plan.name}`;

export function planForSubscriptionName(name: string): PlanDef | null {
  return PLANS.find((plan) => plan.monthlyPrice > 0 && subscriptionNameFor(plan) === name) ?? null;
}

/** The calendar month (UTC) a count belongs to. Allowances reset on its first day, not on a billing anniversary. */
export function monthWindow(now: Date = new Date()): { start: Date; end: Date } {
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
  return { start, end };
}
