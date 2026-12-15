// ─── REPRO BG-008: every audit warns "No AI assistant is set up" even when the store tracks no questions (npm test) ─────
// Expected to FAIL until fixed.
// services/prompt-tracking.service.ts:416 throws AI_NOT_CONFIGURED BEFORE the tracked queries are read (:418-422), so a store that
// never opted into prompt tracking gets a "prompt tracking: ..." warning on every audit (runner.ts:351-360 stores it in
// metadata.snapshotWarnings). Fix direction: read the queries first and return the empty result when there are none.
import assert from 'node:assert/strict';
import { after, describe, it } from 'node:test';
import './helpers/database.js';
import { closeDatabase } from '../db/client.js';
import { runPromptSweep } from '../services/prompt-tracking.service.js';
import { anyEngineConfigured } from '../lib/ai/engines/index.js';
import { insertReturning } from '../db/returning.js';
import { stores, users } from '../db/schema.js';

after(() => closeDatabase());

describe('BG-008 prompt sweep for a store with no tracked questions', () => {
  it('returns an empty result instead of throwing AI_NOT_CONFIGURED', async () => {
    assert.equal(anyEngineConfigured(), false, 'precondition: the test environment has no AI key');
    const user = await insertReturning(users, { fullName: 'P', email: `bg008-${process.pid}@qa.example` });
    const store = await insertReturning(stores, { ownerId: user.id, workspaceName: 'W', name: 'S', url: 'https://bg008.myshopify.com', platform: 'Shopify', industry: 'x', country: 'US', timezone: 'UTC', currency: 'USD' });
    const result = await runPromptSweep(store.id);
    assert.deepEqual({ checked: result.checked, failures: result.failures.length }, { checked: 0, failures: 0 });
  });
});
