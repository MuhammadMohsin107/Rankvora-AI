// ─── REPRO IF-001: a malformed or oversized JSON body is answered 500, not 400 / 413 ───────────────
//
// EXPECTED TO FAIL until fixed. express.json() (app.ts) reports a bad body as an error carrying `status` 400 or 413
// (body-parser sets `statusCode`/`status` and `expose`). middleware/error.ts only honours ApiError and
// RequestValidationError, so every other error — these included — becomes a 500 "Internal server error", is logged
// as a server fault with a stack, and (outside production) echoes the parser's message. The parser runs BEFORE
// authenticate, so an anonymous caller can produce them at will.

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
let server: Server;
let base = '';
let auth = '';

before(async () => {
  const user = await insertReturning(users, { fullName: 'QA', email: `if001-${process.pid}@example.com` });
  const store = await insertReturning(stores, { ownerId: user.id, workspaceName: 'W', name: 'S', url: 'https://s.example', platform: 'Shopify', industry: 'x', country: 'PK', timezone: 'UTC', currency: 'PKR' });
  const domain = `if001-${process.pid}.myshopify.com`;
  await db.insert(shopifyConnections).values({ storeId: store.id, shopDomain: domain, accessTokenEncrypted: encryptToken('t'), scope: 'read_products' });
  const now = Math.floor(Date.now() / 1000);
  auth = `Bearer ${jwt.sign({ iss: `https://${domain}/admin`, dest: `https://${domain}`, aud: env.shopifyApiKey, sub: '1', exp: now + 600, nbf: now - 5, iat: now - 5, sid: 'qa', jti: 'if001' }, env.shopifyApiSecret!, { algorithm: 'HS256' })}`;
  const { app } = await import('../app.js');
  server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});
after(async () => { await new Promise((resolve) => server.close(resolve)); });

const post = (path: string, body: string, headers: Record<string, string> = {}) =>
  realFetch(`${base}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body });

describe('IF-001 body parser errors', () => {
  it('answers malformed JSON with 400, to a signed-in caller and to an anonymous one', async () => {
    for (const headers of [{ Authorization: auth }, {}] as Array<Record<string, string>>) {
      const response = await post('/api/content-studio/preview', '{"body": ', headers);
      assert.equal(response.status, 400, `got ${response.status} ${(await response.text()).slice(0, 120)}`);
    }
  });

  it('answers a JSON body over the 100 kb limit with 413', async () => {
    const response = await post('/api/page-settings/title-tags', JSON.stringify({ values: { big: 'x'.repeat(150_000) } }), { Authorization: auth });
    assert.equal(response.status, 413, `got ${response.status}`);
  });

  it('does not report either as an Internal server error', async () => {
    const response = await post('/api/content-studio/preview', '{oops', { Authorization: auth });
    assert.doesNotMatch(await response.text(), /Internal server error/);
  });
});
