// ─── GET /api/shopify/install: only for the shop the caller is signed in as — and refused when no shop is known (npm test) ───
// The install link carries the caller's account in its signed state, so it must be started only for the shop the
// caller's ID token names (otherwise a merchant could mint a link for somebody else's shop and have the victim's shop,
// token and catalogue filed under the attacker's account). The check was `if (req.shop && req.shop !== shop)`: written
// to skip when there is no `req.shop` — which is the case for development mock auth, but ALSO for any request that got
// past `authenticate` without a shop. A check that is skipped when its input is missing fails open.
//
// Now the shop must match unless MOCK_AUTH is on (development only), the one mode that has no shop to compare.
//
// What this proves: through the real route, the shop you are signed in as can be installed and another cannot; calling the
// controller as `authenticate` would leave a request — with no shop, with the same shop, with another — a request with no
// shop is refused (403 SHOPIFY_SHOP_MISMATCH) and nothing is signed; and development mock auth still works without one.
// Nothing leaves the machine.

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import type { Request, Response } from 'express';
import { env } from '../config/env.js';
import { getInstall } from '../controllers/shopify.controller.js';
import { ApiError } from '../middleware/error.js';
import { call, makeTenant, startApp, stopApp, type Tenant } from './helpers/qa-auth-shopify.js';

before(startApp);
after(stopApp);

/** What `getInstall` answered, or the error it raised, for a request that `authenticate` would have left like this. */
async function installAs(tenant: Tenant, options: { signedInShop?: string; asking?: string }): Promise<{ sent?: { data: { url: string } }; error?: unknown }> {
  let sent: { data: { url: string } } | undefined;
  const res = { json(body: { data: { url: string } }) { sent = body; return this; } } as unknown as Response;
  const req = {
    user: { id: tenant.userId, storeId: tenant.storeId },
    query: { shop: options.asking ?? tenant.shop },
    shop: options.signedInShop,
    requestId: 'rid-1',
  } as unknown as Request;
  try {
    await getInstall(req, res);
    return { sent };
  } catch (error) {
    return { error };
  }
}

const refusedAsMismatch = (error: unknown) =>
  error instanceof ApiError && error.statusCode === 403 && error.code === 'SHOPIFY_SHOP_MISMATCH';

describe('getInstall: the signed-in shop is the shop that is installed', () => {
  it('starts an install for the shop the caller is signed in as', async () => {
    const tenant = await makeTenant('ib-own');
    const { sent, error } = await installAs(tenant, { signedInShop: tenant.shop });
    assert.equal(error, undefined);
    assert.equal(new URL(sent!.data.url).host, tenant.shop, 'the link goes to that shop’s own admin');
  });

  it('refuses another shop than the one the caller is signed in as', async () => {
    const tenant = await makeTenant('ib-other');
    const { sent, error } = await installAs(tenant, { signedInShop: tenant.shop, asking: 'somebody-else.myshopify.com' });
    assert.ok(refusedAsMismatch(error), String(error));
    assert.equal(sent, undefined, 'no link was made');
  });

  it('refuses a request that has no shop at all, instead of letting it through', async () => {
    const tenant = await makeTenant('ib-none');
    const { sent, error } = await installAs(tenant, { signedInShop: undefined });
    assert.ok(refusedAsMismatch(error), `a request with no shop got ${sent ? 'an install link' : String(error)}`);
    assert.equal(sent, undefined, 'no link, so no signed state for an account to be filed under');
  });

  it('refuses an empty shop the same way', async () => {
    const tenant = await makeTenant('ib-empty');
    const { sent, error } = await installAs(tenant, { signedInShop: '' });
    assert.ok(refusedAsMismatch(error), String(error));
    assert.equal(sent, undefined);
  });
});

describe('getInstall under development mock auth, which has no shop', () => {
  /** Mock auth is decided once at start-up from NODE_ENV and MOCK_AUTH; it is switched here only to exercise the branch. */
  async function withMockAuth<T>(run: () => Promise<T>): Promise<T> {
    const config = env as { mockAuthEnabled: boolean };
    const before = config.mockAuthEnabled;
    config.mockAuthEnabled = true;
    try { return await run(); } finally { config.mockAuthEnabled = before; }
  }

  it('still starts an install, with no shop to compare', async () => {
    const tenant = await makeTenant('ib-mock');
    const { sent, error } = await withMockAuth(() => installAs(tenant, { signedInShop: undefined }));
    assert.equal(error, undefined);
    assert.equal(new URL(sent!.data.url).host, tenant.shop);
  });

  it('is off again afterwards: the same request is refused', async () => {
    const tenant = await makeTenant('ib-mock-off');
    await withMockAuth(() => installAs(tenant, { signedInShop: undefined }));
    assert.equal(env.mockAuthEnabled, false);
    assert.ok(refusedAsMismatch((await installAs(tenant, { signedInShop: undefined })).error));
  });
});

describe('GET /api/shopify/install through the real route', () => {
  it('answers a signed-in merchant who asks for their own shop with an install link', async () => {
    const tenant = await makeTenant('ib-http');
    const reply = await call(`/api/shopify/install?shop=${tenant.shop}`, { token: tenant.token() });
    assert.equal(reply.status, 200, reply.text);
    assert.equal(new URL(reply.json.data.url).host, tenant.shop);
  });

  it('refuses the same merchant asking for another shop', async () => {
    const tenant = await makeTenant('ib-http-other');
    const reply = await call('/api/shopify/install?shop=somebody-else.myshopify.com', { token: tenant.token() });
    assert.equal(reply.status, 403);
    assert.equal(reply.json.code, 'SHOPIFY_SHOP_MISMATCH');
  });
});
