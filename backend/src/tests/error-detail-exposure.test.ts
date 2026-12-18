// ─── 500 responses: the error's own text is shown only when NODE_ENV is exactly "development" (npm test) ───
// An unexpected failure answers 500 with a generic sentence and the request id. In development it also carried the
// error's text (through describeError, which redacts bound values) so a developer sees what broke without opening the
// log. The test for "development" was `NODE_ENV !== 'production'`, and config/env.ts reads an UNSET NODE_ENV as
// "development" — so staging, preview, the test runner and any server that forgot the variable all answered strangers
// with the text of their internal errors (a table name, a host, a file path).
//
// Same standard as MOCK_AUTH, which is the other thing that must never be on by accident: NODE_ENV is exactly
// "development", and nothing else — not an absent value, not another capitalisation — shows the detail.
//
// What this proves, by calling the real errorHandler with NODE_ENV set to each value in turn:
//   • "development" adds `message`, and it is describeError's text (the same text the log gets), not err.message;
//   • every other setting, including unset, answers with `error` and `requestId` only;
//   • what is not a 500 (a refusal the caller earned) is the same in every setting.

import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import type { NextFunction, Request, Response } from 'express';
import { ApiError, errorHandler } from '../middleware/error.js';
import { describeError } from '../lib/logger.js';

const original = { nodeEnv: process.env.NODE_ENV, error: console.error };

afterEach(() => {
  if (original.nodeEnv === undefined) delete process.env.NODE_ENV;
  else process.env.NODE_ENV = original.nodeEnv;
  console.error = original.error;
});

/** Runs the error handler for `error` with NODE_ENV set to `nodeEnv` (unset when undefined) and returns what it answered. */
function answer(error: unknown, nodeEnv: string | undefined): { status: number; body: Record<string, unknown> } {
  if (nodeEnv === undefined) delete process.env.NODE_ENV;
  else process.env.NODE_ENV = nodeEnv;
  console.error = () => {};
  let sent: { status: number; body: Record<string, unknown> } | undefined;
  const res = {
    locals: {},
    statusCode: 0,
    status(code: number) { this.statusCode = code; return this; },
    json(body: Record<string, unknown>) { sent = { status: this.statusCode, body }; return this; },
    setHeader() { return this; },
  };
  errorHandler(error, { method: 'GET', originalUrl: '/api/x', requestId: 'rid-1' } as unknown as Request, res as unknown as Response, (() => {}) as NextFunction);
  assert.ok(sent, 'the handler answered');
  return sent;
}

// The kind of text a failed query carries: the statement, and the values bound to it.
const internal = () => Object.assign(new Error('Failed query: insert into `users` (email) values (?)\nparams: owner@example.test'), { code: 'SQLITE_CONSTRAINT' });

describe('what a 500 says, by NODE_ENV', () => {
  it('"development" adds the error text, as describeError writes it, to the usual answer', () => {
    const error = internal();
    const { status, body } = answer(error, 'development');
    assert.equal(status, 500);
    assert.equal(body.error, 'Internal server error');
    assert.equal(body.requestId, 'rid-1');
    assert.equal(body.message, describeError(error));
    assert.ok(!JSON.stringify(body).includes('owner@example.test'), 'bound values never reach the response, even in development');
  });

  for (const nodeEnv of ['production', 'test', 'staging', 'preview', 'Development', 'DEVELOPMENT', ' development', '', undefined]) {
    it(`NODE_ENV=${JSON.stringify(nodeEnv)} answers with the sentence and the request id, and nothing of the error`, () => {
      const { status, body } = answer(internal(), nodeEnv);
      assert.equal(status, 500);
      assert.deepEqual(Object.keys(body).sort(), ['error', 'requestId']);
      assert.doesNotMatch(JSON.stringify(body), /Failed query|owner@example|SQLITE|users/);
    });
  }

  it('shows nothing for a thrown value that is not an Error, in any setting', () => {
    for (const nodeEnv of ['development', 'production', undefined]) {
      const { body } = answer('a plain string', nodeEnv);
      assert.deepEqual(Object.keys(body).sort(), ['error', 'requestId'], JSON.stringify(nodeEnv));
    }
  });

  it('leaves a refusal the caller earned the same in every setting', () => {
    for (const nodeEnv of ['development', 'production', 'test', undefined]) {
      const refused = answer(new ApiError(409, 'A clear, user-facing message', 'SOME_CODE'), nodeEnv);
      assert.deepEqual(refused, { status: 409, body: { error: 'A clear, user-facing message', code: 'SOME_CODE' } }, JSON.stringify(nodeEnv));
      const malformed = answer(Object.assign(new Error('Unexpected token } in JSON at position 3'), { status: 400, type: 'entity.parse.failed' }), nodeEnv);
      assert.deepEqual(malformed, { status: 400, body: { error: 'Invalid JSON', code: 'BAD_REQUEST' } }, JSON.stringify(nodeEnv));
    }
  });
});
