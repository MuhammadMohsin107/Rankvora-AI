import { eq } from 'drizzle-orm';
import { db } from '../db/client.js';
import { onboardingState } from '../db/schema.js';
import { domainOf } from '../lib/ai/engines/index.js';

/**
 * The names and addresses a store is known by: what the merchant told guided setup, with the store's
 * own record behind it. Used to ask about the brand and to recognise it in answers.
 */
export interface BrandIdentity {
  brand: string;
  /** Other names the merchant gave the brand. */
  aliases: string[];
  /** Hosts without "www.", the one the merchant publishes first. */
  domains: string[];
}

export async function brandIdentity(store: { id: number; name: string; url: string }): Promise<BrandIdentity> {
  const [row] = await db
    .select({
      brandName: onboardingState.brandName,
      organizationName: onboardingState.organizationName,
      primaryDomain: onboardingState.primaryDomain,
      brandedTerms: onboardingState.brandedTerms,
    })
    .from(onboardingState)
    .where(eq(onboardingState.storeId, store.id))
    .limit(1);

  const withScheme = (value: string) => (/^https?:\/\//i.test(value) ? value : `https://${value}`);
  const domains = [row?.primaryDomain, store.url]
    .map((value) => (value?.trim() ? domainOf(withScheme(value.trim())) : null))
    .filter((value): value is string => value !== null);
  const terms: unknown = row?.brandedTerms;

  return {
    brand: row?.brandName?.trim() || row?.organizationName?.trim() || store.name,
    aliases: Array.isArray(terms)
      ? terms.filter((term): term is string => typeof term === 'string' && term.trim().length >= 3).map((term) => term.trim())
      : [],
    domains: [...new Set(domains)],
  };
}
