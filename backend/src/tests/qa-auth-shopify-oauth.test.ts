// ─── QA auth/shopify: the OAuth connect flow, end to end (npm test) ──
// GET /api/shopify/install → Shopify → GET /api/shopify/callback, through the real app and the real database,
// with Shopify replaced by a local stand-in (the token endpoint and the Admin API; every call it sees is recorded).
//
//   install   authenticated; the shop must be a *.myshopify.com address; the URL carries the app's own client id,
//             the one registered redirect URI and a signed, 10-minute, HS256 state — and no secret.
//   callback  Shopify's HMAC over EVERY query parameter, the state's signature / type / expiry / shop, the store
//             the state names must belong to the user it names, a shop another account holds is refused, a lapsed
//             (uninstalled) claim is released, a reinstall by the same owner reuses its row.
//   storage   tokens are AES-256-GCM at rest, never in a redirect, an API response or a log line.
// Nothing leaves the machine.

import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { after, before, beforeEach, describe, it } from 'node:test';
import { eq } from 'drizzle-orm';
import jwt from 'jsonwebtoken';
import {
  b64url, call, env, FULL_SCOPE, idTokenFor, insertReturning, makeTenant, outbound, shopifyApproves, signedCallbackQuery,
  startApp, stopApp, useShopifyStandIn,
} from './helpers/qa-auth-shopify.js';

const { db } = await import('../db/client.js');
const { integrations, shopifyConnections, stores, users } = await import('../db/schema.js');
const { decryptToken, encryptToken } = await import('../lib/crypto.js');
const { signShopifyState, signGoogleState } = await import('../lib/jwt.js');

// Everything written to the console while these tests run is collected, so a secret in a log line fails a test.
const logged: string[] = [];
for (const method of ['log', 'warn', 'error', 'info'] as const) {
  const original = console[method].bind(console);
  console[method] = (...args: unknown[]) => { logged.push(args.map(String).join(' ')); original(...args); };
}

before(startApp);
after(stopApp);
beforeEach(() => { outbound.length = 0; useShopifyStandIn(null); });

/** An account with a store and NO Shopify connection: someone about to press Connect. */
async function bareAccount(label: string) {
  const owner = await insertReturning(users, { fullName: label, email: `${label}-${process.pid}-${Math.random().toString(16).slice(2)}@oauth.example`, jobTitle: 'QA' });
  const store = await insertReturning(stores, { ownerId: owner.id, workspaceName: label, name: label, url: '', platform: 'Shopify', industry: 'Retail', country: 'US', timezone: 'UTC', currency: 'USD' });
  return { userId: owner.id, storeId: store.id };
}

const connectionFor = async (shop: string) => (await db.select().from(shopifyConnections).where(eq(shopifyConnections.shopDomain, shop)))[0];
let shopCounter = 0;
const freshShop = () => `oauth-${process.pid}-${++shopCounter}.myshopify.com`;

async function callback(fields: Record<string, string>, secret?: string) {
  const query = signedCallbackQuery({ code: 'code-1', timestamp: String(Math.floor(Date.now() / 1000)), ...fields }, secret);
  const reply = await call(`/api/shopify/callback?${query}`);
  assert.equal(reply.status, 302, `the callback always answers a browser with a redirect, got ${reply.status}: ${reply.text}`);
  return new URL(reply.headers.get('location')!);
}

describe('install: GET /api/shopify/install', () => {
  it('requires a Shopify ID token', async () => {
    assert.equal((await call('/api/shopify/install?shop=x.myshopify.com')).status, 401);
  });

  it('builds Shopify’s authorize URL with this app’s client id, the registered redirect URI, the scopes and a signed state', async () => {
    const tenant = await makeTenant('inst');
    // AS-001: an install can only be started for the shop the caller is signed in as.
    const reply = await call(`/api/shopify/install?shop=${tenant.shop}`, { token: tenant.token() });
    assert.equal(reply.status, 200, reply.text);
    assert.deepEqual(Object.keys(reply.json), ['data']);
    assert.deepEqual(Object.keys(reply.json.data), ['url']);

    const url = new URL(reply.json.data.url);
    assert.equal(url.protocol, 'https:');
    assert.match(url.hostname, /^[a-z0-9-]+\.myshopify\.com$/);
    assert.equal(url.pathname, '/admin/oauth/authorize');
    assert.equal(url.searchParams.get('client_id'), env.shopifyApiKey);
    assert.equal(url.searchParams.get('redirect_uri'), new URL('/api/shopify/callback', env.backendUrl).toString());
    assert.equal(url.searchParams.get('scope'), FULL_SCOPE);

    const state = url.searchParams.get('state')!;
    const payload = jwt.verify(state, env.jwtAccessSecret, { algorithms: ['HS256'] }) as jwt.JwtPayload;
    assert.equal(payload.type, 'shopify_state');
    assert.equal(payload.sub, tenant.userId);
    assert.equal(payload.storeId, tenant.storeId);
    assert.equal(payload.shop, url.hostname);
    assert.equal((payload.exp as number) - (payload.iat as number), 600, 'state lives ten minutes');

    assert.ok(!reply.text.includes(env.shopifyApiSecret!), 'the client secret is not in the URL');
    assert.ok(!reply.text.includes(env.jwtAccessSecret), 'the state-signing secret is not in the URL');
  });

  it('refuses every shop value that is not a plain *.myshopify.com address (400, nothing signed)', async () => {
    const tenant = await makeTenant('inst');
    const bad = [
      'evil.example', 'x.myshopify.com.evil.example', 'evil.example/x.myshopify.com', 'x.myshopify.com@evil.example', 'x.myshopify.com:8443',
      'https://x.myshopify.com', 'x.myshopify.com/', 'x.myshopify.com%0d%0aHost:evil', 'x.myshopify.com%00', '.myshopify.com', '-x.myshopify.com',
      'x y.myshopify.com', 'myshopify.com', 'x.myshopify.com.', '..%2f.myshopify.com',
    ];
    for (const shop of bad) {
      const reply = await call(`/api/shopify/install?shop=${shop}`, { token: tenant.token() });
      assert.equal(reply.status, 400, `${shop}: ${reply.text}`);
      assert.equal(reply.json.url ?? reply.json.data?.url, undefined, shop);
    }
    assert.equal((await call('/api/shopify/install', { token: tenant.token() })).status, 400, 'no shop at all');
    assert.equal((await call(`/api/shopify/install?shop=a.myshopify.com&shop=b.myshopify.com`, { token: tenant.token() })).status, 400, 'two shops');
    assert.equal((await call(`/api/shopify/install?shop=a.myshopify.com&extra=1`, { token: tenant.token() })).status, 400, 'unknown parameters are refused');
  });

  it('trims surrounding whitespace (a pasted trailing newline) so the URL and the signed state carry the clean shop', async () => {
    const tenant = await makeTenant('inst');
    const reply = await call(`/api/shopify/install?shop=${tenant.shop}%0a`, { token: tenant.token() });
    assert.equal(reply.status, 200);
    const url = new URL(reply.json.data.url);
    assert.equal(url.hostname, tenant.shop);
    assert.equal((jwt.decode(url.searchParams.get('state')!) as jwt.JwtPayload).shop, tenant.shop);
  });

  it('AS-001: refuses (403 SHOPIFY_SHOP_MISMATCH, nothing signed) a shop other than the one the caller is signed in as', async () => {
    const tenant = await makeTenant('inst');
    const reply = await call(`/api/shopify/install?shop=${freshShop()}`, { token: tenant.token() });
    assert.equal(reply.status, 403);
    assert.equal(reply.json.code, 'SHOPIFY_SHOP_MISMATCH');
    assert.equal(reply.json.data, undefined);
  });

  it('is not reachable with a token for a shop that has not opened the app', async () => {
    const reply = await call(`/api/shopify/install?shop=a.myshopify.com`, { token: idTokenFor('not-opened.myshopify.com') });
    assert.equal(reply.status, 401);
  });
});

describe('callback: Shopify’s signature over the query', () => {
  it('refuses a callback with no signature, a wrong one, one signed by another secret, and one for different parameters — and never calls Shopify', async () => {
    const shop = freshShop();
    const account = await bareAccount('hmac');
    const state = signShopifyState(account.userId, account.storeId, shop);
    const fields = { shop, state };

    const noHmac = await call(`/api/shopify/callback?${new URLSearchParams({ ...fields, code: 'c', timestamp: '1' })}`);
    assert.equal(new URL(noHmac.headers.get('location')!).searchParams.get('reason'), 'invalid_callback');

    const wrongValue = new URLSearchParams({ ...fields, code: 'c', timestamp: '1', hmac: 'f'.repeat(64) });
    assert.equal(new URL((await call(`/api/shopify/callback?${wrongValue}`)).headers.get('location')!).searchParams.get('reason'), 'SHOPIFY_HMAC_INVALID');

    assert.equal((await callback(fields, 'another-secret')).searchParams.get('reason'), 'SHOPIFY_HMAC_INVALID');

    // Signed by Shopify for (code=c1), then the attacker swaps in their own code.
    const signed = signedCallbackQuery({ ...fields, code: 'c1', timestamp: '1' });
    signed.set('code', 'attacker-code');
    const swapped = await call(`/api/shopify/callback?${signed}`);
    assert.equal(new URL(swapped.headers.get('location')!).searchParams.get('reason'), 'SHOPIFY_HMAC_INVALID');

    // An EXTRA parameter added after signing is covered too (Shopify signs every parameter except hmac).
    const extra = signedCallbackQuery({ ...fields, code: 'c1', timestamp: '1' });
    extra.set('host', 'attacker');
    assert.equal(new URL((await call(`/api/shopify/callback?${extra}`)).headers.get('location')!).searchParams.get('reason'), 'SHOPIFY_HMAC_INVALID');

    // A signature with the wrong length, or uppercase hex, is refused rather than throwing.
    const short = new URLSearchParams({ ...fields, code: 'c', timestamp: '1', hmac: 'abc' });
    assert.equal(new URL((await call(`/api/shopify/callback?${short}`)).headers.get('location')!).searchParams.get('reason'), 'SHOPIFY_HMAC_INVALID');
    const upper = signedCallbackQuery({ ...fields, code: 'c1', timestamp: '1' });
    upper.set('hmac', upper.get('hmac')!.toUpperCase());
    assert.equal(new URL((await call(`/api/shopify/callback?${upper}`)).headers.get('location')!).searchParams.get('reason'), 'SHOPIFY_HMAC_INVALID');

    assert.equal(outbound.length, 0, 'no token exchange was attempted for any of them');
    assert.equal(await connectionFor(shop), undefined);
  });

  it('refuses an array-valued or repeated parameter (HTTP parameter pollution) as an incomplete callback', async () => {
    const shop = freshShop();
    const account = await bareAccount('hpp');
    const signed = signedCallbackQuery({ shop, state: signShopifyState(account.userId, account.storeId, shop), code: 'c', timestamp: '1' });
    for (const polluted of [`shop=${freshShop()}`, `code=other`, `hmac=${'0'.repeat(64)}`, `state=x`]) {
      const reply = await call(`/api/shopify/callback?${signed}&${polluted}`);
      assert.equal(reply.status, 302);
      assert.equal(new URL(reply.headers.get('location')!).searchParams.get('shopify'), 'failed', polluted);
    }
    assert.equal(outbound.length, 0);
  });

  it('refuses a shop that is not a myshopify address before any HMAC or network work (no SSRF through `shop`)', async () => {
    const account = await bareAccount('ssrf');
    for (const shop of ['evil.example', '127.0.0.1', 'x.myshopify.com.evil.example', 'x.myshopify.com@evil.example', 'localhost:5000']) {
      const query = signedCallbackQuery({ shop, state: signShopifyState(account.userId, account.storeId, shop), code: 'c', timestamp: '1' });
      const reply = await call(`/api/shopify/callback?${query}`);
      assert.equal(new URL(reply.headers.get('location')!).searchParams.get('reason'), 'invalid_callback', shop);
    }
    assert.equal(outbound.length, 0, 'nothing was fetched on the strength of an attacker-supplied host');
  });

  it('only ever redirects to the frontend or to an https://<shop>.myshopify.com admin address', async () => {
    const shop = freshShop();
    const account = await bareAccount('redir');
    for (const query of [
      new URLSearchParams({ error: 'access_denied', shop }),
      new URLSearchParams({ error: 'x'.repeat(200), shop: 'evil.example' }),
      new URLSearchParams({ shop: 'https://evil.example', code: 'c', hmac: 'x', state: 'x', timestamp: '1' }),
      new URLSearchParams({ error: 'a b<script>', shop }),
    ]) {
      const location = new URL((await call(`/api/shopify/callback?${query}`)).headers.get('location')!);
      assert.ok(location.hostname === shop || location.origin === new URL(env.frontendUrl).origin, `redirected to ${location.origin}`);
      assert.ok(!/[<>\s]/.test(location.search), 'the reason is a plain token');
    }
    void account;
  });
});

describe('callback: the signed state', () => {
  const sign = (payload: Record<string, unknown>, secret = env.jwtAccessSecret, options: jwt.SignOptions = { algorithm: 'HS256' }) => jwt.sign(payload, secret, options);

  it('refuses every state this app did not mint for this shop, with a stable reason and no call to Shopify', async () => {
    const shop = freshShop();
    const account = await bareAccount('state');
    const base = { sub: account.userId, storeId: account.storeId, shop, type: 'shopify_state' };
    const states: Record<string, [string, string]> = {
      expired: [sign({ ...base, exp: Math.floor(Date.now() / 1000) - 60 }), 'SHOPIFY_STATE_INVALID'],
      'alg none': [`${b64url({ alg: 'none', typ: 'JWT' })}.${b64url({ ...base, exp: Math.floor(Date.now() / 1000) + 600 })}.`, 'SHOPIFY_STATE_INVALID'],
      'signed with the Shopify secret': [sign({ ...base }, env.shopifyApiSecret!, { algorithm: 'HS256', expiresIn: '10m' }), 'SHOPIFY_STATE_INVALID'],
      HS512: [sign({ ...base }, env.jwtAccessSecret, { algorithm: 'HS512', expiresIn: '10m' }), 'SHOPIFY_STATE_INVALID'],
      'a Google state': [signGoogleState(account.userId, account.storeId), 'SHOPIFY_STATE_INVALID'],
      'an App Bridge ID token': [idTokenFor(shop), 'SHOPIFY_STATE_INVALID'],
      'another type': [sign({ ...base, type: 'access' }, env.jwtAccessSecret, { expiresIn: '10m' } as jwt.SignOptions), 'SHOPIFY_STATE_INVALID'],
      'string subject': [sign({ ...base, sub: String(account.userId) }, env.jwtAccessSecret, { expiresIn: '10m' } as jwt.SignOptions), 'SHOPIFY_STATE_INVALID'],
      'string storeId': [sign({ ...base, storeId: '1' }, env.jwtAccessSecret, { expiresIn: '10m' } as jwt.SignOptions), 'SHOPIFY_STATE_INVALID'],
      'state minted for another shop': [signShopifyState(account.userId, account.storeId, freshShop()), 'SHOPIFY_STATE_MISMATCH'],
      garbage: ['not.a.jwt', 'SHOPIFY_STATE_INVALID'],
    };
    for (const [name, [state, reason]] of Object.entries(states)) {
      const location = await callback({ shop, state });
      assert.equal(location.searchParams.get('shopify'), 'failed', name);
      assert.equal(location.searchParams.get('reason'), reason, name);
    }
    assert.equal(outbound.length, 0, 'Shopify was never asked for a token');
    assert.equal(await connectionFor(shop), undefined, 'nothing was connected');
  });

  it('a state that names a store the user does not own is refused (cannot attach a connection to someone else’s store)', async () => {
    const shop = freshShop();
    const attacker = await bareAccount('atk');
    const victim = await bareAccount('vic');
    useShopifyStandIn(shopifyApproves(shop, { access: 'shpat_x', refresh: 'shprt_x' }));
    const location = await callback({ shop, state: signShopifyState(attacker.userId, victim.storeId, shop) });
    assert.equal(location.searchParams.get('shopify'), 'failed');
    assert.equal(location.searchParams.get('reason'), 'STORE_NOT_FOUND');
    assert.equal(await connectionFor(shop), undefined);
    assert.equal(outbound.length, 0, 'refused before asking Shopify for anything');
  });
});

describe('callback: a successful connect', () => {
  it('exchanges the code with the shop that signed the callback, stores the tokens encrypted, and lands in that shop’s admin', async () => {
    const shop = freshShop();
    const account = await bareAccount('ok');
    useShopifyStandIn(shopifyApproves(shop, { access: 'shpat_live_secret_value', refresh: 'shprt_live_secret_value' }, `gid://shopify/Shop/${9000 + shopCounter}`));
    const state = signShopifyState(account.userId, account.storeId, shop);

    const location = await callback({ shop, state, code: 'the-code' });
    assert.equal(location.origin, `https://${shop}`);
    assert.equal(location.pathname, `/admin/apps/${env.shopifyApiKey}/integrations`);
    assert.equal(location.searchParams.get('shopify'), 'connected');
    const target = location.toString();
    for (const secret of ['shpat_live_secret_value', 'shprt_live_secret_value', 'the-code', state, env.shopifyApiSecret!]) {
      assert.ok(!target.includes(secret), 'nothing sensitive in the redirect');
    }

    assert.ok(outbound.length >= 2);
    assert.ok(outbound.every((entry) => entry.url.hostname === shop && entry.url.protocol === 'https:'), 'only the connecting shop was contacted, over https');
    const exchange = outbound.find((entry) => entry.url.pathname === '/admin/oauth/access_token')!;
    assert.equal(exchange.form!.get('code'), 'the-code');
    assert.equal(exchange.form!.get('client_id'), env.shopifyApiKey);
    assert.equal(exchange.form!.get('client_secret'), env.shopifyApiSecret, 'the secret goes to Shopify only, in the body');
    assert.equal(exchange.url.search, '', 'and never in the URL');

    const row = (await connectionFor(shop))!;
    assert.equal(row.storeId, account.storeId);
    assert.equal(row.uninstalledAt, null);
    assert.match(row.accessTokenEncrypted, /^[0-9a-f]{24}:[0-9a-f]{32}:[0-9a-f]+$/, 'iv:authTag:ciphertext');
    assert.ok(!row.accessTokenEncrypted.includes('shpat_live_secret_value'));
    assert.ok(!Buffer.from(row.accessTokenEncrypted.split(':')[2]!, 'hex').toString('utf8').includes('shpat'), 'ciphertext does not contain the plaintext');
    assert.equal(decryptToken(row.accessTokenEncrypted), 'shpat_live_secret_value');
    assert.equal(decryptToken(row.refreshTokenEncrypted!), 'shprt_live_secret_value');
    assert.equal(row.scope, FULL_SCOPE);

    // The connection is now the identity of that shop: its ID tokens are this account.
    const status = await call('/api/shopify/status', { token: idTokenFor(shop) });
    assert.equal(status.status, 200, status.text);
    assert.equal(status.json.data.status, 'connected');
    assert.ok(!status.text.includes('shpat') && !status.text.includes('shprt') && !status.text.includes(row.accessTokenEncrypted));
    assert.ok(!/token/i.test(Object.keys(status.json.data).join(',')), 'no token field in the status shape');
    const [integration] = await db.select().from(integrations).where(eq(integrations.storeId, account.storeId));
    assert.equal(integration!.status, 'connected');
  });

  it('a failed token exchange connects nothing and says so in the redirect', async () => {
    const shop = freshShop();
    const account = await bareAccount('fail');
    useShopifyStandIn((entry) => new Response('{"error":"invalid_request"}', { status: 400, headers: { 'Content-Type': 'application/json' }, ...(entry ? {} : {}) }));
    const location = await callback({ shop, state: signShopifyState(account.userId, account.storeId, shop) });
    assert.equal(location.searchParams.get('shopify'), 'failed');
    assert.equal(location.searchParams.get('reason'), 'SHOPIFY_TOKEN_EXCHANGE_FAILED');
    assert.equal(await connectionFor(shop), undefined);
  });

  it('a replayed callback (the one-time code is spent) cannot disturb the connection it created', async () => {
    const shop = freshShop();
    const account = await bareAccount('replay');
    useShopifyStandIn(shopifyApproves(shop, { access: 'shpat_first', refresh: 'shprt_first' }));
    const query = { shop, state: signShopifyState(account.userId, account.storeId, shop), code: 'once' };
    assert.equal((await callback(query)).searchParams.get('shopify'), 'connected');
    const stored = (await connectionFor(shop))!.accessTokenEncrypted;

    // Shopify refuses a used code.
    useShopifyStandIn(() => new Response('{"error":"invalid_grant"}', { status: 400 }));
    const replay = await callback(query);
    assert.equal(replay.searchParams.get('shopify'), 'failed');
    assert.equal((await connectionFor(shop))!.accessTokenEncrypted, stored, 'the stored credential is untouched');
  });

  it('a shop another account holds live is refused, and the holder keeps their connection and token', async () => {
    const holder = await makeTenant('held');
    const intruder = await bareAccount('intr');
    const before = (await connectionFor(holder.shop))!;
    useShopifyStandIn(shopifyApproves(holder.shop, { access: 'shpat_intruder', refresh: 'shprt_intruder' }));
    const location = await callback({ shop: holder.shop, state: signShopifyState(intruder.userId, intruder.storeId, holder.shop) });
    assert.equal(location.searchParams.get('reason'), 'SHOPIFY_SHOP_ALREADY_CLAIMED');
    const after = (await connectionFor(holder.shop))!;
    assert.equal(after.storeId, holder.storeId);
    assert.equal(after.accessTokenEncrypted, before.accessTokenEncrypted);
    assert.equal(decryptToken(after.accessTokenEncrypted).startsWith('shpat_plain_'), true);
    assert.equal((await call('/api/shopify/status', { token: holder.token() })).status, 200, 'the holder’s ID tokens still resolve to the holder');
  });

  it('a workspace that already has a different live shop refuses a second one (no silent swap)', async () => {
    const tenant = await makeTenant('two');
    const other = freshShop();
    useShopifyStandIn(shopifyApproves(other, { access: 'shpat_2', refresh: 'shprt_2' }));
    const location = await callback({ shop: other, state: signShopifyState(tenant.userId, tenant.storeId, other) });
    assert.equal(location.searchParams.get('reason'), 'SHOPIFY_STORE_ALREADY_CONNECTED');
    assert.equal(await connectionFor(other), undefined);
  });

  it('reinstall by the same owner reuses its row, clears the uninstall stamp and replaces the tokens', async () => {
    const tenant = await makeTenant('re');
    await db.update(shopifyConnections).set({ uninstalledAt: new Date() }).where(eq(shopifyConnections.id, tenant.connectionId));
    assert.equal((await call('/api/shopify/status', { token: tenant.token() })).status, 401, 'uninstalled: locked out');

    useShopifyStandIn(shopifyApproves(tenant.shop, { access: 'shpat_reinstalled', refresh: 'shprt_reinstalled' }, 'gid://shopify/Shop/55555'));
    const location = await callback({ shop: tenant.shop, state: signShopifyState(tenant.userId, tenant.storeId, tenant.shop) });
    assert.equal(location.searchParams.get('shopify'), 'connected');
    const row = (await connectionFor(tenant.shop))!;
    assert.equal(row.id, tenant.connectionId, 'same row');
    assert.equal(row.uninstalledAt, null);
    assert.equal(decryptToken(row.accessTokenEncrypted), 'shpat_reinstalled');
    assert.equal((await call('/api/shopify/status', { token: tenant.token() })).status, 200, 'and the shop opens again');
  });

  it('a LAPSED (uninstalled) claim is released to the new account, while the previous owner’s store and account stay', async () => {
    const previous = await makeTenant('lapsed');
    await db.update(shopifyConnections).set({ uninstalledAt: new Date() }).where(eq(shopifyConnections.id, previous.connectionId));
    const next = await bareAccount('next');
    useShopifyStandIn(shopifyApproves(previous.shop, { access: 'shpat_new_owner', refresh: 'shprt_new_owner' }));
    const location = await callback({ shop: previous.shop, state: signShopifyState(next.userId, next.storeId, previous.shop) });
    assert.equal(location.searchParams.get('shopify'), 'connected');
    assert.equal((await connectionFor(previous.shop))!.storeId, next.storeId);
    assert.equal((await db.select().from(stores).where(eq(stores.id, previous.storeId))).length, 1, 'previous owner’s store is untouched');
    assert.equal((await db.select().from(users).where(eq(users.id, previous.userId))).length, 1);
    const [integration] = await db.select().from(integrations).where(eq(integrations.storeId, previous.storeId));
    assert.equal(integration!.status, 'not_connected');
  });
});

describe('tokens at rest and in transit', () => {
  it('encrypt/decrypt round-trips, uses a fresh IV every time, and refuses any tampering (GCM auth tag)', () => {
    const a = encryptToken('shpat_abc');
    const b = encryptToken('shpat_abc');
    assert.notEqual(a, b, 'a fresh IV per encryption');
    assert.equal(decryptToken(a), 'shpat_abc');
    const [iv, tag, ciphertext] = a.split(':') as [string, string, string];
    const flip = (hex: string) => (hex.startsWith('0') ? '1' : '0') + hex.slice(1);
    assert.throws(() => decryptToken(`${iv}:${tag}:${flip(ciphertext)}`));
    assert.throws(() => decryptToken(`${iv}:${flip(tag)}:${ciphertext}`));
    assert.throws(() => decryptToken(`${flip(iv)}:${tag}:${ciphertext}`));
    assert.throws(() => decryptToken('only-one-part'));
    assert.throws(() => decryptToken(''));
  });

  it('no ordinary API response carries a stored token, in any form', async () => {
    const tenant = await makeTenant('leak');
    const row = (await connectionFor(tenant.shop))!;
    const needles = [row.accessTokenEncrypted, row.refreshTokenEncrypted!, 'shpat_plain_', 'shprt_plain_', 'accessToken', 'refreshToken', 'client_secret'];
    for (const path of ['/api/shopify/status', '/api/integrations', '/api/stores', '/api/users/me', '/api/notifications', '/api/onboarding/state', '/api/dashboard/overview']) {
      const reply = await call(path, { token: tenant.token() });
      for (const needle of needles) assert.ok(!reply.text.includes(needle), `${path} contains ${needle.slice(0, 12)}…`);
    }
  });

  it('disconnect deletes the credential row entirely', async () => {
    const tenant = await makeTenant('disc');
    const reply = await call('/api/shopify/disconnect', { method: 'POST', token: tenant.token() });
    assert.equal(reply.status, 200, reply.text);
    assert.equal(await connectionFor(tenant.shop), undefined);
    assert.ok(!reply.text.includes('shpat'));
  });

  it('nothing written to the console by any flow above contains a token, code, signature, state or secret', () => {
    const joined = logged.join('\n');
    for (const secret of ['shpat_live_secret_value', 'shprt_live_secret_value', 'shpat_intruder', 'shpat_reinstalled', 'shpat_new_owner', 'shpat_first', 'shpat_plain_', 'shprt_plain_', env.shopifyApiSecret!, env.jwtAccessSecret, env.tokenEncryptionKey!, 'the-code', 'attacker-code']) {
      assert.ok(!joined.includes(secret), `a log line contains ${secret.slice(0, 14)}…`);
    }
    // eyJ… is the start of every JWT: neither the state nor an ID token may be logged.
    assert.ok(!/eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\./.test(joined), 'a JWT was logged');
    // Neither does the HMAC the callback carried.
    assert.ok(!/hmac=[0-9a-f]{64}/.test(joined));
    void createHmac;
  });
});
