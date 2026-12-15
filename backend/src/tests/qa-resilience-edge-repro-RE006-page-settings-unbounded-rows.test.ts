// ─── REPRO RE-006: PUT /api/page-settings/:slug lets a signed-in merchant store an unbounded amount of data ───────────
//
// REGRESSION TEST (failed before the fix). routes/page-settings.ts `PUT /:slug` (and `/:pillar/:subPillar`) accepts ANY slug of up to 200 characters (schemas/
// pageSettings.schema.ts: only `sys:` is reserved) and any JSON object up to express.json's 100 kb, with no rate limit and no cap on the number of
// rows per store (services/pageSettings.service.ts upsertPageSettingsBySlug inserts a new page_settings row for every new slug). 120 requests below
// store ~10.8 MB under one store; a loop stores gigabytes in D1 (10 GB per database, shared by every merchant) and slows every query on the table.
// The 200-char slug may also contain spaces and newlines. A fix is a per-store row cap (e.g. 200), a slug allow-list (the slugs the UI really uses), or a rate limit.

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { call, makeTenant, startApp, stopApp, type Tenant } from './helpers/qa-inventory-core.js';

let tenant: Tenant;
before(async () => { await startApp(); tenant = await makeTenant('re006'); });
after(async () => { await stopApp(); });

describe('RE-006 page_settings growth', () => {
  it('120 distinct junk slugs with ~90 kb each are not all accepted', async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 120; i += 1) {
      const reply = await call(`/api/page-settings/junk-${i}-${'z'.repeat(150)}`, { method: 'PUT', token: tenant.token(), body: { values: { blob: 'x'.repeat(90_000) } } });
      statuses.push(reply.status);
    }
    assert.ok(statuses.some((status) => status >= 400), `all ${statuses.length} writes (~${Math.round((statuses.length * 90_000) / 1_000_000)} MB) were accepted`);
  });

  it('a slug with spaces and a newline is refused', async () => {
    const reply = await call(`/api/page-settings/${encodeURIComponent('a b\nc')}`, { method: 'PUT', token: tenant.token(), body: { values: {} } });
    assert.equal(reply.status, 400);
  });
});
