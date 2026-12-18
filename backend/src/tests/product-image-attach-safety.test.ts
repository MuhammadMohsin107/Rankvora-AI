// ─── Adding an image to a product, once (npm test) ───────────────────
// Adding an image is the one write here that is not safe to send twice: if Shopify carried it out and only
// the answer was lost, a second request puts the same picture on the product again. What keeps that from
// happening, and what the merchant is told when it cannot be known:
//   · the add is never repeated by the client; a lost answer is settled by reading the product;
//   · a failure to look at the new image afterwards is not reported as a failure to add it;
//   · one image is added to a product at a time;
//   · a drawing is added once, and freed again only when nothing was added.
// A real (in-memory SQLite) database, and a Shopify that exists only in this file.

import assert from 'node:assert/strict';
import { after, beforeEach, describe, it } from 'node:test';

await import('./helpers/database.js');
const { db } = await import('../db/client.js');
const { insertReturning } = await import('../db/returning.js');
const { shopifyConnections, stores, users } = await import('../db/schema.js');
const { ShopifyClient } = await import('../audit-engine/store-data/shopify-client.js');
const { StoreDataError } = await import('../audit-engine/store-data/types.js');
const { encryptToken } = await import('../lib/crypto.js');
const { signStagedImage } = await import('../lib/images/staged-image-token.js');
const { MediaUploadError, attachImage } = await import('../services/shopify-media.service.js');
const { applyGeneratedProductImage, uploadProductImage } = await import('../services/product-image.service.js');

// ─── A Shopify of our own ────────────────────────────────────────────

type Attach = 'ok' | 'refused' | 'lost-after-add' | 'lost-before-add' | 'unnamed';

interface FakeShop {
  /** The ids of the media on each product, by numeric product id. */
  media: Record<string, string[]>;
  attach: Attach;
  attaches: number;
  /** The add waits for this, after being counted. */
  hold: Promise<void> | null;
  /** Make every look at a media's status fail. */
  statusFails: boolean;
  reads: number;
}

let shop: FakeShop;
const fresh = (): FakeShop => ({ media: { 9: [], 10: [] }, attach: 'ok', attaches: 0, hold: null, statusFails: false, reads: 0 });

const realFetch = globalThis.fetch;
const answer = (data: unknown) => new Response(JSON.stringify({ data }), { status: 200, headers: { 'Content-Type': 'application/json' } });
const productId = (gid: string) => gid.slice(gid.lastIndexOf('/') + 1);
let nextMedia = 1000;

/** The part of a Shopify that adds and reads media, as a fetch. Shared by the unit and the service tests. */
async function shopifyFetch(input: string | URL | Request, init?: RequestInit): Promise<Response> {
  const url = String(input instanceof Request ? input.url : input);
  if (!url.includes('.myshopify.com/admin/api/')) {
    // The staged file's storage: takes anything.
    if (url.includes('shopify-staged-uploads')) return new Response(null, { status: 204 });
    throw new Error(`No test may call ${url}`);
  }
  const { query, variables } = JSON.parse(String(init?.body)) as { query: string; variables: any };

  if (query.includes('ScoreloProductForImages')) {
    const id = productId(variables.id);
    return answer({
      product: {
        id: variables.id, title: `Product ${id}`, handle: `product-${id}`, status: 'ACTIVE', descriptionHtml: '', productType: '', vendor: '', tags: [], onlineStoreUrl: null,
        images: { pageInfo: { hasNextPage: false }, nodes: (shop.media[id] ?? []).map((mediaId) => ({ id: mediaId, alt: null, status: 'READY', image: null })) },
      },
    });
  }
  if (query.includes('ScoreloProductMediaIds')) {
    shop.reads += 1;
    const id = productId(variables.id);
    return answer({ product: { id: variables.id, media: { nodes: (shop.media[id] ?? []).map((mediaId) => ({ id: mediaId })) } } });
  }
  if (query.includes('ScoreloStageProductImage')) {
    return answer({ stagedUploadsCreate: { stagedTargets: [{ url: 'https://shopify-staged-uploads.storage.googleapis.com/', resourceUrl: 'https://shopify-staged-uploads.storage.googleapis.com/tmp/a.png', parameters: [] }], userErrors: [] } });
  }
  if (query.includes('ScoreloAttachProductImage')) {
    shop.attaches += 1;
    if (shop.hold) await shop.hold;
    const id = productId(variables.product.id);
    const add = () => { const mediaId = `gid://shopify/MediaImage/${nextMedia++}`; shop.media[id]!.push(mediaId); return mediaId; };
    const listed = () => ({ id: variables.product.id, media: { nodes: shop.media[id]!.map((mediaId) => ({ id: mediaId })) } });
    switch (shop.attach) {
      case 'refused': return answer({ productUpdate: { product: null, userErrors: [{ message: 'Media processing limit reached' }] } });
      case 'lost-before-add': throw new TypeError('fetch failed');
      case 'lost-after-add': add(); throw new TypeError('fetch failed');
      case 'unnamed': add(); return answer({ productUpdate: { product: { id: variables.product.id, media: { nodes: shop.media[id]!.slice(0, -1).map((mediaId) => ({ id: mediaId })) } }, userErrors: [] } });
      default: add(); return answer({ productUpdate: { product: listed(), userErrors: [] } });
    }
  }
  if (query.includes('ScoreloMediaImageStatus')) {
    if (shop.statusFails) throw new TypeError('fetch failed');
    return answer({ node: { id: variables.id, status: 'READY', alt: 'x', image: { url: 'https://cdn.shopify.com/s/files/1/a.png', width: 800, height: 600 }, mediaErrors: [] } });
  }
  throw new Error(`Unexpected query: ${query.slice(0, 80)}`);
}

globalThis.fetch = shopifyFetch as typeof fetch;
after(() => { globalThis.fetch = realFetch; });
beforeEach(() => { shop = fresh(); });

/** A client that never repeats a request, and one that does, both talking to the fake. */
const clientOf = (maxRetries: number) => new ShopifyClient({ shopDomain: 'test.myshopify.com', accessToken: 'token', maxRetries, sleepImpl: async () => {}, fetchImpl: shopifyFetch as never });

const RESOURCE = 'https://shopify-staged-uploads.storage.googleapis.com/tmp/a.png';
const input = (id = '9') => ({ productId: id, resourceUrl: RESOURCE, alt: 'Blue mug' });

// ─── attachImage ─────────────────────────────────────────────────────

describe('attachImage when the answer to the add is lost', () => {
  it('does not send the add again, and finds the image by reading the product', async () => {
    shop.attach = 'lost-after-add';
    const outcome = await attachImage(clientOf(3), input(), { writeClient: clientOf(0), sleep: async () => {} });

    assert.equal(shop.attaches, 1, 'one add was sent, not one more after the lost answer');
    assert.equal(shop.media['9']!.length, 1);
    assert.equal(outcome.mediaId, shop.media['9']![0]!.slice(shop.media['9']![0]!.lastIndexOf('/') + 1));
    assert.equal(outcome.status, 'READY');
  });

  it('says it could not confirm when the product shows nothing new, and still sends the add once', async () => {
    shop.attach = 'lost-before-add';
    await assert.rejects(attachImage(clientOf(3), input(), { writeClient: clientOf(0), sleep: async () => {} }), (error: unknown) => {
      assert.ok(error instanceof MediaUploadError);
      assert.equal(error.unconfirmed, true);
      assert.equal(error.stage, 'attach');
      assert.match(error.message, /did not confirm that the image was added/);
      assert.match(error.message, /Check the product in Shopify before adding it again/);
      // Shopify's transport reason is in it; nothing secret is.
      assert.doesNotMatch(error.message, /token/i);
      return true;
    });
    assert.equal(shop.attaches, 1);
    assert.deepEqual(shop.media['9'], []);
  });

  it('settles an add that Shopify accepted without naming the new image by reading the product', async () => {
    shop.attach = 'unnamed';
    const outcome = await attachImage(clientOf(3), input(), { writeClient: clientOf(0), sleep: async () => {} });
    assert.equal(shop.attaches, 1);
    assert.equal(outcome.status, 'READY');
    assert.equal(shop.media['9']!.length, 1);
  });

  it('passes a refusal on as it is, and does not go looking for an image that was never added', async () => {
    shop.attach = 'refused';
    await assert.rejects(
      attachImage(clientOf(3), input(), { writeClient: clientOf(0), sleep: async () => {} }),
      (error: unknown) => error instanceof MediaUploadError && !error.unconfirmed && /Media processing limit reached/.test(error.message),
    );
    assert.equal(shop.attaches, 1);
    assert.equal(shop.reads, 1, 'only the read before the add');
  });

  it('passes a permission failure on as it is', async () => {
    const denying = new ShopifyClient({
      shopDomain: 'test.myshopify.com', accessToken: 'token', maxRetries: 0,
      fetchImpl: (async (_url: string, init: { body: string }) => {
        if (String(init.body).includes('ScoreloAttachProductImage')) { shop.attaches += 1; return new Response('{}', { status: 403 }); }
        return shopifyFetch('https://test.myshopify.com/admin/api/x/graphql.json', init as RequestInit);
      }) as never,
    });
    await assert.rejects(attachImage(clientOf(3), input(), { writeClient: denying, sleep: async () => {} }), (error: unknown) => error instanceof StoreDataError && error.code === 'MISSING_SCOPES');
    assert.equal(shop.attaches, 1);
  });

  it('uses the caller’s own client for the add when no other is given, as before', async () => {
    const outcome = await attachImage(clientOf(3), input(), { sleep: async () => {} });
    assert.equal(outcome.status, 'READY');
    assert.equal(shop.attaches, 1);
  });
});

describe('attachImage after the image is on the product', () => {
  it('reports a failed look at it as still being processed, not as a failure to add it', async () => {
    shop.statusFails = true;
    const outcome = await attachImage(clientOf(0), input(), { sleep: async () => {} });

    assert.equal(outcome.status, 'PROCESSING');
    assert.equal(outcome.url, null);
    assert.equal(shop.media['9']!.length, 1, 'the image is on the product');
    assert.ok(outcome.mediaId, 'and the panel knows which one to keep checking');
  });
});

// ─── The service: what the merchant's two buttons do ─────────────────

let counter = 0;
async function fixture() {
  counter += 1;
  const user = await insertReturning(users, { fullName: 'Test', email: `imagesafety${counter}@example.com` });
  const store = await insertReturning(stores, {
    ownerId: user.id, workspaceName: 'W', name: `Store ${counter}`, url: 'https://s.example', platform: 'Shopify',
    industry: 'x', country: 'PK', timezone: 'UTC', currency: 'PKR',
  });
  await db.insert(shopifyConnections).values({
    storeId: store.id, shopDomain: `imagesafety-${process.pid}-${counter}.myshopify.com`, accessTokenEncrypted: encryptToken('token'), scope: 'write_products',
  });
  return { user, store };
}
type Made = Awaited<ReturnType<typeof fixture>>;

const drawing = (made: Made, id = '9') => signStagedImage({
  storeId: made.store.id, productId: id, resourceUrl: RESOURCE, mimeType: 'image/png', width: 800, height: 600,
}).token;
const addDrawing = (made: Made, token: string, id = '9') => applyGeneratedProductImage(made.user.id, made.store.id, id, { token, alt: 'Blue mug' });

function png(width: number, height: number): Buffer {
  const u32 = (n: number) => [(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff];
  return Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...u32(13), 0x49, 0x48, 0x44, 0x52, ...u32(width), ...u32(height), 8, 2, 0, 0, 0, 0, 0, 0, 0]);
}
const upload = (made: Made, id = '9') => uploadProductImage(made.user.id, made.store.id, id, { bytes: png(800, 600), contentType: 'image/png', filename: 'a.png' });

describe('a drawing is added once', () => {
  it('refuses the same drawing a second time, and adds one image', async () => {
    const made = await fixture();
    const token = drawing(made);

    const first = await addDrawing(made, token);
    assert.equal(first.media.status, 'READY');
    await assert.rejects(addDrawing(made, token), { code: 'STAGED_IMAGE_USED', statusCode: 409 });

    assert.equal(shop.attaches, 1);
    assert.equal(shop.media['9']!.length, 1);
  });

  it('refuses it when two requests for the same drawing arrive together', async () => {
    const made = await fixture();
    const token = drawing(made);
    const results = await Promise.allSettled([addDrawing(made, token), addDrawing(made, token)]);

    const refused = results.filter((result) => result.status === 'rejected') as PromiseRejectedResult[];
    assert.equal(results.filter((result) => result.status === 'fulfilled').length, 1, JSON.stringify(results.map((r) => r.status)));
    assert.equal(refused.length, 1);
    assert.match(String(refused[0]!.reason.code), /STAGED_IMAGE_USED|PRODUCT_IMAGE_IN_PROGRESS/);
    assert.equal(shop.media['9']!.length, 1);
  });

  it('lets another drawing be added afterwards', async () => {
    const made = await fixture();
    await addDrawing(made, drawing(made));
    // A different receipt (a different file), for the same product.
    const second = signStagedImage({ storeId: made.store.id, productId: '9', resourceUrl: `${RESOURCE}?v=2`, mimeType: 'image/png', width: 800, height: 600 }).token;
    await addDrawing(made, second);
    assert.equal(shop.media['9']!.length, 2);
  });

  it('frees the drawing when Shopify refused it, so it can be tried again', async () => {
    const made = await fixture();
    const token = drawing(made);
    shop.attach = 'refused';
    await assert.rejects(addDrawing(made, token), { code: 'SHOPIFY_ATTACH_FAILED' });
    assert.deepEqual(shop.media['9'], []);

    shop.attach = 'ok';
    const retried = await addDrawing(made, token);
    assert.equal(retried.media.status, 'READY');
    assert.equal(shop.attaches, 2);
    assert.equal(shop.media['9']!.length, 1);
  });

  it('keeps the drawing used when the answer was lost and the image did arrive, and adds nothing more', async () => {
    const made = await fixture();
    const token = drawing(made);
    shop.attach = 'lost-after-add';

    const result = await addDrawing(made, token);
    assert.equal(result.media.status, 'READY', 'found on the product, not reported as a failure');
    assert.equal(shop.attaches, 1, 'the add was not sent again');
    assert.equal(shop.media['9']!.length, 1);
    await assert.rejects(addDrawing(made, token), { code: 'STAGED_IMAGE_USED' });
  });

  it('keeps the drawing used when it cannot be known whether the image was added', async () => {
    const made = await fixture();
    const token = drawing(made);
    shop.attach = 'lost-before-add';

    await assert.rejects(addDrawing(made, token), (error: unknown) => {
      const refused = error as { code: string; statusCode: number; message: string };
      assert.equal(refused.code, 'SHOPIFY_ATTACH_UNCONFIRMED');
      assert.equal(refused.statusCode, 502);
      assert.match(refused.message, /Check the product in Shopify/);
      return true;
    });
    assert.equal(shop.attaches, 1, 'no retry');

    // Used, so a second press cannot add a picture that may already be there.
    shop.attach = 'ok';
    await assert.rejects(addDrawing(made, token), { code: 'STAGED_IMAGE_USED' });
    assert.equal(shop.attaches, 1);
  });

  it('does not spend the drawing on a request that was refused before the attach', async () => {
    const made = await fixture();
    const token = drawing(made);
    // Wrong product: refused when the receipt is checked.
    await assert.rejects(addDrawing(made, token, '10'), { code: 'STAGED_IMAGE_INVALID' });
    const added = await addDrawing(made, token, '9');
    assert.equal(added.media.status, 'READY');
  });

  it('keeps each store’s drawings apart', async () => {
    const made = await fixture();
    const other = await fixture();
    const token = drawing(made);
    await addDrawing(made, token);
    // The same text sent by another store is not valid for it at all (the receipt names its store).
    await assert.rejects(addDrawing(other, token), { code: 'STAGED_IMAGE_INVALID' });
  });
});

describe('one image is added to a product at a time', () => {
  it('turns away a second add to the same product while the first is still being attached', async () => {
    const made = await fixture();
    let release!: () => void;
    shop.hold = new Promise<void>((resolve) => { release = resolve; });

    const first = upload(made);
    for (let attempt = 0; attempt < 400 && shop.attaches === 0; attempt += 1) await new Promise((resolve) => setTimeout(resolve, 5));
    assert.equal(shop.attaches, 1, 'the first add reached Shopify');

    await assert.rejects(upload(made), { code: 'PRODUCT_IMAGE_IN_PROGRESS', statusCode: 409 });
    assert.equal(shop.attaches, 1, 'and the second never did');

    release();
    assert.equal((await first).media.status, 'READY');
    assert.equal(shop.media['9']!.length, 1);

    // Free again once the first is done.
    shop.hold = null;
    assert.equal((await upload(made)).media.status, 'READY');
    assert.equal(shop.media['9']!.length, 2);
  });

  it('does not make another product wait', async () => {
    const made = await fixture();
    let release!: () => void;
    shop.hold = new Promise<void>((resolve) => { release = resolve; });

    const first = upload(made, '9');
    for (let attempt = 0; attempt < 400 && shop.attaches === 0; attempt += 1) await new Promise((resolve) => setTimeout(resolve, 5));

    const second = upload(made, '10');
    for (let attempt = 0; attempt < 400 && shop.attaches < 2; attempt += 1) await new Promise((resolve) => setTimeout(resolve, 5));
    assert.equal(shop.attaches, 2, 'the other product’s add went ahead');

    release();
    await Promise.all([first, second]);
    assert.deepEqual([shop.media['9']!.length, shop.media['10']!.length], [1, 1]);
  });

  it('lets go when the add fails, so the product is not stuck', async () => {
    const made = await fixture();
    shop.attach = 'refused';
    await assert.rejects(upload(made), { code: 'SHOPIFY_ATTACH_FAILED' });
    shop.attach = 'ok';
    assert.equal((await upload(made)).media.status, 'READY');
  });
});
