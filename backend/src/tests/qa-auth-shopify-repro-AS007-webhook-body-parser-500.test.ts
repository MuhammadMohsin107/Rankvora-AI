// ─── REPRO AS-007: a malformed or oversized JSON body on a webhook route is answered 500 ─────────────
// express.json() (app.ts) runs BEFORE the webhook handlers, so a body it cannot parse never reaches the HMAC check.
// body-parser reports the problem as an error carrying `status` 400 / 413, but middleware/error.ts statusCodeOf()
// only honours ApiError and RequestValidationError, so it becomes a 500 "Internal server error" with an ERROR-level
// stack log. An anonymous caller (no signature at all) can produce it at will, and Shopify retries what it sees as a
// server fault. Same root cause as IF-001 (qa-inventory-features-repro-IF001-body-parser-500.test.ts); fixing
// middleware/error.ts fixes both.
//
// EXPECTED (correct) behaviour, asserted below: 400 for unparseable JSON, 413 for an oversized body, in neither case
// "Internal server error". These tests FAIL today; they are the acceptance tests for the fix.

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { sendWebhook, startApp, stopApp, webhookSignature } from './helpers/qa-auth-shopify.js';

before(startApp);
after(stopApp);

describe('AS-007: webhook body-parser errors are client errors, not server faults', () => {
  it('unsigned, unparseable JSON is answered 400', async () => {
    const reply = await sendWebhook('app-uninstalled', 'as7.myshopify.com', null, { raw: '{"a":', hmac: null });
    assert.equal(reply.status, 400, `got ${reply.status} ${reply.text.slice(0, 120)}`);
  });

  it('signed, unparseable JSON is answered 400', async () => {
    const raw = '{"a":';
    const reply = await sendWebhook('app-uninstalled', 'as7.myshopify.com', null, { raw, hmac: webhookSignature(raw) });
    assert.equal(reply.status, 400, `got ${reply.status} ${reply.text.slice(0, 120)}`);
  });

  it('a signed body over the 100 kb parser limit is answered 413', async () => {
    const raw = JSON.stringify({ pad: 'x'.repeat(200_000) });
    const reply = await sendWebhook('shop-redact', 'as7.myshopify.com', null, { raw, hmac: webhookSignature(raw) });
    assert.equal(reply.status, 413, `got ${reply.status}`);
  });

  it('is never reported as an Internal server error', async () => {
    const reply = await sendWebhook('customers-redact', 'as7.myshopify.com', null, { raw: '{oops', hmac: null });
    assert.doesNotMatch(reply.text, /Internal server error/);
  });
});
