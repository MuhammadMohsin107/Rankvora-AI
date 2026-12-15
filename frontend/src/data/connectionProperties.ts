import { fetchGoogleSites } from './google.repository';
import { fetchAnalyticsProperties } from './analytics.repository';

/** One property the connected Google account can read, for the merchant to choose between. */
export interface ConnectableProperty {
  id: string;
  label: string;
}

/**
 * What the signed-in Google account can read, for the integration with this id. Only Search Console
 * (`gsc`) and Analytics (`ga4`) have anything to choose; every other id has none and resolves empty.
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
  return [];
}
