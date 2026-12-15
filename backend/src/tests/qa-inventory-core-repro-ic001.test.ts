// ─── REPRO IC-001: an edit with nothing to change is a 500, not a 400 or a no-op (npm test) ─────
// Expected to FAIL until fixed. PUT /api/users/me, PUT /api/stores/current and PATCH /api/integrations/:provider
// accept `{}` (every field is optional in their schemas) and pass it straight to `UPDATE ... SET <nothing>`,
// which Drizzle refuses with "No values to set". The error handler renders that as a 500 "Internal server
// error". A body with no recognised field (or a non-JSON content type, which leaves the body empty) is a
// client mistake, so the answer should be a 400 — or a 200 with the unchanged record — never a 5xx.
//   services/user.service.ts:37, services/store.service.ts:31, services/integration.service.ts:111
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { call, insertReturning, makeTenant, startApp, stopApp, type Tenant } from './helpers/qa-inventory-core.js';

const { integrations } = await import('../db/schema.js');

let t: Tenant;
before(async () => {
  await startApp();
  t = await makeTenant('ic001');
  await insertReturning(integrations, { storeId: t.storeId, provider: 'klaviyo', status: 'not_connected' });
});
after(stopApp);

describe('IC-001 an empty edit', () => {
  for (const [method, path] of [['PUT', '/api/users/me'], ['PUT', '/api/stores/current'], ['PATCH', '/api/integrations/klaviyo']] as const) {
    it(`${method} ${path} with {} is not a server error`, async () => {
      const reply = await call(path, { method, token: t.token(), body: {} });
      assert.ok(reply.status < 500, `${method} ${path} -> ${reply.status} ${reply.text.slice(0, 120)}`);
    });
    it(`${method} ${path} with a text/plain body is not a server error`, async () => {
      const reply = await call(path, { method, token: t.token(), rawBody: 'hello', headers: { 'Content-Type': 'text/plain' } });
      assert.ok(reply.status < 500, `${method} ${path} -> ${reply.status} ${reply.text.slice(0, 120)}`);
    });
  }
});
