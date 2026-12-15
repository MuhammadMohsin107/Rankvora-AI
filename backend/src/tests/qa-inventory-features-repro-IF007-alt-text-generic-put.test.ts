// ─── REPRO IF-007: the generic page-settings PUT writes the alt-text template without validating it ─────
//
// EXPECTED TO FAIL until fixed. routes/page-settings.ts says the alt-text template has its own typed routes because "the
// generic PUT accepts any JSON object, and a template that generates text for a merchant's storefront needs its shape and
// its meaning validated before it is stored". But the row it is stored in is the plain page_settings slug
// 'image-alt-text.template' (services/altText.service.ts ALT_TEXT_SETTINGS_SLUG), which the one-segment generic route
// `PUT /api/page-settings/:slug` accepts like any other name (only `sys:` is reserved). Everything the typed route enforces
// (300-character template, 40..512 character limit, known placeholders) can be skipped by writing the row that way, and
// the typed GET then serves the unvalidated values (coerceTypeConfig only checks types).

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
let headers: Record<string, string> = {};

before(async () => {
  const user = await insertReturning(users, { fullName: 'QA', email: `if007-${process.pid}@example.com` });
  const store = await insertReturning(stores, { ownerId: user.id, workspaceName: 'W', name: 'S', url: 'https://s.example', platform: 'Shopify', industry: 'x', country: 'PK', timezone: 'UTC', currency: 'PKR' });
  const domain = `if007-${process.pid}.myshopify.com`;
  await db.insert(shopifyConnections).values({ storeId: store.id, shopDomain: domain, accessTokenEncrypted: encryptToken('t'), scope: 'read_products' });
  const now = Math.floor(Date.now() / 1000);
  headers = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${jwt.sign({ iss: `https://${domain}/admin`, dest: `https://${domain}`, aud: env.shopifyApiKey, sub: '1', exp: now + 600, nbf: now - 5, iat: now - 5, sid: 'qa', jti: 'if007' }, env.shopifyApiSecret!, { algorithm: 'HS256' })}`,
  };
  const { app } = await import('../app.js');
  server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});
after(async () => { await new Promise((resolve) => server.close(resolve)); });

const typed = (template: string, characterLimit: number) => ({
  config: { products: { template, characterLimit, autoFormat: 'none', skipExisting: true, removeDuplicateWords: false, autoGenerate: false } },
});

describe('IF-007 alt-text template storage', () => {
  it('the typed route refuses an over-long template and an out-of-range limit (control)', async () => {
    const response = await fetch(`${base}/api/page-settings/image-alt-text/template`, { method: 'PUT', headers, body: JSON.stringify(typed('x'.repeat(301), 5000)) });
    assert.equal(response.status, 400);
  });

  it('the generic route does not store the same invalid document under the same row', async () => {
    const bad = typed('x'.repeat(301), 5000).config;
    const put = await fetch(`${base}/api/page-settings/image-alt-text.template`, { method: 'PUT', headers, body: JSON.stringify({ values: bad }) });
    const read = await fetch(`${base}/api/page-settings/image-alt-text/template`, { headers });
    const served = await read.json() as { data: { config: { products: { template: string; characterLimit: number } } } };
    assert.ok(put.status >= 400 || served.data.config.products.template.length <= 300, `the typed read now serves a ${served.data.config.products.template.length}-character template with limit ${served.data.config.products.characterLimit}`);
  });
});
