// ─── REPRO TI-002: an ID token proves a SHOP, but the request is served from the account's FIRST store (npm test: FAILS today) ─
// middleware/authenticate.ts resolves a Shopify ID token to the OWNER ACCOUNT of the shop's store (findInstalledOwner) and
// throws the store away; services/store.service.ts then answers "the current store" as the owner's lowest-id store unless a
// `?storeId=` is sent. For an account that holds two connected stores — the state the old "guess a store" install code left
// behind, which shopify-oauth.service.ts documents — a token for shop Y (store 2) therefore reads and writes store 1,
// i.e. SHOP X's data. The token says "a staff member of Y is here"; it never said "of X".
//
// Expected (and asserted): a request authenticated by shop Y's token is served from Y's store unless it names another store
// the account owns on purpose.

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { call, idTokenFor, insertReturning, makeTenant, schema, seedAuditWithFinding, startApp, stopApp } from './helpers/qa-tenant-isolation.js';
import { encryptToken } from '../lib/crypto.js';

const t = schema;
let shopX: Awaited<ReturnType<typeof makeTenant>>;
let storeY = 0;
let tokenY = '';

before(async () => {
  await startApp();
  shopX = await makeTenant('twostore-x');
  const second = await insertReturning(t.stores, {
    ownerId: shopX.userId, workspaceName: 'Y', name: 'Store Y', url: 'https://y.example', platform: 'Shopify',
    industry: 'Retail', country: 'US', timezone: 'UTC', currency: 'USD',
  });
  storeY = second.id;
  const shopY = `twostore-y-${process.pid}.myshopify.com`;
  await insertReturning(t.shopifyConnections, { storeId: storeY, shopDomain: shopY, accessTokenEncrypted: encryptToken('qa-not-a-real-token'), scope: 'x' });
  await seedAuditWithFinding(shopX.storeId, 'ZZ-shop-X-finding');
  await seedAuditWithFinding(storeY, 'ZZ-shop-Y-finding');
  tokenY = idTokenFor(shopY);
});
after(stopApp);

describe('TI-002: a token for shop Y on an account that also holds shop X', () => {
  it('is served from store Y', async () => {
    const reply = await call('/api/stores/current', { token: tokenY });
    assert.equal(reply.status, 200);
    assert.equal(reply.json.data.id, storeY, `got store ${reply.json.data.id} (store X is ${shopX.storeId})`);
  });
  it('lists Y\'s findings and not X\'s', async () => {
    const reply = await call('/api/findings', { token: tokenY });
    const titles = reply.json.data.items.map((item: { title: string }) => item.title);
    assert.deepEqual(titles, ['ZZ-shop-Y-finding']);
  });
});
