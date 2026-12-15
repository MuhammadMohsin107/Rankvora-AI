// ─── REPRO IC-002: unreadable requests are answered 500, not 4xx (npm test) ─────────────────────
// Expected to FAIL until fixed. The central error handler (middleware/error.ts:24-27) treats everything that
// is not an ApiError or RequestValidationError as a 500. But Express's own parsers and router raise errors
// that already carry a status — body-parser's 400 for malformed JSON, 413 for a body over its 100 kB limit,
// the router's 400 for a path that is not valid percent-encoding. The caller sent something unusable; the
// server did not break. Today each one is logged as a 5xx fault (with a stack) and returned as
// "Internal server error", which pages on-call for a stray curl and hides the real reason from the client.
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { call, makeTenant, startApp, stopApp, type Tenant } from './helpers/qa-inventory-core.js';

let t: Tenant;
before(async () => {
  await startApp();
  t = await makeTenant('ic002');
});
after(stopApp);

describe('IC-002 requests the server cannot read', () => {
  it('malformed JSON is a 400', async () => {
    const reply = await call('/api/users/me', { method: 'PUT', token: t.token(), rawBody: '{"fullName":' });
    assert.equal(reply.status, 400, reply.text);
  });

  it('JSON that is just `null` is a 400', async () => {
    const reply = await call('/api/client-errors', { method: 'POST', token: t.token(), rawBody: 'null' });
    assert.equal(reply.status, 400, reply.text);
  });

  it('a body over the 100 kB parser limit is a 413', async () => {
    const reply = await call('/api/users/me', { method: 'PUT', token: t.token(), rawBody: JSON.stringify({ fullName: 'x'.repeat(200_000) }) });
    assert.equal(reply.status, 413, reply.text);
  });

  it('a path that is not valid percent-encoding is a 400', async () => {
    const reply = await call('/api/audits/latest/seo/%E0%A4%A', { token: t.token() });
    assert.equal(reply.status, 400, reply.text);
  });

  it('none of them is reported to the client as an "Internal server error"', async () => {
    const reply = await call('/api/users/me', { method: 'PUT', token: t.token(), rawBody: '{bad' });
    assert.ok(!/Internal server error/.test(reply.text), reply.text);
  });
});
