import type { StepPayload, AutomationConsent } from '../data/onboarding.repository';
import { REQUIRED_FIELD_MESSAGE } from '../data/onboarding.repository';
import type { GuidedSetup } from './types';

/**
 * Turns what the setup screen holds into what the server's step endpoint accepts.
 *
 * The screen was built against a demo vocabulary (industry slugs, "improve first" choices, US/CA codes).
 * The server's schema is `.strict()` and closed: a label it does not know, or a key it does not list, is a 400.
 * Everything here mirrors backend/src/schemas/onboarding.schema.ts and services/onboarding-signals.ts.
 */

/** The industries the demo screen offers, as [slug, label]. Labels are the server's exact `INDUSTRY_OPTIONS` entries. */
export const INDUSTRY_CHOICES: [string, string][] = [
  ['apparel', 'Apparel & fashion'], ['jewellery', 'Jewellery & accessories'], ['beauty', 'Beauty & personal care'],
  ['health', 'Health & supplements'], ['food', 'Food & beverage'], ['home-furniture', 'Home & furniture'],
  ['electronics', 'Electronics & gadgets'], ['sports', 'Sports & outdoors'], ['toys', 'Toys, games & hobbies'],
  ['baby', 'Baby & kids'], ['pets', 'Pet supplies'], ['garden', 'Garden & plants'], ['other', 'Other'],
];

/**
 * The industry label the server accepts for a value the screen holds, or null when it is none of them.
 * A demo slug is translated; a label the server itself sent (live mode keeps labels) passes through when `accepted`
 * lists it. With no list to check against, only the known demo slugs and labels qualify.
 */
export function industryLabel(value: string, accepted?: readonly string[]): string | null {
  const known = accepted && accepted.length > 0 ? accepted : INDUSTRY_CHOICES.map(([, label]) => label);
  const fromSlug = INDUSTRY_CHOICES.find(([slug]) => slug === value)?.[1];
  const label = fromSlug ?? value;
  return known.includes(label) ? label : null;
}

/** The server's pillar keys (PILLAR_KEYS). */
export const PILLARS = ['seo', 'speed', 'content', 'cro', 'ai-discovery'] as const;

/** What the demo's "improve first" choices mean, as pillars. A pillar key maps to itself. */
const IMPROVE_TO_PILLAR: Record<string, (typeof PILLARS)[number]> = {
  'search-snippets': 'seo',
  'product-content': 'content',
  blog: 'content',
  'ai-discovery': 'ai-discovery',
  'store-performance': 'speed',
};

export function pillarFor(choice: string): string | null {
  if ((PILLARS as readonly string[]).includes(choice)) return choice;
  return IMPROVE_TO_PILLAR[choice] ?? null;
}

/** `targetCountries` holds country names (the server's detected country is a name too). The demo's codes are translated. */
const COUNTRY_CODES: Record<string, string> = { US: 'United States', CA: 'Canada' };
export const countryNameFor = (value: string): string => COUNTRY_CODES[value] ?? value;

/** Server limits that the step schema enforces; checked here so the merchant is told what to change rather than meeting a 400. */
const MAX_KEYWORDS = 10;
const MAX_KEYWORD_LENGTH = 60;
const MAX_COMPETITORS = 5;
export const LIVE_LIMITS = { keywords: MAX_KEYWORDS, keywordLength: MAX_KEYWORD_LENGTH, competitors: MAX_COMPETITORS } as const;

export interface OnboardingDraft {
  setup: GuidedSetup;
  /** Used when the store name was left blank: Shopify's own name for the shop. */
  shopName: string;
  /** The industry labels the server accepts, when it said (the snapshot's `options.industries`). */
  industryOptions?: readonly string[];
}

const unique = (list: string[]): string[] => [...new Set(list)];

/**
 * The step payloads that record a finished setup, in the order the server needs them: steps 1, 2, 3 and 5
 * (measurement, 4, stores nothing). Throws an Error written for the merchant when an answer is missing or
 * cannot be sent, so nothing is half-saved by a request that was always going to be refused.
 */
export function buildStepPayloads({ setup: s, shopName, industryOptions }: OnboardingDraft): StepPayload[] {
  const organizationName = (s.storeName || shopName).trim();
  const brandName = (s.brandName || shopName).trim();
  if (!organizationName) throw new Error(REQUIRED_FIELD_MESSAGE.organizationName);
  if (!brandName) throw new Error(REQUIRED_FIELD_MESSAGE.brandName);

  const targetCountries = unique(s.markets.map(countryNameFor).filter(Boolean));
  if (targetCountries.length === 0) throw new Error(REQUIRED_FIELD_MESSAGE.targetCountries);

  if (s.industries.length === 0) throw new Error(REQUIRED_FIELD_MESSAGE.industries);
  const labels = s.industries.map((value) => industryLabel(value, industryOptions));
  if (labels.some((label) => label === null)) throw new Error('Choose an industry from the list.');
  const industries = unique(labels as string[]);

  const contentLanguage = (s.language || '').trim();
  if (!contentLanguage) throw new Error(REQUIRED_FIELD_MESSAGE.contentLanguage);

  const priorityPillars = unique(s.improveFirst.map(pillarFor).filter((p): p is string => p !== null));
  if (priorityPillars.length === 0) throw new Error(REQUIRED_FIELD_MESSAGE.priorityPillars);

  const targetKeywords = unique(s.targetKeywords.map((k) => k.trim().toLowerCase()).filter(Boolean));
  if (targetKeywords.length > MAX_KEYWORDS) throw new Error(`Keep at most ${MAX_KEYWORDS} keywords. Untick some on the keywords step.`);
  if (targetKeywords.some((k) => k.length > MAX_KEYWORD_LENGTH)) throw new Error(`A keyword can be at most ${MAX_KEYWORD_LENGTH} characters.`);

  const competitorDomains = unique(s.competitors.map((c) => c.trim().toLowerCase()).filter(Boolean));
  if (competitorDomains.length > MAX_COMPETITORS) throw new Error(`Keep at most ${MAX_COMPETITORS} competitors. Untick some on the competitors step.`);

  const consent: AutomationConsent | '' | undefined = s.automationConsent;
  if (!consent) throw new Error(REQUIRED_FIELD_MESSAGE.automationConsent);

  return [
    { step: 1, organizationName, targetCountries },
    { step: 2, brandName, industries, contentLanguage },
    { step: 3, priorityPillars, targetKeywords, competitorDomains },
    { step: 5, automationConsent: consent },
  ];
}
