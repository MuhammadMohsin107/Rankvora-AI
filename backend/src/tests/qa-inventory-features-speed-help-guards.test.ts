// ─── IF-011 (outbound part): speed-help requests guarded and size-capped (regression test) ───────────
// services/speed-help.service.ts fetches third-party script URLs found in the merchant's theme.liquid (scriptSize) and
// the resized image from Shopify's CDN (resizedImageFile). Both now go through link-scan/network-guard.ts hop by hop and
// read the body with a byte cap instead of trusting content-length. Shopify, its CDN and DNS are all faked here:
// nothing leaves the machine.

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

await import('./helpers/database.js');
const { db } = await import('../db/client.js');
const { insertReturning } = await import('../db/returning.js');
const { shopifyConnections, stores, users } = await import('../db/schema.js');
const { encryptToken } = await import('../lib/crypto.js');
const help = await import('../services/speed-help.service.js');

const REBIND = 'rebind.qa-if011.example';

// A name server that says REBIND is 10.0.0.5.
const processWithBuiltin = process as unknown as { getBuiltinModule: (id: string) => unknown };
const realGetBuiltin = processWithBuiltin.getBuiltinModule.bind(process);
processWithBuiltin.getBuiltinModule = (id: string) => id === 'node:dns'
  ? { promises: { lookup: async (host: string) => [{ address: host === REBIND ? '10.0.0.5' : '93.184.216.34', family: 4 }] } }
  : realGetBuiltin(id);

const SCRIPTS = {
  ok: 'https://ok.qa-if011.example/a.js',
  rebind: `https://${REBIND}/b.js`,
  redirect: 'https://redirect.qa-if011.example/c.js',
  endless: 'https://endless.qa-if011.example/d.js',
};

const realFetch = globalThis.fetch;
const requested: string[] = [];
const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });

/** A body of `total` bytes that does not say how long it is. */
function unlabelled(total: number): Response {
  let sent = 0;
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (sent >= total) { controller.close(); return; }
      const size = Math.min(1024 * 1024, total - sent);
      sent += size;
      controller.enqueue(new Uint8Array(size));
    },
  });
  return new Response(stream, { status: 200 });
}

globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = String(input instanceof Request ? input.url : input);
  if (url.includes('.myshopify.com/admin/api/')) {
    const { query } = JSON.parse(String(init?.body)) as { query: string };
    const name = /query\s+(\w+)/.exec(query)?.[1];
    if (name === 'ScoreloMainTheme') return json({ data: { themes: { nodes: [{ id: 'gid://shopify/OnlineStoreTheme/555', name: 'Dawn' }] } } });
    if (name === 'ScoreloThemeFiles') return json({ data: { theme: { files: { pageInfo: { hasNextPage: false }, nodes: [] } } } });
    if (name === 'ScoreloThemeNamedFiles') {
      const tags = Object.values(SCRIPTS).map((src) => `<script src="${src}"></script>`).join('');
      return json({ data: { theme: { files: { nodes: [{ filename: 'layout/theme.liquid', body: { content: tags } }] } } } });
    }
    if (name === 'RankvoraSpeedImage') {
      return json({ data: { node: { id: 'gid://shopify/MediaImage/1', alt: '', image: { url: 'https://cdn.shopify.com/s/files/1/1/files/huge.png', width: 6000, height: 4000 } } } });
    }
    throw new Error(`Unexpected Shopify query: ${name}`);
  }
  requested.push(url);
  if (url.startsWith('https://cdn.shopify.com/s/files/')) return unlabelled(25 * 1024 * 1024);
  if (url === SCRIPTS.ok) return new Response('x'.repeat(1234));
  if (url === SCRIPTS.redirect) return new Response(null, { status: 302, headers: { location: 'https://169.254.169.254/latest/meta-data/' } });
  if (url === SCRIPTS.endless) return unlabelled(8 * 1024 * 1024);
  return new Response('nothing here', { status: 404 });
}) as typeof fetch;
after(() => { globalThis.fetch = realFetch; processWithBuiltin.getBuiltinModule = realGetBuiltin; });

let storeId = 0;
before(async () => {
  const user = await insertReturning(users, { fullName: 'QA', email: `if011-speed-${process.pid}@example.com` });
  const store = await insertReturning(stores, { ownerId: user.id, workspaceName: 'W', name: 'S', url: 'https://shop.example', platform: 'Shopify', industry: 'x', country: 'PK', timezone: 'UTC', currency: 'PKR' });
  await db.insert(shopifyConnections).values({ storeId: store.id, shopDomain: `if011-speed-${process.pid}.myshopify.com`, accessTokenEncrypted: encryptToken('t'), scope: 'read_products,read_themes' });
  storeId = store.id;
});

describe('IF-011 speed-help outbound requests', () => {
  it('measures a public script, and never requests a private target or reports a size for it', async () => {
    requested.length = 0;
    const result = await help.getThemeHelp(storeId);
    const bytes = Object.fromEntries(result.layoutScripts!.map((script) => [script.src, script.bytes]));
    assert.equal(bytes[SCRIPTS.ok], 1234, 'control: an ordinary public script is measured');
    assert.equal(bytes[SCRIPTS.rebind], null, 'a name that resolves to a private address has no size');
    assert.ok(!requested.includes(SCRIPTS.rebind), 'the private-resolving host was requested');
    assert.equal(bytes[SCRIPTS.redirect], null, 'a redirect to a private address has no size');
    assert.ok(!requested.some((url) => url.includes('169.254.')), 'the redirect target was requested');
  });

  it('gives no size for a script that is larger than the cap but does not say so', async () => {
    const result = await help.getThemeHelp(storeId);
    assert.equal(result.layoutScripts!.find((script) => script.src === SCRIPTS.endless)!.bytes, null);
  });

  it('refuses an image body over the cap even when it carries no content-length', async () => {
    await assert.rejects(
      help.resizedImageFile(storeId, '1'),
      (error: unknown) => (error as { code?: string }).code === 'IMAGE_UNAVAILABLE',
    );
  });
});
