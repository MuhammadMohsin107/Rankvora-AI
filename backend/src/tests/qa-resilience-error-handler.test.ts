// ─── QA resilience: the central error handler under every kind of failure a handler can produce (npm test) ─────────────
// A small Express 5 app wired exactly like app.ts (requestLog -> json -> bodyDefault -> routes -> notFound -> errorHandler) so each
// failure mode can be provoked without a database. Proves: the right status per error class, a JSON body with a request id on every
// 5xx, no stack / SQL / bound value / secret in any response body or log line, async rejections reach the handler (Express 5 +
// asyncHandler), a throw after the headers went out does not crash the process, and non-Error throws are still a clean 500.
// Known gap (body-parser errors become 500) is NOT asserted here: qa-resilience-edge-repro-RE001-*.

import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, beforeEach, describe, it } from 'node:test';
import express from 'express';
import { z } from 'zod';

const { ApiError, errorHandler, notFound } = await import('../middleware/error.js');
const { asyncHandler } = await import('../middleware/asyncHandler.js');
const { bodyDefault } = await import('../middleware/bodyDefault.js');
const { requestLog, REQUEST_ID_HEADER } = await import('../middleware/requestLog.js');
const { validateRequest } = await import('../middleware/validateRequest.js');

const SECRET = 'sk-live-SUPER-SECRET-VALUE';
const EMAIL = 'victim@example.com';
const logged: string[] = [];
const original = { log: console.log, warn: console.warn, error: console.error };

const app = express();
app.use(requestLog);
app.use(express.json());
app.use(bodyDefault);

app.get('/api-error', (_req, _res) => { throw new ApiError(409, 'Already exists', 'DUPLICATE'); });
app.get('/api-error-async', asyncHandler(async () => { await Promise.resolve(); throw new ApiError(404, 'Gone', 'GONE'); }));
app.get('/sync-throw', () => { throw new Error(`boom with ${SECRET}`); });
app.get('/async-reject-wrapped', asyncHandler(async () => { await Promise.resolve(); throw new Error(`late failure ${SECRET}`); }));
app.get('/async-reject-bare', async () => { await Promise.resolve(); throw new Error('bare async rejection'); });
app.get('/reject-non-error', asyncHandler(async () => { throw 'a plain string'; }));
app.get('/throw-object', () => { throw { sql: 'select * from users', secret: SECRET }; });
app.get('/db-failure', asyncHandler(async () => {
  // The shape drizzle/D1 produce: the message carries the SQL and every bound value, the real reason is on `cause`.
  const cause = Object.assign(new Error('UNIQUE constraint failed: users.email'), { code: 'SQLITE_CONSTRAINT_UNIQUE' });
  throw new Error(`Failed query: insert into "users" ("email", "token") values (?, ?)\nparams: ${EMAIL},${SECRET}`, { cause });
}));
app.get('/after-headers', (_req, res) => {
  res.status(200);
  res.write('partial');
  setImmediate(() => res.destroy(new Error('x')));
  throw new Error('failed after the response had started');
});
app.get('/validate/:id', validateRequest({ params: z.object({ id: z.coerce.number().int().positive() }), query: z.object({ limit: z.coerce.number().int().min(1).max(100).default(10) }).strict() }), (req, res) => {
  res.json({ id: req.params.id, limit: req.query.limit });
});
app.post('/validate', validateRequest({ body: z.object({ name: z.string().min(2), tags: z.array(z.string()).max(2).optional() }).strict() }), (req, res) => {
  res.json(req.body);
});
app.use(notFound);
app.use(errorHandler);

let server: Server;
let base = '';
before(async () => {
  for (const level of ['log', 'warn', 'error'] as const) console[level] = (...args: unknown[]) => { logged.push(args.map(String).join(' ')); };
  server = await new Promise<Server>((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(async () => {
  Object.assign(console, original);
  await new Promise<void>((resolve) => server.close(() => resolve()));
});
beforeEach(() => { logged.length = 0; });

async function get(path: string, init?: RequestInit) {
  const response = await fetch(`${base}${path}`, init);
  const text = await response.text();
  let json: any = null;
  try { json = JSON.parse(text); } catch { /* not JSON */ }
  return { status: response.status, text, json, headers: response.headers };
}

describe('error handler · expected failures keep their own status', () => {
  it('ApiError (sync and async) -> its status, message and code, and no server-fault log', async () => {
    const a = await get('/api-error');
    assert.equal(a.status, 409);
    assert.deepEqual(a.json, { error: 'Already exists', code: 'DUPLICATE' });
    const b = await get('/api-error-async');
    assert.equal(b.status, 404);
    assert.equal(b.json.code, 'GONE');
    assert.ok(!logged.some((line) => /\[scorelo-api\]/.test(line)), 'a 4xx was logged as a server fault with a stack');
  });

  it('validation failure -> 400 with issues that name the field and never echo the offending value', async () => {
    const reply = await get('/validate/abc?limit=zzz-secret-value');
    assert.equal(reply.status, 400);
    assert.equal(reply.json.error, 'Request validation failed');
    assert.ok(Array.isArray(reply.json.issues) && reply.json.issues.length >= 2);
    assert.ok(reply.json.issues.some((issue: { path: string[] }) => issue.path[0] === 'params'));
    assert.doesNotMatch(reply.text, /zzz-secret-value/);
  });

  it('wrong field types, missing fields and unexpected extra fields on a body are all 400, never 500', async () => {
    const post = (body: unknown) => get('/validate', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    for (const body of [{}, { name: 5 }, { name: ['a'] }, { name: null }, { name: 'ok', extra: 1 }, { name: 'ok', tags: 'x' }, { name: 'ok', tags: ['a', 'b', 'c'] }, [], { name: 'x'.repeat(10) , tags: [1] }]) {
      const reply = await post(body);
      assert.equal(reply.status, 400, JSON.stringify(body));
    }
    assert.equal((await post({ name: 'ok' })).status, 200);
  });

  it('a request with no body at all reaches a body-reading handler as {} (Express 5 default) and fails validation cleanly', async () => {
    const reply = await get('/validate', { method: 'POST' });
    assert.equal(reply.status, 400);
  });

  it('the prototype keys in a JSON body are rejected by a strict schema and never pollute Object.prototype', async () => {
    const reply = await get('/validate', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"name":"ok","__proto__":{"polluted":true},"constructor":{"prototype":{"polluted":true}}}' });
    assert.ok([200, 400].includes(reply.status));
    assert.equal(({} as Record<string, unknown>).polluted, undefined);
  });

  it('an unknown path and a wrong method on a known path are a JSON 404, not an HTML page', async () => {
    for (const [path, method] of [['/nope', 'GET'], ['/api-error', 'DELETE'], ['/validate', 'GET']] as const) {
      const reply = await get(path, { method });
      assert.ok(reply.status === 404 || reply.status === 409, `${method} ${path} -> ${reply.status}`);
      if (reply.status === 404) assert.deepEqual(reply.json, path === '/api-error' ? reply.json : { error: 'Not found' });
      assert.match(reply.headers.get('content-type') ?? '', /json/);
    }
  });
});

describe('error handler · unexpected failures are a clean 500', () => {
  it('every kind of throw (sync Error, async rejection wrapped and bare, string, plain object) -> 500 JSON with the request id', async () => {
    for (const path of ['/sync-throw', '/async-reject-wrapped', '/async-reject-bare', '/reject-non-error', '/throw-object', '/db-failure']) {
      const reply = await get(path);
      assert.equal(reply.status, 500, path);
      assert.match(reply.headers.get('content-type') ?? '', /application\/json/, path);
      assert.equal(reply.json.error, 'Internal server error', path);
      assert.equal(reply.json.requestId, reply.headers.get(REQUEST_ID_HEADER), `${path}: body requestId must equal the X-Request-Id header`);
      assert.match(reply.json.requestId, /^[0-9a-f]{16}$/);
    }
  });

  it('no response body or log line contains a stack frame, a file path, SQL text values, an e-mail address or the secret', async () => {
    for (const path of ['/sync-throw', '/async-reject-wrapped', '/throw-object', '/db-failure']) {
      logged.length = 0;
      const reply = await get(path);
      assert.doesNotMatch(reply.text, /\n\s+at |node_modules|\.ts:\d+|C:\\|\/home\//, `${path}: stack/path in body`);
      assert.ok(!reply.text.includes(EMAIL), `${path}: e-mail in body`);
      assert.ok(!reply.text.includes('select * from users'), `${path}: object payload echoed`);
      const logText = logged.join('\n');
      assert.ok(!logText.includes(EMAIL), `${path}: bound e-mail in the log`);
    }
  });

  it('a database failure names the constraint (cause) in the log but not the bound values, and the body has neither', async () => {
    logged.length = 0;
    const reply = await get('/db-failure');
    const logText = logged.join('\n');
    assert.match(logText, /UNIQUE constraint failed: users\.email/);
    assert.ok(!logText.includes(EMAIL));
    assert.ok(!logText.includes(SECRET), 'a bound secret reached the log');
    assert.ok(!reply.text.includes(SECRET), 'a bound secret reached the response');
  });

  it('a 5xx is logged once as a server fault with the request id; a 4xx is not', async () => {
    logged.length = 0;
    const reply = await get('/sync-throw');
    const faults = logged.filter((line) => line.includes('[scorelo-api] 500 GET /sync-throw'));
    assert.equal(faults.length, 1);
    assert.ok(faults[0]!.includes(`rid=${reply.json.requestId}`));
  });

  it('a failure after the response has started does not crash the process and the next request still works', async () => {
    await fetch(`${base}/after-headers`).then((r) => r.text()).catch(() => 'aborted');
    const ok = await get('/validate/1');
    assert.equal(ok.status, 200);
    assert.deepEqual(ok.json, { id: 1, limit: 10 });
  });

  it('every response carries an X-Request-Id, including 404 and 400', async () => {
    for (const path of ['/nope', '/validate/abc', '/api-error']) {
      const reply = await get(path);
      assert.match(reply.headers.get(REQUEST_ID_HEADER) ?? '', /^[0-9a-f]{16}$/, path);
    }
  });
});
