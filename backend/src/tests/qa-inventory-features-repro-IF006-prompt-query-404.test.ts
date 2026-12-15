// ─── REPRO IF-006: changing or deleting a prompt question that is not this store's answers 200 ───────
//
// EXPECTED TO FAIL until fixed. services/ai-discovery.service.ts setPromptQueryActive() tests `if (!result)` on the
// object a Drizzle UPDATE returns, which is always truthy, so its 404 PROMPT_QUERY_NOT_FOUND can never be thrown; and
// deletePromptQuery() has no check at all. A question id that does not exist, or belongs to another store, is answered
// 200 with this store's list. (No data is changed: the WHERE clause includes the store. This is the wrong status only.)

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import type { Server } from 'node:http';
import jwt from 'jsonwebtoken';

await import('./helpers/database.js');
const { db } = await import('../db/client.js');
const { insertReturning } = await import('../db/returning.js');
const { promptQueries, shopifyConnections, stores, users } = await import('../db/schema.js');
const { env } = await import('../config/env.js');
const { encryptToken } = await import('../lib/crypto.js');

let server: Server;
let base = '';
let headers: Record<string, string> = {};
let foreignId = 0;

async function merchant(tag: string) {
  const user = await insertReturning(users, { fullName: 'QA', email: `if006-${tag}-${process.pid}@example.com` });
  const store = await insertReturning(stores, { ownerId: user.id, workspaceName: 'W', name: tag, url: 'https://s.example', platform: 'Shopify', industry: 'x', country: 'PK', timezone: 'UTC', currency: 'PKR' });
  const domain = `if006-${tag}-${process.pid}.myshopify.com`;
  await db.insert(shopifyConnections).values({ storeId: store.id, shopDomain: domain, accessTokenEncrypted: encryptToken('t'), scope: 'read_products' });
  const now = Math.floor(Date.now() / 1000);
  return {
    store,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${jwt.sign({ iss: `https://${domain}/admin`, dest: `https://${domain}`, aud: env.shopifyApiKey, sub: '1', exp: now + 600, nbf: now - 5, iat: now - 5, sid: 'qa', jti: `if006-${tag}` }, env.shopifyApiSecret!, { algorithm: 'HS256' })}`,
    },
  };
}

before(async () => {
  const mine = await merchant('mine');
  const theirs = await merchant('theirs');
  headers = mine.headers;
  const [row] = await db.insert(promptQueries).values({ storeId: theirs.store.id, query: 'a question that is not mine', brandTerm: 'T', active: true }).returning();
  foreignId = row!.id;
  const { app } = await import('../app.js');
  server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});
after(async () => { await new Promise((resolve) => server.close(resolve)); });

describe('IF-006 prompt question ids', () => {
  for (const [label, id] of [['one that does not exist', () => 987654], ['one that belongs to another store', () => foreignId]] as const) {
    it(`PATCH answers 404 for ${label}`, async () => {
      const response = await fetch(`${base}/api/ai-discovery/prompt-queries/${id()}`, { method: 'PATCH', headers, body: JSON.stringify({ active: false }) });
      assert.equal(response.status, 404);
    });
    it(`DELETE answers 404 for ${label}`, async () => {
      const response = await fetch(`${base}/api/ai-discovery/prompt-queries/${id()}`, { method: 'DELETE', headers });
      assert.equal(response.status, 404);
    });
  }
});
