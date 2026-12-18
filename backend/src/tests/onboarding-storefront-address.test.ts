// ─── Guided setup: the storefront address must be a public website (audit M18) (npm test) ───
// Step 1 asks for the store's storefront address. It is kept with the setup answers and, when setup is finished, written
// to the store's own address (`stores.url`), which the server then requests (audits, the bot test, speed tests). Settings
// refuses a private, local or credentialed address; guided setup only checked that the text parsed and had a dot, so
// `10.0.0.5`, `localhost.` or `user:pw@example.com` went straight through. It now applies Settings' own rule
// (isPublicStorefrontAddress, schemas/store.schema.ts), so the two cannot disagree.
// The database is the in-memory one built from the real D1 migration; nothing leaves the machine.

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

await import('./helpers/database.js');
const { eq } = await import('drizzle-orm');
const { db } = await import('../db/client.js');
const { insertReturning } = await import('../db/returning.js');
const { onboardingState, stores, users } = await import('../db/schema.js');
const { completeOnboarding, saveOnboardingStep } = await import('../services/onboarding.service.js');
const { writeOnboardingPreferences } = await import('../services/onboarding-preferences.service.js');

const realFetch = globalThis.fetch;
before(() => {
  globalThis.fetch = (async (input: Parameters<typeof fetch>[0]) => {
    throw new Error(`a test must not call out: ${String(input)}`);
  }) as typeof fetch;
});
after(() => { globalThis.fetch = realFetch; });

let counter = 0;
/** An account and a store that is not connected to Shopify (so setup reads nothing from outside). */
async function store() {
  counter += 1;
  const user = await insertReturning(users, { fullName: 'T', email: `setup-address${counter}@example.com` });
  const created = await insertReturning(stores, {
    ownerId: user.id, workspaceName: 'W', name: 'S', url: 'https://example.com', platform: 'Shopify',
    industry: 'x', country: 'PK', timezone: 'UTC', currency: 'PKR',
  });
  return { userId: user.id, storeId: created.id };
}

const savedDomain = async (storeId: number) =>
  (await db.select().from(onboardingState).where(eq(onboardingState.storeId, storeId)))[0]?.primaryDomain ?? null;
const storeAddress = async (storeId: number) =>
  (await db.select({ url: stores.url }).from(stores).where(eq(stores.id, storeId)))[0]?.url;

describe('the storefront address typed in guided setup (M18)', () => {
  const refused = [
    '10.0.0.5',
    '192.168.1.1',
    'http://169.254.169.254/latest/meta-data/',
    'http://127.0.0.1:3000',
    '0x7f.0.0.1',
    '2130706433',
    'http://[::1]/',
    'http://localhost./',
    'https://intranet.local',
    'https://shop.internal',
    'https://example.com:8080',
    'https://user:pw@example.com',
  ];
  for (const typed of refused) {
    it(`refuses ${typed}, which is not a public website, and saves nothing`, async () => {
      const { userId, storeId } = await store();
      await assert.rejects(
        saveOnboardingStep(userId, { step: 1, primaryDomain: typed }, storeId),
        (error: { statusCode?: number; code?: string }) => error.statusCode === 400 && error.code === 'ONBOARDING_INVALID_DOMAIN',
      );
      assert.equal(await savedDomain(storeId), null);
    });
  }

  const accepted: Array<[string, string]> = [
    ['example.com', 'https://example.com'],
    ['  brand.com  ', 'https://brand.com'],
    ['https://www.brand.co.uk/collections/x?y=1#z', 'https://www.brand.co.uk'],
    ['HTTPS://Shop.Brand.COM/', 'https://shop.brand.com'],
    ['http://brand.com:80', 'http://brand.com'],
    ['https://brand.com:443', 'https://brand.com'],
  ];
  for (const [typed, stored] of accepted) {
    it(`still accepts ${JSON.stringify(typed)} and keeps its origin`, async () => {
      const { userId, storeId } = await store();
      await saveOnboardingStep(userId, { step: 1, primaryDomain: typed }, storeId);
      assert.equal(await savedDomain(storeId), stored);
    });
  }

  it('still lets the field be cleared, and leaves it alone when it is not sent', async () => {
    const { userId, storeId } = await store();
    await saveOnboardingStep(userId, { step: 1, primaryDomain: 'brand.com' }, storeId);
    await saveOnboardingStep(userId, { step: 1, organizationName: 'Brand' }, storeId);
    assert.equal(await savedDomain(storeId), 'https://brand.com');
    await saveOnboardingStep(userId, { step: 1, primaryDomain: '' }, storeId);
    assert.equal(await savedDomain(storeId), null);
  });

  it('still refuses text that is not an address at all, as before', async () => {
    const { userId, storeId } = await store();
    for (const typed of ['http://', 'no dots here', 'a b.com']) {
      await assert.rejects(saveOnboardingStep(userId, { step: 1, primaryDomain: typed }, storeId), { code: 'ONBOARDING_INVALID_DOMAIN' }, typed);
    }
  });
});

describe('finishing guided setup writes the store address only if it is a public website (M18)', () => {
  /** A store whose required answers are all in, with `primaryDomain` as an older build could have saved it. */
  async function readyStore(primaryDomain: string) {
    const made = await store();
    await db.insert(onboardingState).values({
      storeId: made.storeId, organizationName: 'Acme Co', brandName: 'Acme', primaryDomain, industries: ['Apparel & fashion'],
      targetCountries: ['Pakistan'], priorityPillars: ['seo'], automationConsent: 'ask',
    });
    await writeOnboardingPreferences(made.storeId, { contentLanguage: 'en' });
    return made;
  }

  for (const saved of ['http://10.0.0.5', 'https://localhost./', 'https://user:pw@brand.example', 'http://169.254.169.254']) {
    it(`refuses an answer saved before the check (${saved}) and leaves the store address and setup as they were`, async () => {
      const { userId, storeId } = await readyStore(saved);
      await assert.rejects(
        completeOnboarding(userId, storeId),
        (error: { statusCode?: number; code?: string; message?: string }) =>
          error.statusCode === 400 && error.code === 'ONBOARDING_INVALID_DOMAIN' && /step 1/i.test(error.message ?? ''),
      );
      assert.equal(await storeAddress(storeId), 'https://example.com');
      const [state] = await db.select().from(onboardingState).where(eq(onboardingState.storeId, storeId));
      assert.equal(state!.completedAt, null, 'setup must not be marked finished');
    });
  }

  it('writes a public address as before', async () => {
    const { userId, storeId } = await readyStore('https://www.brand.example');
    await completeOnboarding(userId, storeId);
    assert.equal(await storeAddress(storeId), 'https://www.brand.example');
    const [state] = await db.select().from(onboardingState).where(eq(onboardingState.storeId, storeId));
    assert.notEqual(state!.completedAt, null);
  });

  it('finishes without writing an address when none was typed', async () => {
    const { userId, storeId } = await store();
    await db.insert(onboardingState).values({
      storeId, organizationName: 'Acme Co', brandName: 'Acme', industries: ['Apparel & fashion'],
      targetCountries: ['Pakistan'], priorityPillars: ['seo'], automationConsent: 'ask',
    });
    await writeOnboardingPreferences(storeId, { contentLanguage: 'en' });
    await completeOnboarding(userId, storeId);
    assert.equal(await storeAddress(storeId), 'https://example.com');
  });
});
