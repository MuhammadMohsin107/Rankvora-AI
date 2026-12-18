// ─── REPRO IF-002: two read routes turn a Shopify outage into a 500 ──────────────────────────────
//
// EXPECTED TO FAIL until fixed. Every other Shopify-backed route maps a StoreDataError to 409/403/429/502
// (lib/shopify-errors.ts, publishing.controller.ts fromShopify, content-shopify.service.ts shopifyFailure). These two do not:
//   POST /api/schema/templates/:type/:context/preview   (services/schema-template.service.ts buildPreviewContext)
//   GET  /api/ai-discovery/product-readiness            (controllers/aiDiscovery.controller.ts getProductReadiness)
// so an unreachable, throttled or revoked Shopify shows up as "Internal server error" (logged as a server fault with a
// stack), and a revoked token is not told to reconnect.

import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, it } from 'node:test';
import type { Server } from 'node:http';
import jwt from 'jsonwebtoken';

await import('./helpers/database.js');
const { db } = await import('../db/client.js');
const { insertReturning } = await import('../db/returning.js');
const { shopifyConnections, stores, users } = await import('../db/schema.js');
const { eq } = await import('drizzle-orm');
const { env } = await import('../config/env.js');
const { encryptToken } = await import('../lib/crypto.js');

const realFetch = globalThis.fetch;
let shopifyStatus = 503;
globalThis.fetch = (async () => new Response('{}', { status: shopifyStatus })) as typeof fetch;
after(() => { globalThis.fetch = realFetch; });

let server: Server;
let connectionId = 0;
let base = '';
let headers: Record<string, string> = {};

before(async () => {
  const user = await insertReturning(users, { fullName: 'QA', email: `if002-${process.pid}@example.com` });
  const store = await insertReturning(stores, { ownerId: user.id, workspaceName: 'W', name: 'S', url: 'https://s.example', platform: 'Shopify', industry: 'x', country: 'PK', timezone: 'UTC', currency: 'PKR' });
  const domain = `if002-${process.pid}.myshopify.com`;
  const [connection] = await db.insert(shopifyConnections).values({ storeId: store.id, shopDomain: domain, accessTokenEncrypted: encryptToken('t'), scope: 'read_products' }).returning({ id: shopifyConnections.id });
  connectionId = connection!.id;
  const now = Math.floor(Date.now() / 1000);
  headers = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${jwt.sign({ iss: `https://${domain}/admin`, dest: `https://${domain}`, aud: env.shopifyApiKey, sub: '1', exp: now + 600, nbf: now - 5, iat: now - 5, sid: 'qa', jti: 'if002' }, env.shopifyApiSecret!, { algorithm: 'HS256' })}`,
  };
  const { app } = await import('../app.js');
  server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});
after(async () => { await new Promise((resolve) => server.close(resolve)); });

const ROUTES: Array<[string, string]> = [
  ['POST', '/api/schema/templates/Product/product/preview'],
  ['GET', '/api/ai-discovery/product-readiness'],
];

describe('IF-002 Shopify failures on read routes', () => {
  // A refused token is now recorded on the connection (so the merchant is told). That must not carry from one case to the next.
  beforeEach(async () => {
    await db.update(shopifyConnections).set({ accessTokenEncrypted: encryptToken('t'), accessTokenExpiresAt: null, refreshTokenEncrypted: null, refreshTokenExpiresAt: null }).where(eq(shopifyConnections.id, connectionId));
  });

  for (const [method, path] of ROUTES) {
    it(`${method} ${path} answers 502 when Shopify is down, not 500`, async () => {
      shopifyStatus = 400; // not retried, so the test is quick: Shopify answered an error
      const response = await realFetch(`${base}${path}`, { method, headers, ...(method === 'POST' ? { body: '{}' } : {}) });
      const text = await response.text();
      assert.equal(response.status, 502, text.slice(0, 160));
    });

    it(`${method} ${path} tells the merchant to reconnect when Shopify has revoked the token`, async () => {
      shopifyStatus = 401;
      const response = await realFetch(`${base}${path}`, { method, headers, ...(method === 'POST' ? { body: '{}' } : {}) });
      const body = await response.json() as { code?: string };
      assert.equal(response.status, 409);
      assert.equal(body.code, 'SHOPIFY_RECONNECT_REQUIRED');
    });
  }
});
