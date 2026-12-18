// ─── QA tenant isolation: who the caller is comes from the token and nothing else (npm test) ─
// Shop B holds a valid token. Every other way a request could try to name "someone else" is tried and must be ignored or
// refused: a storeId in odd shapes, a shop / store / owner / user id in the body, headers, a cookie, a forged or doctored
// ID token, a token for a shop that is not installed or was disconnected. Nothing of A's may come back and nothing of A's may
// change. Then the one account with TWO stores: a record belongs to ONE store of it, not to the account at large.
// Outbound network is refused by the harness.

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import jwt from 'jsonwebtoken';
import {
  call, db, env, idTokenFor, insertReturning, makeTenant, schema, seedAuditWithFinding, snapshot, startApp, stopApp,
} from './helpers/qa-tenant-isolation.js';
import { encryptToken } from '../lib/crypto.js';

const { eq } = await import('drizzle-orm');
const t = schema;

const A_FINDING = 'ZZA-addressing-finding';
let a: Awaited<ReturnType<typeof makeTenant>>;
let b: Awaited<ReturnType<typeof makeTenant>>;
let aNoteId = 0;

before(async () => {
  await startApp();
  a = await makeTenant('addra');
  b = await makeTenant('addrb');
  await seedAuditWithFinding(a.storeId, A_FINDING);
  aNoteId = (await insertReturning(t.notifications, { storeId: a.storeId, type: 'analysis_complete', title: 'A', message: 'ZZA-addressing-note' })).id;
});
after(stopApp);

const noA = (text: string) => !text.includes(A_FINDING) && !text.includes('ZZA-addressing-note') && !text.includes(a.shop) && !text.includes(a.email);

describe('a storeId in every odd shape never selects A\'s store for B', () => {
  const shapes: Array<[string, () => string]> = [
    ['plain', () => `storeId=${a.storeId}`],
    ['as an array', () => `storeId[]=${a.storeId}`],
    ['as an indexed array', () => `storeId[0]=${a.storeId}`],
    ['twice, A first', () => `storeId=${a.storeId}&storeId=${b.storeId}`],
    ['twice, B first', () => `storeId=${b.storeId}&storeId=${a.storeId}`],
    ['with a leading space', () => `storeId=%20${a.storeId}`],
    ['as a decimal', () => `storeId=${a.storeId}.0`],
    ['in exponent form', () => `storeId=${a.storeId}e0`],
    ['in hex', () => `storeId=0x${a.storeId.toString(16)}`],
    ['as an object key', () => `storeId[id]=${a.storeId}`],
    ['as a different-case key', () => `StoreId=${a.storeId}`],
    ['as snake case', () => `store_id=${a.storeId}`],
    ['as a shop domain', () => `shop=${a.shop}`],
  ];
  for (const [name, query] of shapes) {
    it(`GET /api/findings?${name}: nothing of A's, and B is never shown A's store`, async () => {
      const reply = await call(`/api/findings?${query()}`, { token: b.token() });
      assert.ok(noA(reply.text), `leaked: ${reply.status} ${reply.text.slice(0, 200)}`);
      // Either refused, or answered from B's OWN store: never A's.
      if (reply.status === 200) assert.equal(reply.json.data.items.length, 0, 'B has no findings, so a 200 must be empty');
      else assert.ok([400, 404].includes(reply.status), `status ${reply.status}`);
    });
    it(`PATCH /api/notifications/:id/read?${name}: A's notification stays unread`, async () => {
      const reply = await call(`/api/notifications/${aNoteId}/read?${query()}`, { method: 'PATCH', token: b.token() });
      assert.ok(reply.status >= 400 && reply.status < 500, `status ${reply.status}`);
      const [note] = await db.select().from(t.notifications).where(eq(t.notifications.id, aNoteId));
      assert.equal(note!.isRead, false);
    });
  }
});

describe('identity in the body, headers or cookies is ignored', () => {
  it('a storeId / shopDomain / ownerId / userId in a JSON body is refused or ignored, and B\'s own row is what changes', async () => {
    const bodies: unknown[] = [
      { name: 'Hijacked-by-B', storeId: a.storeId },
      { name: 'Hijacked-by-B', ownerId: a.userId },
      { name: 'Hijacked-by-B', id: a.storeId },
      { name: 'Hijacked-by-B', shopDomain: a.shop },
    ];
    const beforeA = await snapshot(a.storeId, a.userId);
    for (const body of bodies) {
      const reply = await call('/api/stores/current', { method: 'PUT', token: b.token(), body });
      // updateStoreSchema is strict: the extra key is a 400 and nothing is written at all.
      assert.equal(reply.status, 400, JSON.stringify(body));
    }
    assert.deepEqual(await snapshot(a.storeId, a.userId), beforeA);
    const [bStore] = await db.select().from(t.stores).where(eq(t.stores.id, b.storeId));
    assert.notEqual(bStore!.name, 'Hijacked-by-B');
  });

  it('a user id in a profile update is refused; the caller\'s own row only is ever updated', async () => {
    for (const body of [{ jobTitle: 'x', id: a.userId }, { jobTitle: 'x', userId: a.userId }, { jobTitle: 'x', email: a.email }]) {
      const reply = await call('/api/users/me', { method: 'PUT', token: b.token(), body });
      // An id is not a field (400); another account's address is Shopify's to hold and not B's to take (403). Nothing is written either way.
      assert.ok(reply.status === 400 || reply.status === 403, `${JSON.stringify(body)} -> ${reply.status}`);
    }
    const [aUser] = await db.select().from(t.users).where(eq(t.users.id, a.userId));
    assert.equal(aUser!.jobTitle, 'QA');
    assert.equal(aUser!.email, a.email);
  });

  it('headers and a cookie naming A are not read', async () => {
    const headers = {
      'X-Store-Id': String(a.storeId), 'X-Shop-Domain': a.shop, 'X-Shopify-Shop-Domain': a.shop, 'X-User-Id': String(a.userId),
      'X-Forwarded-Host': a.shop, 'X-Original-Host': a.shop, Origin: `https://${a.shop}`, Referer: `https://${a.shop}/admin`,
      Cookie: `storeId=${a.storeId}; shop=${a.shop}; userId=${a.userId}`,
    };
    const findings = await call('/api/findings', { token: b.token(), headers });
    assert.equal(findings.status, 200);
    assert.deepEqual(findings.json.data.items, []);
    const me = await call('/api/users/me', { token: b.token(), headers });
    assert.equal(me.json.data.id, b.userId);
    const store = await call('/api/stores/current', { token: b.token(), headers });
    assert.equal(store.json.data.id, b.storeId);
  });

  it('a JSON body on "mark all read" naming A\'s store does not reach A\'s notifications', async () => {
    const reply = await call('/api/notifications/read-all', { method: 'PATCH', token: b.token(), body: { storeId: a.storeId } });
    assert.ok(reply.status === 200 || reply.status === 400, String(reply.status));
    const [note] = await db.select().from(t.notifications).where(eq(t.notifications.id, aNoteId));
    assert.equal(note!.isRead, false);
  });
});

describe('the ID token is the only identity, and it must be genuine', () => {
  const get = (token: string | null) => call('/api/users/me', { token });

  it('no token, an empty bearer, a non-Bearer scheme and garbage are 401', async () => {
    assert.equal((await get(null)).status, 401);
    assert.equal((await call('/api/users/me', { headers: { Authorization: 'Bearer ' } })).status, 401);
    assert.equal((await call('/api/users/me', { headers: { Authorization: `Basic ${b.token()}` } })).status, 401);
    assert.equal((await call('/api/users/me', { headers: { Authorization: `bearer ${b.token()}` } })).status, 401);
    assert.equal((await get('not-a-jwt')).status, 401);
  });

  it('a token signed with the wrong secret, with alg none, expired, or for another app is 401 and carries no data', async () => {
    const now = Math.floor(Date.now() / 1000);
    const forged = idTokenFor(a.shop, {}, 'a-secret-the-attacker-chose');
    const none = `${Buffer.from('{"alg":"none","typ":"JWT"}').toString('base64url')}.${Buffer.from(JSON.stringify({ iss: `https://${a.shop}/admin`, dest: `https://${a.shop}`, aud: env.shopifyApiKey, exp: now + 60 })).toString('base64url')}.`;
    const expired = idTokenFor(a.shop, { exp: now - 3600, nbf: now - 7200, iat: now - 7200 });
    const wrongAudience = idTokenFor(a.shop, { aud: 'some-other-app' });
    const notYet = idTokenFor(a.shop, { nbf: now + 3600 });
    for (const [name, token] of Object.entries({ forged, none, expired, wrongAudience, notYet })) {
      const reply = await get(token);
      assert.equal(reply.status, 401, name);
      assert.ok(noA(reply.text), name);
    }
  });

  it('a token whose iss and dest name different shops (or a look-alike host) is 401', async () => {
    const cases = {
      issB_destA: idTokenFor(a.shop, { iss: `https://${b.shop}/admin` }),
      suffix: idTokenFor(a.shop, { dest: `https://${a.shop}.evil.example`, iss: `https://${a.shop}.evil.example/admin` }),
      notMyshopify: idTokenFor(a.shop, { dest: `https://${a.shop.replace('.myshopify.com', '.example.com')}`, iss: `https://${a.shop.replace('.myshopify.com', '.example.com')}/admin` }),
      missingDest: jwt.sign({ iss: `https://${a.shop}/admin`, aud: env.shopifyApiKey, exp: Math.floor(Date.now() / 1000) + 60 }, env.shopifyApiSecret!),
    };
    for (const [name, token] of Object.entries(cases)) {
      const reply = await get(token);
      assert.equal(reply.status, 401, name);
      assert.ok(noA(reply.text), name);
    }
  });

  it('a genuine token for an unknown shop opens nothing (SHOPIFY_NOT_INSTALLED), and for an uninstalled shop opens nothing', async () => {
    const stranger = await get(idTokenFor(`stranger-${process.pid}.myshopify.com`));
    assert.equal(stranger.status, 401);
    assert.equal(stranger.json.code, 'SHOPIFY_NOT_INSTALLED');

    const gone = await makeTenant('gone');
    assert.equal((await get(gone.token())).status, 200);
    await db.update(t.shopifyConnections).set({ uninstalledAt: new Date() }).where(eq(t.shopifyConnections.storeId, gone.storeId));
    const after = await call('/api/findings', { token: gone.token() });
    assert.equal(after.status, 401);
    assert.equal(after.json.code, 'SHOPIFY_NOT_INSTALLED');
  });

  it('the shop in the token is matched exactly: another shop\'s prefix or case does not resolve to it', async () => {
    const upper = await get(idTokenFor(a.shop, { dest: `https://${a.shop.toUpperCase()}`, iss: `https://${a.shop.toUpperCase()}/admin` }));
    // Hostnames are case-insensitive, so this IS shop A (a token Shopify could have issued): it resolves to A and to nobody else.
    assert.equal(upper.status, 200);
    assert.equal(upper.json.data.id, a.userId);
    const prefix = await get(idTokenFor(a.shop.replace('addra', 'add'), {}));
    assert.equal(prefix.status, 401);
  });

  it('each token resolves to exactly its own account, repeatedly and interleaved (no state carried between requests)', async () => {
    for (let round = 0; round < 6; round += 1) {
      const [ra, rb] = await Promise.all([get(a.token()), get(b.token())]);
      assert.equal(ra.json.data.id, a.userId);
      assert.equal(rb.json.data.id, b.userId);
    }
  });
});

describe('one account with two stores: a record belongs to ONE store of it', () => {
  let owner = 0;
  let s1 = 0;
  let s2 = 0;
  let tokenS2 = '';
  let shopS2 = '';
  let f1 = 0;
  let f2 = 0;
  const token1 = () => a2.token();
  let a2: Awaited<ReturnType<typeof makeTenant>>;

  before(async () => {
    a2 = await makeTenant('multi1');
    owner = a2.userId;
    s1 = a2.storeId;
    const second = await insertReturning(t.stores, {
      ownerId: owner, workspaceName: 'Second', name: 'Second store', url: 'https://second.example', platform: 'Shopify',
      industry: 'Retail', country: 'US', timezone: 'UTC', currency: 'USD',
    });
    s2 = second.id;
    shopS2 = `multi2-${process.pid}.myshopify.com`;
    await insertReturning(t.shopifyConnections, { storeId: s2, shopDomain: shopS2, accessTokenEncrypted: encryptToken('qa-not-a-real-token'), scope: 'x' });
    tokenS2 = idTokenFor(shopS2);
    f1 = (await seedAuditWithFinding(s1, 'ZZ-store-one-finding')).findingId;
    f2 = (await seedAuditWithFinding(s2, 'ZZ-store-two-finding')).findingId;
  });

  it('store 1\'s finding is not reachable as store 2 (and vice versa), even though one account owns both', async () => {
    const own1 = await call(`/api/findings/${f1}?storeId=${s1}`, { token: token1() });
    assert.equal(own1.status, 200);
    const cross1 = await call(`/api/findings/${f1}?storeId=${s2}`, { token: token1() });
    assert.equal(cross1.status, 404);
    const own2 = await call(`/api/findings/${f2}?storeId=${s2}`, { token: token1() });
    assert.equal(own2.status, 200);
    const cross2 = await call(`/api/findings/${f2}?storeId=${s1}`, { token: token1() });
    assert.equal(cross2.status, 404);
    // Without a storeId the default store is the account's first; the second store's records are not reachable by accident.
    assert.equal((await call(`/api/findings/${f2}`, { token: token1() })).status, 404);
    const status = await call(`/api/findings/${f2}/status?storeId=${s1}`, { method: 'PATCH', token: token1(), body: { status: 'resolved' } });
    assert.equal(status.status, 404);
    const [row] = await db.select().from(t.findings).where(eq(t.findings.id, f2));
    assert.equal(row!.status, 'open');
  });

  it('listings are per store', async () => {
    const one = await call(`/api/findings?storeId=${s1}`, { token: token1() });
    const two = await call(`/api/findings?storeId=${s2}`, { token: token1() });
    assert.deepEqual(one.json.data.items.map((i: { title: string }) => i.title), ['ZZ-store-one-finding']);
    assert.deepEqual(two.json.data.items.map((i: { title: string }) => i.title), ['ZZ-store-two-finding']);
  });

  it('an unrelated tenant gets 404 for both stores of that account', async () => {
    for (const store of [s1, s2]) {
      const reply = await call(`/api/findings?storeId=${store}`, { token: b.token() });
      assert.equal(reply.status, 404);
      assert.equal(reply.json.code, 'STORE_NOT_FOUND');
    }
    assert.ok(tokenS2.length > 0);
  });
});
