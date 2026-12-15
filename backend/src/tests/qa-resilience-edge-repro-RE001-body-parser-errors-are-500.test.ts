// ─── REPRO RE-001: every body-parser failure is answered 500 "Internal server error" (logged as a server fault) ─────────
//
// STATUS: failed at HEAD (98/98); an uncommitted change to middleware/error.ts now maps these errors (clientErrorStatus), so it passes in the
// working tree and stays as the regression test for the whole class. Extends qa-inventory-features-repro-IF001 (malformed + oversize JSON on two routes) to the whole class
// and to every route: app.ts mounts express.json() BEFORE the routers and the authenticator, so these errors reach middleware/error.ts, whose
// statusCodeOf() only honours ApiError and RequestValidationError. body-parser's errors carry `status`/`statusCode`/`expose` (http-errors),
// which are ignored, so each becomes a 500 + a console.error with a stack ("a server fault") that an ANONYMOUS caller can produce at will:
//   • malformed JSON                         -> should be 400            (SyntaxError, type entity.parse.failed)
//   • JSON that is a bare null / string / number (strict mode)  -> 400   (SyntaxError, type entity.parse.failed)
//   • body over the 100 kb express.json limit -> should be 413          (type entity.too.large)
//   • Content-Type charset the parser cannot decode (charset=nonsense)  -> 415 (type charset.unsupported)
//   • Content-Encoding the parser cannot inflate (br / compress)        -> 415 (type encoding.unsupported)
//   • a client that aborts mid-body            -> 400 (type request.aborted)  [not asserted: needs a raw socket]
// Fix: in errorHandler, map `err.status`/`err.statusCode` in 400..499 with `err.expose === true` (http-errors) to that status with a
// generic message, and keep logging them at the access-line level instead of as a stack-traced 5xx.

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { call, makeTenant, startApp, stopApp, type Tenant } from './helpers/qa-inventory-core.js';

let tenant: Tenant;
before(async () => { await startApp(); tenant = await makeTenant('re001'); });
after(async () => { await stopApp(); });

const ROUTES: Array<[string, string]> = [
  ['POST', '/api/audits/run'],
  ['PUT', '/api/users/me'],
  ['POST', '/api/findings/bulk-status'],
  ['PUT', '/api/page-settings/title-tags'],
  ['POST', '/api/auth/shopify/embedded'],
  ['POST', '/api/client-errors'],
  ['POST', '/api/product-images/products/1/upload'],
];

const CASES: Array<{ name: string; headers: Record<string, string>; body: string; expect: number[] }> = [
  { name: 'malformed JSON', headers: { 'Content-Type': 'application/json' }, body: '{"a": ', expect: [400] },
  { name: 'bare null', headers: { 'Content-Type': 'application/json' }, body: 'null', expect: [400] },
  { name: 'bare string', headers: { 'Content-Type': 'application/json' }, body: '"text"', expect: [400] },
  { name: 'bare number', headers: { 'Content-Type': 'application/json' }, body: '123', expect: [400] },
  { name: 'oversize body', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ values: { big: 'x'.repeat(150_000) } }), expect: [413] },
  { name: 'unsupported charset', headers: { 'Content-Type': 'application/json; charset=nonsense' }, body: '{}', expect: [400, 415] },
  { name: 'unsupported content-encoding', headers: { 'Content-Type': 'application/json', 'Content-Encoding': 'br' }, body: '{}', expect: [400, 415] },
];

describe('RE-001 body-parser errors', () => {
  for (const [method, path] of ROUTES) {
    for (const entry of CASES) {
      for (const signedIn of [true, false]) {
        it(`${method} ${path} · ${entry.name} · ${signedIn ? 'signed in' : 'anonymous'}`, async () => {
          const reply = await call(path, { method, token: signedIn ? tenant.token() : null, rawBody: entry.body, headers: entry.headers });
          assert.ok(entry.expect.includes(reply.status), `got ${reply.status} ${reply.text.slice(0, 140)}; expected ${entry.expect.join('/')}`);
          assert.doesNotMatch(reply.text, /Internal server error/);
        });
      }
    }
  }
});
