// ─── REPRO IF-005: a deeply nested schema template is answered 500 (stack overflow) ─────────────────
//
// Regression test (fixed: schemas/schemaTemplate.schema.ts caps nesting at the resolver's depth). schemaTemplate.schema.ts bounds an `array` source at 50 items and the whole body at
// express.json's 100 kb, but not the DEPTH of `object` sources, which nest through z.lazy. About 1,000 levels fit in
// 100 kb and exceed the call stack inside zod's parse, which is not a validation error, so the caller gets
// "Internal server error" with a RangeError logged as a server fault. A nesting depth of 500 is accepted (control).
// A template this deep is also what publishing's resolver would have to walk on every page render.

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import type { Server } from 'node:http';
import jwt from 'jsonwebtoken';

await import('./helpers/database.js');
const { db } = await import('../db/client.js');
const { insertReturning } = await import('../db/returning.js');
const { shopifyConnections, stores, users } = await import('../db/schema.js');
const { env } = await import('../config/env.js');
const { encryptToken } = await import('../lib/crypto.js');

const realFetch = globalThis.fetch;
globalThis.fetch = (async () => new Response('{}', { status: 400 })) as typeof fetch;
after(() => { globalThis.fetch = realFetch; });

let server: Server;
let base = '';
let headers: Record<string, string> = {};

before(async () => {
  const user = await insertReturning(users, { fullName: 'QA', email: `if005-${process.pid}@example.com` });
  const store = await insertReturning(stores, { ownerId: user.id, workspaceName: 'W', name: 'S', url: 'https://s.example', platform: 'Shopify', industry: 'x', country: 'PK', timezone: 'UTC', currency: 'PKR' });
  const domain = `if005-${process.pid}.myshopify.com`;
  await db.insert(shopifyConnections).values({ storeId: store.id, shopDomain: domain, accessTokenEncrypted: encryptToken('t'), scope: 'read_products' });
  const now = Math.floor(Date.now() / 1000);
  headers = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${jwt.sign({ iss: `https://${domain}/admin`, dest: `https://${domain}`, aud: env.shopifyApiKey, sub: '1', exp: now + 600, nbf: now - 5, iat: now - 5, sid: 'qa', jti: 'if005' }, env.shopifyApiSecret!, { algorithm: 'HS256' })}`,
  };
  const { app } = await import('../app.js');
  server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});
after(async () => { await new Promise((resolve) => server.close(resolve)); });

/** The body as text, built without recursion so the test itself cannot overflow. */
function nested(depth: number): string {
  return `{"enabled":true,"properties":{"name":${'{"kind":"object","type":"Thing","properties":{"a":'.repeat(depth)}{"kind":"static","value":"x"}${'}}'.repeat(depth)}}}`;
}

describe('IF-005 template nesting', () => {
  it('accepts a template nested 10 deep (control; the limit is the resolver\'s 12)', async () => {
    const response = await realFetch(`${base}/api/schema/templates/Product/product`, { method: 'PUT', headers, body: nested(10) });
    assert.equal(response.status, 200);
  });

  it('refuses a template nested past the resolver\'s limit with 400', async () => {
    const response = await realFetch(`${base}/api/schema/templates/Product/product`, { method: 'PUT', headers, body: nested(40) });
    assert.equal(response.status, 400);
  });

  it('refuses the same on the preview route', async () => {
    const response = await realFetch(`${base}/api/schema/templates/Product/product/preview`, { method: 'POST', headers, body: nested(1200) });
    assert.equal(response.status, 400);
  });

  it('refuses a template nested 1,200 deep with 400, not 500', async () => {
    const response = await realFetch(`${base}/api/schema/templates/Product/product`, { method: 'PUT', headers, body: nested(1200) });
    const text = await response.text();
    assert.equal(response.status, 400, text.slice(0, 120));
  });
});
