import { fetchGoogleSites } from './google.repository';
import { fetchAnalyticsProperties } from './analytics.repository';
import { fetchMerchantAccounts } from './merchant.repository';
import { fetchBusinessLocations } from './businessProfile.repository';

/** One property the connected Google account can read, for the merchant to choose between. */
export interface ConnectableProperty {
  id: string;
  label: string;
}

/**
 * What the signed-in Google account can read, for the integration with this id. Search Console (`gsc`),
 * Analytics (`ga4`), Merchant Center (`gmc`) and Business Profile (`gbp`) have something to choose; every other id
 * has none and resolves empty. A Business Profile option's id is `<accountId>:<locationId>`, because a location id
 * alone does not say which account it sits under.
 * Rejects with the server's own error when Google refuses, so the dialog can say why instead of
 * showing an empty list that looks like "nothing to choose".
 */
export async function loadConnectableProperties(id: string): Promise<ConnectableProperty[]> {
  if (id === 'gsc') {
    const sites = await fetchGoogleSites();
    return sites.map((s) => ({ id: s.siteUrl, label: s.siteUrl }));
  }
  if (id === 'ga4') {
    const props = await fetchAnalyticsProperties();
    return props.map((p) => ({ id: p.propertyId, label: `${p.displayName} (${p.propertyId}) · ${p.account}` }));
  }
  if (id === 'gmc') {
    const accounts = await fetchMerchantAccounts();
    return accounts.map((a) => ({ id: a.accountId, label: `${a.name} (${a.accountId})${a.testAccount ? ' · test account' : ''}` }));
  }
  if (id === 'gbp') {
    const locations = await fetchBusinessLocations();
    return locations.map((l) => ({ id: `${l.accountId}:${l.locationId}`, label: `${l.title}${l.address ? ` · ${l.address}` : ''}` }));
  }
  return [];
}
