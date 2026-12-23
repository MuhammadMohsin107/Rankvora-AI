import { api } from '../lib/api';

/**
 * ─── Billing ─────────────────────────────────────────────────────────
 *
 * Plans are charged by Shopify, on the merchant's Shopify invoice. The server reads which plan the store is on from
 * Shopify, counts this month's usage from its own records, and starts a plan change by asking Shopify for an
 * approval page. This client takes no payment and holds no price of its own: every figure on the page is the
 * server's answer.
 */

export type PlanId = 'free' | 'growth' | 'scale';
export type MeterKey = 'audits' | 'fixes';
export type BillingInterval = 'monthly' | 'yearly';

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
  current: {
    planId: PlanId;
    interval: BillingInterval | null;
    /** True while the subscription is a Shopify test charge: approved, nothing billed. */
    test: boolean;
    status: string | null;
    renewsOn: string | null;
    subscriptionId: string | null;
  };
  usage: Array<{ key: MeterKey; label: string; unit: string; used: number; limit: number }>;
  period: { start: string; end: string };
  /** True while the server creates test charges. Approval is real, billing is not. */
  testCharges: boolean;
  shopConnected: boolean;
}

export const fetchBilling = () => api.get<BillingStatus>('/billing');

/** For a paid plan, Shopify's approval address (go there to approve); for Free, null once the subscription is cancelled. */
export const changePlan = (planId: PlanId, interval: BillingInterval) =>
  api.post<{ confirmationUrl: string | null }>('/billing/plan', { planId, interval });
