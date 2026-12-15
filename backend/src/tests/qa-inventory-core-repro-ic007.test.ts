// ─── REPRO IC-007: GET /api/shopify/install cannot be pointed at a store (npm test) ─
// Expected to FAIL until fixed. The handler (controllers/shopify.controller.ts:35-38) resolves the target store with
// optionalStoreId(req) and signs it into the OAuth state, but installQuerySchema (schemas/shopify.schema.ts:9) is
// .strict() with only `shop`, so every request that names a store is refused with 400 unrecognized_keys. Its siblings
// (status, sync, disconnect) all accept `storeId`. Nothing leaves the machine: the install URL is only built, never fetched.
import assert from 'node:assert/strict';
import { after, before, it } from 'node:test';
import { call, makeTenant, startApp, stopApp } from './helpers/qa-inventory-core.js';

before(startApp);
after(stopApp);

it('IC-007 /api/shopify/install accepts the caller\'s own storeId like the sibling routes do', async () => {
  const t = await makeTenant('ic007');
  const status = await call(`/api/shopify/status?storeId=${t.storeId}`, { token: t.token() });
  assert.equal(status.status, 200, 'control: a sibling route accepts storeId');
  const reply = await call(`/api/shopify/install?shop=${t.shop}&storeId=${t.storeId}`, { token: t.token() });
  assert.equal(reply.status, 200, `${reply.status} ${reply.text.slice(0, 200)}`);
  assert.match(String(reply.json?.data?.url), /^https:\/\//);
});
