import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '../../host/Toast';
import * as repo from '../../data/billing.repository';
import * as embedded from '../../lib/embedded';
import { Billing } from './Billing';

const plans: repo.PlanView[] = [
  { id: 'free', name: 'Free', blurb: 'For now and then.', monthlyPrice: 0, yearlyPrice: null, yearlyMonthlyPrice: null, limits: { audits: 15, fixes: 25 }, features: ['Every feature, with the monthly allowances below'] },
  { id: 'growth', name: 'Growth', blurb: 'Analyse often.', monthlyPrice: 79, yearlyPrice: 758.4, yearlyMonthlyPrice: 63.2, limits: { audits: 90, fixes: 300 }, features: ['Every feature, with the monthly allowances below', 'Everything in Free'] },
  { id: 'scale', name: 'Scale', blurb: 'Big catalogues.', monthlyPrice: 199, yearlyPrice: 1910.4, yearlyMonthlyPrice: 159.2, limits: { audits: 300, fixes: 1500 }, features: ['Every feature, with the monthly allowances below', 'Everything in Growth'] },
];
const status = (over: Partial<repo.BillingStatus> = {}): repo.BillingStatus => ({
  plans,
  current: { planId: 'free', interval: null, test: false, status: null, renewsOn: null, subscriptionId: null },
  usage: [{ key: 'audits', label: 'Analyses', unit: 'analyses / month', used: 3, limit: 15 }, { key: 'fixes', label: 'Saved fixes', unit: 'fixes / month', used: 0, limit: 25 }],
  period: { start: '2026-12-01T00:00:00Z', end: '2027-01-01T00:00:00Z' },
  testCharges: true, shopConnected: true, ...over,
});
const mount = (path = '/billing') => render(<MemoryRouter initialEntries={[path]}><ToastProvider><Billing /></ToastProvider></MemoryRouter>);

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) { this.setAttribute('open', ''); };
  HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) { this.removeAttribute('open'); };
});
afterEach(() => { vi.restoreAllMocks(); });

describe('Billing', () => {
  it('shows the plan Shopify reports and this month’s real usage against its allowances', async () => {
    vi.spyOn(repo, 'fetchBilling').mockResolvedValue(status());
    mount();
    expect(await screen.findByText('Account info')).toBeTruthy();
    expect(document.body.textContent).toContain('3 of 15 analyses used · 20%');
    expect(document.body.textContent).toContain('0 of 25 fixes used · 0%');
    expect(screen.getAllByText('Current plan').length).toBeGreaterThan(0);
    expect(document.body.textContent).toContain('Nothing to bill');
  });

  it('says when charges are tests, and when the current plan is one', async () => {
    vi.spyOn(repo, 'fetchBilling').mockResolvedValue(status({ current: { planId: 'growth', interval: 'yearly', test: true, status: 'ACTIVE', renewsOn: '2027-01-15T00:00:00Z', subscriptionId: 'gid://1' } }));
    mount();
    expect(await screen.findByText('Test charges')).toBeTruthy();
    expect(screen.getByText('Test charge')).toBeTruthy();
    expect(document.body.textContent).toContain('Shopify invoice');
    expect(document.body.textContent).toContain('Plan renews on');
  });

  it('shows the server’s reason when billing cannot be read, never a plan it does not know', async () => {
    vi.spyOn(repo, 'fetchBilling').mockRejectedValue(new Error('Shopify could not be reached to check billing. Try again shortly.'));
    mount();
    expect(await screen.findByText('Billing could not be read')).toBeTruthy();
    expect(document.body.textContent).toContain('Shopify could not be reached');
    expect(screen.queryByText('Account info')).toBeNull();
  });

  it('prices come from the server: yearly shows the monthly equivalent and the yearly total', async () => {
    vi.spyOn(repo, 'fetchBilling').mockResolvedValue(status());
    mount();
    await screen.findByText('Account info');
    expect(document.body.textContent).toContain('$79');
    fireEvent.click(screen.getByText('Yearly'));
    await waitFor(() => expect(document.body.textContent).toContain('$63.20'));
    expect(document.body.textContent).toContain('$758.40 billed yearly');
  });

  it('sends the merchant to Shopify’s approval page, and claims nothing before it', async () => {
    vi.spyOn(repo, 'fetchBilling').mockResolvedValue(status());
    const change = vi.spyOn(repo, 'changePlan').mockResolvedValue({ confirmationUrl: 'https://admin.shopify.com/store/x/charges/1/confirm' });
    const leave = vi.spyOn(embedded, 'openOutsideAdmin').mockImplementation(() => undefined);
    mount();
    await screen.findByText('Account info');
    await act(async () => { fireEvent.click(screen.getByText('Upgrade to Growth')); });
    await waitFor(() => expect(change).toHaveBeenCalledWith('growth', 'monthly'));
    expect(leave).toHaveBeenCalledWith('https://admin.shopify.com/store/x/charges/1/confirm');
    expect(document.body.textContent).not.toContain('Plan changed');
  });

  it('shows a refusal from the server instead of pretending the plan changed', async () => {
    vi.spyOn(repo, 'fetchBilling').mockResolvedValue(status());
    vi.spyOn(repo, 'changePlan').mockRejectedValue(new Error('Shopify did not accept that plan. Try again shortly.'));
    const leave = vi.spyOn(embedded, 'openOutsideAdmin').mockImplementation(() => undefined);
    mount();
    await screen.findByText('Account info');
    await act(async () => { fireEvent.click(screen.getByText('Upgrade to Growth')); });
    expect(await screen.findByText('Shopify did not accept that plan. Try again shortly.')).toBeTruthy();
    expect(leave).not.toHaveBeenCalled();
  });

  it('asks before cancelling a paid plan, then cancels', async () => {
    vi.spyOn(repo, 'fetchBilling').mockResolvedValue(status({ current: { planId: 'growth', interval: 'monthly', test: false, status: 'ACTIVE', renewsOn: null, subscriptionId: 'gid://1' } }));
    const change = vi.spyOn(repo, 'changePlan').mockResolvedValue({ confirmationUrl: null });
    mount();
    await screen.findByText('Account info');
    fireEvent.click(screen.getByText('Downgrade to Free'));
    expect(await screen.findByText('Go back to the Free plan?')).toBeTruthy();
    expect(change).not.toHaveBeenCalled();
    await act(async () => { fireEvent.click(screen.getByText('Cancel subscription')); });
    await waitFor(() => expect(change).toHaveBeenCalledWith('free', 'monthly'));
  });

  it('offers no purchase without a connected store', async () => {
    vi.spyOn(repo, 'fetchBilling').mockResolvedValue(status({ shopConnected: false }));
    mount();
    expect(await screen.findByText('Connect your Shopify store to change plan')).toBeTruthy();
    expect(screen.getByText('Upgrade to Growth').hasAttribute('disabled')).toBe(true);
  });

  it('warns when an allowance is nearly used', async () => {
    vi.spyOn(repo, 'fetchBilling').mockResolvedValue(status({ usage: [{ key: 'audits', label: 'Analyses', unit: 'analyses / month', used: 14, limit: 15 }, { key: 'fixes', label: 'Saved fixes', unit: 'fixes / month', used: 0, limit: 25 }] }));
    mount();
    expect(await screen.findByText('Analyses is at 80% or more')).toBeTruthy();
  });

  it('after Shopify sends the merchant back, reads the plan fresh and says so', async () => {
    const read = vi.spyOn(repo, 'fetchBilling').mockResolvedValue(status());
    mount('/billing?subscribed=1');
    expect(await screen.findByText('Back from Shopify')).toBeTruthy();
    expect(read).toHaveBeenCalled();
  });
});
