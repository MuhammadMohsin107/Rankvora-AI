// ─── REPRO IF-011 (limiter part): the ai-fixes apply/revert limiters count per client IP, not per account (EXPECTED TO FAIL until fixed) ───
// routes/ai-fixes.ts rateLimit({ name: 'ai-fixes:apply', max: 20 ... }) has no keyFor, so it defaults to the client IP. Two different merchants
// behind one address (an agency, an office NAT) share one 20-per-15-minutes allowance. Rate limiting runs before validation, so an invalid body
// still counts and nothing is applied to any store. No outbound calls are made.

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

let server: Server;
let base = '';
let a: Record<string, string> = {};
let b: Record<string, string> = {};

async function merchant(tag: string) {
  const user = await insertReturning(users, { fullName: 'QA', email: `if011-${tag}-${process.pid}@example.com` });
  const store = await insertReturning(stores, { ownerId: user.id, workspaceName: 'W', name: tag, url: 'https://s.example', platform: 'Shopify', industry: 'x', country: 'PK', timezone: 'UTC', currency: 'PKR' });
  const domain = `if011-${tag}-${process.pid}.myshopify.com`;
  await db.insert(shopifyConnections).values({ storeId: store.id, shopDomain: domain, accessTokenEncrypted: encryptToken('t'), scope: 'read_products' });
  const now = Math.floor(Date.now() / 1000);
  return {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${jwt.sign({ iss: `https://${domain}/admin`, dest: `https://${domain}`, aud: env.shopifyApiKey, sub: '1', exp: now + 600, nbf: now - 5, iat: now - 5, sid: 'qa', jti: `if011-${tag}` }, env.shopifyApiSecret!, { algorithm: 'HS256' })}`,
  };
}

before(async () => {
  a = await merchant('a');
  b = await merchant('b');
  const { app } = await import('../app.js');
  server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});
after(async () => { await new Promise((resolve) => server.close(resolve)); });

describe('IF-011 apply limiter keying', () => {
  it('one merchant using up their 20 applies does not block a different merchant on the same address', async () => {
    let last = 0;
    for (let i = 0; i < 21; i += 1) {
      last = (await fetch(`${base}/api/ai-fixes/apply`, { method: 'POST', headers: a, body: JSON.stringify({}) })).status;
    }
    assert.equal(last, 429, 'control: merchant A is limited after 20');
    const other = await fetch(`${base}/api/ai-fixes/apply`, { method: 'POST', headers: b, body: JSON.stringify({}) });
    assert.notEqual(other.status, 429, 'merchant B was refused with 429 because merchant A used the shared IP allowance');
  });
});
