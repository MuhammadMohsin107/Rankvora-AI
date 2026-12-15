// ─── REPRO DB-003: bulk finding status change rejects a request that names the same id twice ──
// finding.service.ts bulkUpdateFindingStatus(): counts the rows found (SELECT ... WHERE id IN (...), which
// returns each row once) and compares with input.ids.length. bulkFindingStatusSchema does not de-duplicate,
// so ids [5, 5] find ONE row, 1 !== 2, and a valid request for the caller's own finding is answered
// 404 "One or more findings were not found". A double-click or a UI that sends a finding twice (a finding
// listed under two filters) trips it.
//
// THIS FILE IS EXPECTED TO FAIL until the ids are de-duplicated (in the schema, or by comparing with the set).

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

await import('./helpers/database.js');
const { insertReturning } = await import('../db/returning.js');
const { audits, findings, stores, users } = await import('../db/schema.js');
const { bulkUpdateFindingStatus } = await import('../services/finding.service.js');
const { bulkFindingStatusSchema } = await import('../schemas/finding.schema.js');

describe('DB-003: duplicate ids in a bulk status change', () => {
  it('changes the finding once and does not answer 404', async () => {
    const user = await insertReturning(users, { fullName: 'B', email: 'db003@example.com' });
    const store = await insertReturning(stores, { ownerId: user.id, workspaceName: 'W', name: 'S', url: 'https://s.example', platform: 'Shopify', industry: 'x', country: 'PK', timezone: 'UTC', currency: 'PKR' });
    const audit = await insertReturning(audits, { storeId: store.id, overallScore: 5, source: 'engine' });
    const finding = await insertReturning(findings, { auditId: audit.id, pillar: 'seo', subPillar: 'a', title: 't', severity: 'low', affectedCount: 1, affectedLabel: 'p', why: 'w', recommendation: 'r' });

    const input = bulkFindingStatusSchema.parse({ ids: [finding.id, finding.id], status: 'ignored' });
    const changed = await bulkUpdateFindingStatus(user.id, input, store.id);

    assert.deepEqual(changed.map((row) => [row.id, row.status]), [[finding.id, 'ignored']]);
  });
});
