// ─── REPRO DB-010: the local database client does not refuse a LIKE/GLOB pattern over D1's 50 bytes ──
// db/client.ts execute() mirrors two D1 limits (100 bound values, 100,000 statement bytes) so a query D1 would
// refuse fails locally too. D1 also refuses "LIKE or GLOB pattern too long" above 50 bytes (the repo cites it
// in services/finding.service.ts and tests/d1-limits.test.ts), but execute() lets it through. That is why
// DB-001 passed every local test.
//
// EXPECTED behaviour: the client throws for such a statement, like it does for the other two limits.
// THIS FILE FAILS until execute() enforces it.

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { sql } from 'drizzle-orm';

await import('./helpers/database.js');
const { db } = await import('../db/client.js');

describe('DB-010: the local client mirrors D1’s LIKE pattern limit', () => {
  it('refuses a bound LIKE pattern of 51 bytes', async () => {
    const pattern = `${'a'.repeat(49)}%x`;
    assert.equal(Buffer.byteLength(pattern), 51);
    await assert.rejects(() => db.all(sql`select 1 where 'abc' like ${pattern}`), /LIKE|50 bytes/i);
  });

  it('still accepts a bound LIKE pattern of exactly 50 bytes', async () => {
    const pattern = `${'a'.repeat(49)}%`;
    assert.equal(Buffer.byteLength(pattern), 50);
    await assert.doesNotReject(() => db.all(sql`select 1 where 'abc' like ${pattern}`));
  });
});
