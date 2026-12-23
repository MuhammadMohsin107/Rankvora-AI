import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '../../host/Toast';
import * as merchantRepo from '../../data/merchant.repository';
import * as businessRepo from '../../data/businessProfile.repository';
import { BusinessData, MerchantData, MerchantSummary, plainWords } from './GoogleFeeds';

const wrap = (node: React.ReactNode) => render(<MemoryRouter><ToastProvider>{node}</ToastProvider></MemoryRouter>);
afterEach(() => { vi.restoreAllMocks(); });

const catalogue = (over: Partial<merchantRepo.MerchantCatalogue> = {}): merchantRepo.MerchantCatalogue => ({
  productsRead: 10, complete: true, withGtin: 4, withBrand: 9, withMpn: 2, declaredNoIdentifier: 1, withPrice: 10, inStock: 7, outOfStock: 3, otherAvailability: 0, ...over,
});
const feed = (over: Partial<merchantRepo.MerchantFeed> = {}): merchantRepo.MerchantFeed => ({
  accountId: '111', accountName: 'Main shop', readAt: '2026-12-02T10:00:00Z', statusesNote: null, catalogue: catalogue(),
  destinations: [{ reportingContext: 'SHOPPING_ADS', country: 'US', active: 8, pending: 1, disapproved: 2, expiring: 0 }],
  issues: [{ code: 'missing_gtin', severity: 'DEMOTED', description: 'Missing GTIN', attribute: 'gtin', documentation: null, productCount: 5 }],
  ...over,
});

describe('Merchant Center data', () => {
  it('shows Google’s counts, issues and the attribute coverage it read', async () => {
    vi.spyOn(merchantRepo, 'fetchMerchantFeed').mockResolvedValue(feed());
    wrap(<MerchantData />);
    expect(await screen.findByText('Missing GTIN')).toBeTruthy();
    expect(screen.getByText('Shopping ads · US')).toBeTruthy();
    expect(screen.getByText('Demoted')).toBeTruthy();
    expect(document.body.textContent).toContain('4/10 · 40%');
    expect(document.body.textContent).toContain('All 10 products Google holds were read.');
    expect(document.body.textContent).toContain('1 declare they have no identifier');
  });

  it('says the figures are for a sample when Google holds more than was read', async () => {
    vi.spyOn(merchantRepo, 'fetchMerchantFeed').mockResolvedValue(feed({ catalogue: catalogue({ complete: false }) }));
    wrap(<MerchantData />);
    expect(await screen.findByText(/Google holds more, so these are for that sample/)).toBeTruthy();
  });

  it('reports no approval counts, not zeroes, when Google gives none for this kind of account', async () => {
    vi.spyOn(merchantRepo, 'fetchMerchantFeed').mockResolvedValue(feed({ destinations: null, issues: [], statusesNote: 'Choose a sub-account to see them.' }));
    wrap(<MerchantData />);
    expect(await screen.findByText('Approval counts are not available')).toBeTruthy();
    expect(document.body.textContent).toContain('Not measured');
    expect(screen.queryByText('Approval by destination')).toBeNull();
  });

  it('shows the server’s reason when the feed cannot be read, never an empty feed', async () => {
    vi.spyOn(merchantRepo, 'fetchMerchantFeed').mockRejectedValue(new Error('The Merchant API is not enabled for this server’s Google project yet.'));
    wrap(<MerchantData />);
    expect(await screen.findByText('Merchant Center could not be read')).toBeTruthy();
    expect(document.body.textContent).toContain('not enabled');
    expect(document.body.textContent).not.toContain('Products read');
  });

  it('an account with no products says so instead of drawing empty meters', async () => {
    vi.spyOn(merchantRepo, 'fetchMerchantFeed').mockResolvedValue(feed({ catalogue: catalogue({ productsRead: 0, withGtin: 0, withBrand: 0, withMpn: 0, withPrice: 0, inStock: 0, outOfStock: 0, declaredNoIdentifier: 0 }), issues: [] }));
    wrap(<MerchantData />);
    expect(await screen.findByText('Google holds no products for this account, so there is nothing to measure.')).toBeTruthy();
  });
});

describe('the product feed card on AI Discovery', () => {
  it('reads nothing and claims nothing while Merchant Center is not connected', () => {
    const read = vi.spyOn(merchantRepo, 'fetchMerchantFeed');
    wrap(<MerchantSummary connected={false} />);
    expect(screen.getByText('Not connected')).toBeTruthy();
    expect(read).not.toHaveBeenCalled();
  });

  it('summarises the real read once connected', async () => {
    vi.spyOn(merchantRepo, 'fetchMerchantFeed').mockResolvedValue(feed());
    wrap(<MerchantSummary connected />);
    expect(await screen.findByText('Missing GTIN')).toBeTruthy();
    expect(screen.getByText('Connected')).toBeTruthy();
  });

  it('says it could not read, rather than showing the old "not read yet" copy', async () => {
    vi.spyOn(merchantRepo, 'fetchMerchantFeed').mockRejectedValue(new Error('Google is limiting Merchant Center requests right now. Try again in a minute.'));
    wrap(<MerchantSummary connected />);
    await waitFor(() => expect(document.body.textContent).toContain('Google is limiting'));
    expect(screen.getByText('Not read')).toBeTruthy();
  });
});

describe('Business Profile data', () => {
  const profile = (over: Partial<businessRepo.BusinessProfileData> = {}): businessRepo.BusinessProfileData => ({
    accountId: '55', locationId: '777', readAt: '2026-12-02T10:00:00Z', reviewsNote: null,
    listing: { title: 'Downtown', address: '1 Main St', website: 'https://shop.example', phone: null, primaryCategory: 'Shoe store', hasHours: false, openStatus: 'OPEN', verified: true, mapsUri: null },
    performance: { startDate: '2026-11-01', endDate: '2026-11-28', impressions: { total: 50, searchMobile: 42, searchDesktop: 0, mapsMobile: 0, mapsDesktop: 8 }, actions: { websiteClicks: 11, callClicks: 1, directionRequests: 0, messages: 0, bookings: 0 } },
    reviews: { averageRating: 4.6, totalReviewCount: 132 },
    ...over,
  });

  it('shows the rating, the listing views and the facts the listing carries, naming what is missing', async () => {
    vi.spyOn(businessRepo, 'fetchBusinessProfile').mockResolvedValue(profile());
    wrap(<BusinessData />);
    expect(await screen.findByText('132 reviews')).toBeTruthy();
    expect(document.body.textContent).toContain('Shoe store');
    expect(document.body.textContent).toContain('Not recorded');
    expect(document.body.textContent).toContain('Not given');
  });

  it('shows an unread rating as not measured, never as 0', async () => {
    vi.spyOn(businessRepo, 'fetchBusinessProfile').mockResolvedValue(profile({ reviews: null, reviewsNote: 'The Business Profile APIs are not enabled for this server’s Google project yet.' }));
    wrap(<BusinessData />);
    expect(await screen.findByText('Reviews were not read')).toBeTruthy();
    expect(document.body.textContent).toContain('Not measured');
  });

  it('shows the server’s reason when the profile cannot be read', async () => {
    vi.spyOn(businessRepo, 'fetchBusinessProfile').mockRejectedValue(new Error('That Google account cannot read this business profile.'));
    wrap(<BusinessData />);
    expect(await screen.findByText('Business Profile could not be read')).toBeTruthy();
  });
});

describe('plainWords', () => {
  it('reads Google’s constants as words', () => {
    expect(plainWords('SHOPPING_ADS')).toBe('Shopping ads');
    expect(plainWords('CLOSED_TEMPORARILY')).toBe('Closed temporarily');
  });
});
