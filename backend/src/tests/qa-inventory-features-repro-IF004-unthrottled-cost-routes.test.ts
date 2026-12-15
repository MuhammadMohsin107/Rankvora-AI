// ─── REPRO IF-004: routes that spend an AI call or a PageSpeed quota have no rate limit ──────────────
//
// EXPECTED TO FAIL until fixed. Every other AI route is limited per account (content-studio:ai 40/h, product-images:generate
// 40/h, research:keyword-ideas 30/h, ai-visibility:* ...). These are not:
//   POST /api/ai-fixes/plan       up to 25 findings per call, one model request each (services/ai-fix.service.ts planAiFixesForFindings)
//   POST /api/pagespeed/run       two Google PageSpeed calls per call (30-60 s each) on the server's shared key/quota, and two stored rows
//   POST /api/pagespeed/run-page  the same, for one page
// The threshold used here (60 calls in a burst) is far above any person clicking, and far below a loop.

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
const outbound: string[] = [];
globalThis.fetch = (async (input: string | URL | Request) => {
  outbound.push(typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url);
  return new Response('{}', { status: 400 });
}) as typeof fetch;
after(() => { globalThis.fetch = realFetch; });

let server: Server;
let base = '';
let counter = 0;

async function signedIn(): Promise<Record<string, string>> {
  counter += 1;
  const user = await insertReturning(users, { fullName: 'QA', email: `if004-${process.pid}-${counter}@example.com` });
  const store = await insertReturning(stores, { ownerId: user.id, workspaceName: 'W', name: 'S', url: 'https://s.example', platform: 'Shopify', industry: 'x', country: 'PK', timezone: 'UTC', currency: 'PKR' });
  const domain = `if004-${process.pid}-${counter}.myshopify.com`;
  await db.insert(shopifyConnections).values({ storeId: store.id, shopDomain: domain, accessTokenEncrypted: encryptToken('t'), scope: 'read_products' });
  const now = Math.floor(Date.now() / 1000);
  return {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${jwt.sign({ iss: `https://${domain}/admin`, dest: `https://${domain}`, aud: env.shopifyApiKey, sub: '1', exp: now + 600, nbf: now - 5, iat: now - 5, sid: 'qa', jti: `if004-${counter}` }, env.shopifyApiSecret!, { algorithm: 'HS256' })}`,
  };
}

before(async () => {
  const { app } = await import('../app.js');
  server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});
after(async () => { await new Promise((resolve) => server.close(resolve)); });

const ROUTES: Array<[string, unknown]> = [
  ['/api/ai-fixes/plan', { findingIds: [1] }],
  ['/api/pagespeed/run', {}],
  ['/api/pagespeed/run-page', { page: 'product', address: '/products/x' }],
];

describe('IF-004 cost routes without a limit', () => {
  for (const [path, body] of ROUTES) {
    it(`POST ${path} is limited per account (429 well before 60 calls in a burst)`, async () => {
      const headers = await signedIn();
      let limitedAt = -1;
      for (let count = 1; count <= 60; count += 1) {
        const response = await realFetch(`${base}${path}`, { method: 'POST', headers, body: JSON.stringify(body) });
        await response.text();
        if (response.status === 429) { limitedAt = count; break; }
      }
      assert.notEqual(limitedAt, -1, '60 calls in a burst were all let through');
    });
  }
});
