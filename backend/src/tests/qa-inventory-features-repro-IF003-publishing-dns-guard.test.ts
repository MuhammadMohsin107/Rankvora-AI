// ─── REPRO IF-003: publishing requests a storefront host that resolves to a private address ─────────
//
// EXPECTED TO FAIL until fixed. link-scan/network-guard.ts has two layers: checkAddress (text only) and mayRequest
// (text, then DNS: "a host name that RESOLVES only to public addresses"). The bot test and the link scanner use
// mayRequest. services/storefront-publishing.ts (resolveStorefront and fetchPublic, behind /api/publishing/* and
// /api/ai-discovery/index-coverage via readSitemap) uses checkAddress alone, so a store address whose name points at
// 127.0.0.1 or 169.254.169.254 passes (the address saved on the store is only text-checked too, schemas/store.schema.ts)
// and the server requests it. What comes back is limited (POST /publishing/schema/check reports the HTTP status, the
// top-level JSON-LD @type values and any parse or connection error text; the key-file check reports the verdict), so
// this is a status/port-probing primitive against the server's own network, not a page reader. DNS is faked here: no real lookup is made, and nothing is requested.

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
const { mayRequest } = await import('../link-scan/network-guard.js');
const { fetchPublic } = await import('../services/storefront-publishing.js');

const REBIND = 'rebind.qa-if003.example';

// A name server that says this host is 127.0.0.1.
const processWithBuiltin = process as unknown as { getBuiltinModule: (id: string) => unknown };
const realGetBuiltin = processWithBuiltin.getBuiltinModule.bind(process);
processWithBuiltin.getBuiltinModule = (id: string) => id === 'node:dns'
  ? { promises: { lookup: async (host: string) => [{ address: host === REBIND ? '127.0.0.1' : '93.184.216.34', family: 4 }] } }
  : realGetBuiltin(id);

const realFetch = globalThis.fetch;
const requested: string[] = [];
globalThis.fetch = (async (input: string | URL | Request) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
  requested.push(url);
  if (new URL(url).hostname === REBIND) {
    return new Response('<html><script type="application/ld+json">{"@type":"InternalOnlyType"}</script></html>', { status: 200, headers: { 'content-type': 'text/html' } });
  }
  return new Response('{}', { status: 400 });
}) as typeof fetch;
after(() => { globalThis.fetch = realFetch; processWithBuiltin.getBuiltinModule = realGetBuiltin; });

let server: Server;
let base = '';
let headers: Record<string, string> = {};

before(async () => {
  const user = await insertReturning(users, { fullName: 'QA', email: `if003-${process.pid}@example.com` });
  const store = await insertReturning(stores, { ownerId: user.id, workspaceName: 'W', name: 'S', url: `https://${REBIND}`, platform: 'Shopify', industry: 'x', country: 'PK', timezone: 'UTC', currency: 'PKR' });
  const domain = `if003-${process.pid}.myshopify.com`;
  await db.insert(shopifyConnections).values({ storeId: store.id, shopDomain: domain, accessTokenEncrypted: encryptToken('t'), scope: 'read_products' });
  const now = Math.floor(Date.now() / 1000);
  headers = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${jwt.sign({ iss: `https://${domain}/admin`, dest: `https://${domain}`, aud: env.shopifyApiKey, sub: '1', exp: now + 600, nbf: now - 5, iat: now - 5, sid: 'qa', jti: 'if003' }, env.shopifyApiSecret!, { algorithm: 'HS256' })}`,
  };
  const { app } = await import('../app.js');
  server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});
after(async () => { await new Promise((resolve) => server.close(resolve)); });

describe('IF-003 publishing and the DNS guard', () => {
  it('the guard itself refuses a host that resolves to loopback (control: this part works)', async () => {
    assert.equal((await mayRequest(`https://${REBIND}/`)).ok, false);
    assert.equal((await mayRequest('https://public.qa-if003.example/')).ok, true);
  });

  it('the bot test refuses the store address (control: this route is guarded)', async () => {
    requested.length = 0;
    const response = await realFetch(`${base}/api/ai-discovery/bot-test`, { method: 'POST', headers, body: JSON.stringify({ bot: 'GPTBot', path: '/' }) });
    assert.equal(response.status, 409);
    assert.ok(!requested.some((url) => new URL(url).hostname === REBIND));
  });

  it('fetchPublic does not request a host that resolves to a private address', async () => {
    requested.length = 0;
    const answer = await fetchPublic(`https://${REBIND}/anything`);
    assert.ok(!requested.some((url) => new URL(url).hostname === REBIND), `requested ${requested.join(', ')}`);
    assert.notEqual(answer.status, 200);
  });

  it('POST /api/publishing/schema/check does not fetch the page or report what it read', async () => {
    requested.length = 0;
    const response = await realFetch(`${base}/api/publishing/schema/check`, { method: 'POST', headers, body: JSON.stringify({ path: '/' }) });
    const text = await response.text();
    assert.ok(!requested.some((url) => new URL(url).hostname === REBIND), `requested ${requested.join(', ')}`);
    assert.ok(!text.includes('InternalOnlyType'), 'JSON-LD types from a private host were returned to the caller');
  });
});
