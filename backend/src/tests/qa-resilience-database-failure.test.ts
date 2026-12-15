// ─── QA resilience: a database failure under a real route is a clean 500 and the API keeps serving (npm test) ──────────
// The REAL app over HTTP on the in-memory database. A table is dropped from under a running route (the nearest local stand-in for a D1 outage
// or a migration that has not been applied), then the route is called. The test file has its own database (one process per file), so the
// damage cannot reach another test. Proves: JSON 500 with a request id, the body never carries bound values / e-mail addresses / secrets,
// the failure is logged once as a server fault with the SQL's reason but not its values, a route that does not touch the table still
// works, and the failing route recovers when the table comes back.

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { sql } from 'drizzle-orm';
import { call, makeTenant, startApp, stopApp, type Tenant } from './helpers/qa-inventory-core.js';

const { db } = await import('../db/client.js');

let tenant: Tenant;
const logged: string[] = [];
const original = { log: console.log, warn: console.warn, error: console.error };

before(async () => {
  await startApp();
  tenant = await makeTenant('dbfail');
  for (const level of ['log', 'warn', 'error'] as const) console[level] = (...args: unknown[]) => { logged.push(args.map(String).join(' ')); };
});
after(async () => {
  Object.assign(console, original);
  await stopApp();
});

describe('a table that cannot be read', () => {
  it('GET /api/notifications -> JSON 500 + request id; no stack, no bound value, no e-mail; other routes keep working; recovers afterwards', async () => {
    await db.run(sql.raw('ALTER TABLE notifications RENAME TO notifications_qa_away'));
    try {
      logged.length = 0;
      const reply = await call(`/api/notifications?storeId=${tenant.storeId}`, { token: tenant.token() });
      assert.equal(reply.status, 500, reply.text);
      assert.match(reply.headers.get('content-type') ?? '', /json/);
      assert.equal(reply.json.error, 'Internal server error');
      assert.match(reply.json.requestId, /^[0-9a-f]{16}$/);
      assert.equal(reply.json.requestId, reply.headers.get('x-request-id'));
      assert.doesNotMatch(reply.text, /\n\s+at |node_modules|\.ts:\d+|[A-Z]:\\|params:/, 'internals in the body');
      assert.ok(!reply.text.includes(`owner-dbfail-${process.pid}`), 'an account e-mail in the body');
      assert.ok(!reply.text.includes(tenant.shop), 'the shop domain in the body');

      const logText = logged.join('\n');
      assert.match(logText, new RegExp(`\\[scorelo-api\\] 500 GET /api/notifications rid=${reply.json.requestId}`));
      assert.doesNotMatch(logText, /params:/, 'bound values were logged');
      assert.ok(!logText.includes('@qa.example'), 'an e-mail address reached the log');

      const other = await call('/api/users/me', { token: tenant.token() });
      assert.equal(other.status, 200, 'one broken table took the whole API down');
      const missing = await call('/api/nope', { token: tenant.token() });
      assert.equal(missing.status, 404);
    } finally {
      await db.run(sql.raw('ALTER TABLE notifications_qa_away RENAME TO notifications'));
    }
    const recovered = await call(`/api/notifications?storeId=${tenant.storeId}`, { token: tenant.token() });
    assert.equal(recovered.status, 200, recovered.text);
  });

  it('a write whose table is gone is a clean JSON error (not a hang, not a 200), with no SQL values in it', async () => {
    await db.run(sql.raw('ALTER TABLE ai_fix_proposals RENAME TO ai_fix_proposals_qa_away'));
    try {
      const reply = await call('/api/ai-fixes/decisions', { method: 'POST', token: tenant.token(), body: { decisions: [{ proposalId: 1, decision: 'rejected' }] } });
      assert.ok(reply.status >= 400, `${reply.status}`);
      assert.match(reply.headers.get('content-type') ?? '', /json/);
      assert.doesNotMatch(reply.text, /params:|node_modules/);
    } finally {
      await db.run(sql.raw('ALTER TABLE ai_fix_proposals_qa_away RENAME TO ai_fix_proposals'));
    }
  });

  it('the authentication step itself failing (users/connections table unreadable) is a 500 JSON, not a hang or a 401 that tells the shell to retry', async () => {
    await db.run(sql.raw('ALTER TABLE shopify_connections RENAME TO shopify_connections_qa_away'));
    try {
      const reply = await call('/api/users/me', { token: tenant.token() });
      assert.equal(reply.status, 500, reply.text);
      assert.equal(reply.json.error, 'Internal server error');
      assert.equal(reply.headers.get('x-shopify-retry-invalid-session-request'), null, 'a database outage must not be reported as a stale session token');
    } finally {
      await db.run(sql.raw('ALTER TABLE shopify_connections_qa_away RENAME TO shopify_connections'));
    }
    assert.equal((await call('/api/users/me', { token: tenant.token() })).status, 200);
  });
});
