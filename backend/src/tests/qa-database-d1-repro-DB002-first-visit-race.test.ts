// ─── REPRO DB-002: two first requests for the same store collide on onboarding_state ──
// onboarding.service.ts loadOrCreateState(): SELECT the store's setup row; when absent INSERT one (plain
// INSERT, no ON CONFLICT); then SELECT again. onboarding_state.store_id is UNIQUE. The merchant's first
// screens fire several requests at once (setup snapshot, suggestions, dashboard signals); on D1 every
// request is its own Worker invocation, so both can pass the SELECT before either INSERT lands. The second
// INSERT then fails with "UNIQUE constraint failed: onboarding_state.store_id" and that request answers 500.
//
// THIS FILE IS EXPECTED TO FAIL until the insert is `.onConflictDoNothing()` (or the unique error is
// recovered by re-reading), as the other get-or-create paths in the app already do.

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

await import('./helpers/database.js');
const { insertReturning } = await import('../db/returning.js');
const { stores, users } = await import('../db/schema.js');
const { getOnboarding } = await import('../services/onboarding.service.js');

describe('DB-002: loadOrCreateState is safe to run twice at once', () => {
  it('two simultaneous first reads of a store both succeed', async () => {
    const user = await insertReturning(users, { fullName: 'R', email: 'db002@example.com' });
    const store = await insertReturning(stores, { ownerId: user.id, workspaceName: 'W', name: 'S', url: 'https://s.example', platform: 'Shopify', industry: 'x', country: 'PK', timezone: 'UTC', currency: 'PKR' });

    const settled = await Promise.allSettled([getOnboarding(user.id, store.id), getOnboarding(user.id, store.id), getOnboarding(user.id, store.id)]);

    const failures = settled.filter((result) => result.status === 'rejected').map((result) => String((result as PromiseRejectedResult).reason?.cause?.message ?? (result as PromiseRejectedResult).reason));
    assert.deepEqual(failures, []);
  });
});
