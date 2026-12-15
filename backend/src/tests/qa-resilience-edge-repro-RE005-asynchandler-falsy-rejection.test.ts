// ─── REPRO RE-005: a handler wrapped in asyncHandler that rejects with a falsy value is answered 404 "Not found" ────────
//
// REGRESSION TEST (failed before the fix). middleware/asyncHandler.ts is `Promise.resolve(handler(...)).catch(next)`. `next(undefined)`, `next(null)`,
// `next(0)` and `next('')` mean "no error, continue routing" to Express, so a rejection with such a value (`Promise.reject()`, a library that
// rejects with undefined, `throw null`) is not an error to Express at all: the request falls through every router and reaches app.ts's `notFound` handler:
// a JSON `404 {"error":"Not found"}` for a route that exists — the failure is swallowed (no 5xx log line, no request-id in the body). (Without the wrapper,
// Express 5 itself turns the same rejection into an Error("Rejected promise") and a 500, as the last test shows.)
// Fix: `.catch((error) => next(error ?? new Error('Rejected with a non-error value')))` — or any truthy coercion.

import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';
import express from 'express';

const { errorHandler, notFound } = await import('../middleware/error.js');
const { asyncHandler } = await import('../middleware/asyncHandler.js');
const { requestLog } = await import('../middleware/requestLog.js');

const app = express();
app.use(requestLog);
app.get('/reject-undefined', asyncHandler(async () => { return Promise.reject(undefined); }));
app.get('/reject-null', asyncHandler(async () => { throw null; }));
app.get('/reject-empty', asyncHandler(async () => { throw ''; }));
app.get('/bare-reject-undefined', async () => { throw undefined; });
app.use(notFound);
app.use(errorHandler);

let server: ReturnType<typeof app.listen>;
let base = '';
before(async () => {
  server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(async () => { await new Promise<void>((resolve) => server.close(() => resolve())); });

describe('RE-005 falsy rejections', () => {
  for (const path of ['/reject-undefined', '/reject-null', '/reject-empty']) {
    it(`${path} through asyncHandler is a 500, not a 404 "Not found"`, async () => {
      const response = await fetch(`${base}${path}`);
      const text = await response.text();
      assert.equal(response.status, 500, `got ${response.status} ${text.slice(0, 80)}`);
      assert.match(response.headers.get('content-type') ?? '', /json/);
    });
  }

  it('control: the same rejection WITHOUT asyncHandler is a JSON 500 (Express 5 handles it itself)', async () => {
    const response = await fetch(`${base}/bare-reject-undefined`);
    assert.equal(response.status, 500);
    assert.match(response.headers.get('content-type') ?? '', /json/);
  });
});
