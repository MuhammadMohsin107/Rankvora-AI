// ─── REPRO RE-007: ids and counts are coerced from strings the API's own contract does not mean ─────────────────────
//
// REGRESSION TEST (failed before the fix) (P3, validation hygiene). The id / limit / storeId schemas use `z.coerce.number()`, which is `Number(value)`:
//   • `?storeId[]=1` (the "extended" query parser hands over ['1']) becomes 1 and is ACCEPTED  (Number(['1']) === 1) — on every route that takes a
//     storeId, and `?limit[]=1` is accepted as limit=1 on /api/audits, /api/findings, /api/notifications, /api/ai-fixes/history, /api/reports/*;
//   • `/api/findings/1e3`, `/api/jobs/1e3` etc. are read as id 1000 (Number('1e3')), '0x10' as 16, ' 7 ' as 7.
// Nothing is exposed by this (the store is still resolved from the signed-in user), but the same resource then has several spellings, caches and
// access logs disagree about what was asked, and the array form is a foothold for the next schema that does `.min(1)` on an array. Fix: validate the
// raw string with a digits-only regex before coercing (a shared `positiveInt` helper in schemas/common.schema.ts).

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { call, makeTenant, startApp, stopApp, type Tenant } from './helpers/qa-inventory-core.js';

let tenant: Tenant;
before(async () => { await startApp(); tenant = await makeTenant('re007'); });
after(async () => { await stopApp(); });

describe('RE-007 number coercion', () => {
  it('an array-valued storeId or limit is a 400', async () => {
    for (const path of ['/api/stores/current?storeId[]=1', '/api/dashboard/signals?storeId[]=1', '/api/audits?limit[]=1', '/api/findings?limit[]=1', '/api/notifications?limit[]=1']) {
      const reply = await call(path, { token: tenant.token() });
      assert.equal(reply.status, 400, `${path} -> ${reply.status}`);
    }
  });

  it('an id written in exponent, hex or padded form is a 400, not another spelling of a number', async () => {
    for (const id of ['1e3', '0x10', '%207%20', '1e0']) {
      const reply = await call(`/api/findings/${id}`, { token: tenant.token() });
      assert.equal(reply.status, 400, `/api/findings/${id} -> ${reply.status}`);
    }
  });
});
