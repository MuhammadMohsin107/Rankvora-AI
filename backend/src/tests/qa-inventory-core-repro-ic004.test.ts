// ─── REPRO IC-004: "Refresh from Shopify" answers 500 when Shopify cannot be reached (npm test) ─
// Expected to FAIL until fixed. POST /api/stores/current/refresh-from-shopify (services/store-profile.service.ts:225)
// lets the store-data error escape, so an unreachable or erroring Shopify is a 500 "Internal server error" and a
// 5xx log entry with a stack. The sibling route POST /api/shopify/sync maps the same condition to
// 502 SHOPIFY_SYNC_FAILED with a sentence the merchant can read (services/shopify-sync.service.ts). The harness
// refuses every outbound request, which is exactly "Shopify did not answer".
import assert from 'node:assert/strict';
import { after, before, it } from 'node:test';
import { call, makeTenant, startApp, stopApp } from './helpers/qa-inventory-core.js';

before(startApp);
after(stopApp);

it('IC-004 refresh-from-shopify with Shopify unreachable is a 502/503 with a readable message, like sync', async () => {
  const t = await makeTenant('ic004');
  const sync = await call('/api/shopify/sync', { method: 'POST', token: t.token() });
  assert.equal(sync.status, 502, 'control: sync already maps the failure');
  const reply = await call('/api/stores/current/refresh-from-shopify', { method: 'POST', token: t.token() });
  assert.ok(reply.status === 502 || reply.status === 503, `${reply.status} ${reply.text.slice(0, 160)}`);
  assert.ok(typeof reply.json?.code === 'string', 'a code the page can branch on');
});
