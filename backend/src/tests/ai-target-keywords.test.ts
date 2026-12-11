/**
 * The search terms a merchant chose in setup reach the message that drafts their titles and
 * descriptions — and a store that chose none sends what it always did.
 */

import assert from 'node:assert/strict';
import { after, describe, it } from 'node:test';
import { closeDatabase, db } from '../db/client.js';
import { insertReturning } from '../db/returning.js';
import { onboardingState, stores, users } from '../db/schema.js';
import { buildFixMessage, FIX_SYSTEM_PROMPT } from '../lib/ai/prompt.js';
import { readBusinessContext } from '../services/business-context.service.js';
import type { FixPlanContext } from '../lib/ai/provider.js';
import './helpers/database.js';

const plan = (business: FixPlanContext['business']): FixPlanContext => ({
  findingTitle: 'Pages missing a meta description',
  problem: null,
  storeName: 'Acme',
  field: 'seo.description',
  fieldLabel: 'meta description',
  minLength: 70,
  maxLength: 160,
  guidance: 'Describe the page.',
  business,
  targets: [{ ref: 'r1', resourceType: 'product', title: 'Mug', currentValue: '' }],
} as unknown as FixPlanContext);

async function makeStore(email: string) {
  const user = await insertReturning(users, { fullName: 'Keywords', email });
  return insertReturning(stores, {
    ownerId: user.id, workspaceName: 'K', name: 'K', url: 'https://k.myshopify.com', platform: 'Shopify', industry: 'x', country: 'x', timezone: 'UTC', currency: 'USD',
  });
}

describe('target search terms in AI drafts', () => {
  after(() => closeDatabase());

  it('names the chosen terms in the drafting message', async () => {
    const store = await makeStore('keywords-chosen@test.local');
    await db.insert(onboardingState).values({ storeId: store.id, targetKeywords: ['stoneware mug', 'handmade\nmug'] });

    const business = await readBusinessContext(store.id);
    assert.deepEqual(business.targetKeywords, ['stoneware mug', 'handmade\nmug']);

    const message = buildFixMessage(plan(business));
    // One line, whatever was typed into a term.
    assert.match(message, /^Target search terms the merchant chose: stoneware mug, handmade mug$/m);
    assert.match(FIX_SYSTEM_PROMPT, /target search terms/);
  });

  it('says nothing about them for a store that chose none', async () => {
    const store = await makeStore('keywords-none@test.local');
    await db.insert(onboardingState).values({ storeId: store.id });

    const business = await readBusinessContext(store.id);
    assert.deepEqual(business.targetKeywords, []);
    assert.doesNotMatch(buildFixMessage(plan(business)), /search terms/i);
  });
});
