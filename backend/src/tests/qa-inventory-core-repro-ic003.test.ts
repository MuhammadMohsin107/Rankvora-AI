// ─── REPRO IC-003: a bulk status change that repeats an id is refused as "not found" (npm test) ─
// Expected to FAIL until fixed. POST /api/findings/bulk-status checks `eligibleIds.length !== input.ids.length`
// (services/finding.service.ts:156). The eligibility query returns each finding once, so a request that lists
// the same real finding twice — a double-click that submits [7,7], a UI that concatenates two selections —
// has 1 eligible row against 2 ids and is answered 404 "One or more findings were not found" although every
// id exists and belongs to the caller. The ids should be de-duplicated before they are counted.
import assert from 'node:assert/strict';
import { after, before, it } from 'node:test';
import { call, makeTenant, seedAuditWithFinding, startApp, stopApp } from './helpers/qa-inventory-core.js';

before(startApp);
after(stopApp);

it('IC-003 bulk-status with a repeated id succeeds and changes the finding once', async () => {
  const t = await makeTenant('ic003');
  const { findingId } = await seedAuditWithFinding(t.storeId);
  const reply = await call('/api/findings/bulk-status', { method: 'POST', token: t.token(), body: { ids: [findingId, findingId], status: 'reviewed' } });
  assert.equal(reply.status, 200, reply.text);
  assert.equal(reply.json.data.length, 1);
  assert.equal(reply.json.data[0].status, 'reviewed');
});
