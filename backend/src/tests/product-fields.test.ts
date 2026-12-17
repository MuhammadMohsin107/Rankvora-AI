// ─── Product fields for AI shopping, and Q&A from product facts (npm test) ───
// A real (in-memory SQLite) database and a Shopify that exists only in this file.

import assert from 'node:assert/strict';
import { after, describe, it } from 'node:test';

await import('./helpers/database.js');
const { db } = await import('../db/client.js');
const { insertReturning } = await import('../db/returning.js');
const { shopifyConnections, stores, users } = await import('../db/schema.js');
const { encryptToken } = await import('../lib/crypto.js');
const { markupToHtml } = await import('../lib/content/markup.js');
const { isGtin, listProductFields } = await import('../services/product-fields.service.js');
const { readResource } = await import('../services/content-shopify.service.js');

const LONG = `<p>${'This mug is made of stoneware and holds coffee well. '.repeat(8)}</p>`;

const variant = (id: number, over: Record<string, unknown> = {}) => ({
  id: `gid://shopify/ProductVariant/${id}`, title: 'Default Title', sku: `SKU-${id}`, barcode: '4006381333931', price: '12.50', availableForSale: true,
  selectedOptions: [{ name: 'Title', value: 'Default Title' }], ...over,
});

const product = (id: number, over: Record<string, unknown> = {}) => ({
  id: `gid://shopify/Product/${id}`, title: `Product ${id}`, handle: `product-${id}`, status: 'ACTIVE', publishedAt: '2026-01-01T00:00:00Z', updatedAt: '2026-03-01T10:00:00Z',
  seo: { title: 'Meta title ' + id, description: 'Meta description ' + id },
  onlineStoreUrl: `https://shop.example/products/product-${id}`, vendor: 'Clay Co', productType: 'Mugs', descriptionHtml: LONG,
  category: { fullName: 'Home & Garden > Mugs' }, seoHidden: null, media: { nodes: [{ image: { url: `https://cdn.shopify.com/${id}.jpg`, altText: `Alt ${id}` } }] },
  variantsCount: { count: 1 }, variants: { nodes: [variant(id)] }, ...over,
});

const realFetch = globalThis.fetch;
const queries: string[] = [];
globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = String(input instanceof Request ? input.url : input);
  if (!url.includes('.myshopify.com/admin/api/')) throw new Error(`No test may call ${url}`);
  const { query, variables } = JSON.parse(String(init?.body)) as { query: string; variables: { after: string | null } };
  queries.push(query);
  const second = variables.after === 'p2';
  const nodes = second
    ? [product(3, {
        vendor: '', productType: '', category: null, descriptionHtml: '<p>Short.</p>', seoHidden: { value: '1' }, media: { nodes: [] }, onlineStoreUrl: null, seo: { title: null, description: null }, updatedAt: null,
        variantsCount: { count: 70 },
        variants: { nodes: [variant(31, { barcode: '', sku: '', price: '0.00', availableForSale: false, title: 'Red', selectedOptions: [{ name: 'Color', value: 'Red' }] }), variant(32, { barcode: '123' })] },
      })]
    : [product(1), product(2, { status: 'DRAFT' })];
  return new Response(JSON.stringify({ data: { shop: { currencyCode: 'USD' }, products: { pageInfo: { hasNextPage: !second, endCursor: second ? null : 'p2' }, nodes } } }), { headers: { 'Content-Type': 'application/json' } });
}) as typeof fetch;
after(() => { globalThis.fetch = realFetch; });

async function fixture(connected = true) {
  const stamp = `${process.pid}-${Math.random().toString(36).slice(2)}`;
  const user = await insertReturning(users, { fullName: 'Test', email: `fields-${stamp}@example.com` });
  const store = await insertReturning(stores, {
    ownerId: user.id, workspaceName: 'W', name: 'Fields', url: 'https://shop.example', platform: 'Shopify',
    industry: 'x', country: 'PK', timezone: 'UTC', currency: 'PKR',
  });
  const domain = `fields-${stamp}.myshopify.com`;
  if (connected) await db.insert(shopifyConnections).values({ storeId: store.id, shopDomain: domain, accessTokenEncrypted: encryptToken('token'), scope: 'read_products' });
  return { storeId: store.id, domain };
}

describe('barcodes', () => {
  it('accepts a GTIN only when its check digit is right', () => {
    for (const good of ['4006381333931', '036000291452', '96385074', '10012345678902']) assert.equal(isGtin(good), true, good);
    for (const bad of ['4006381333932', '123', 'ABC12345', '', '123456789']) assert.equal(isGtin(bad), false, bad);
  });
});

describe('product fields', () => {
  it('lists what each published product lacks, required apart from recommended, and writes nothing', async () => {
    const { storeId, domain } = await fixture();
    const page = await listProductFields(storeId);
    assert.equal(page.currency, 'USD');
    assert.equal(page.skipped, 1);
    assert.equal(page.nextCursor, null);
    assert.deepEqual(page.products.map((entry) => entry.id), ['1', '3']);

    const [complete, bare] = page.products;
    assert.deepEqual(complete!.missing, []);
    assert.equal(complete!.adminUrl, `https://${domain}/admin/products/1`);
    assert.deepEqual(complete!.variants[0], { id: '1', title: '', sku: 'SKU-1', barcode: '4006381333931', gtin: '4006381333931', price: '12.50', available: true, options: '' });

    assert.deepEqual(bare!.missing.filter((entry) => entry.level === 'required').map((entry) => entry.field), ['image', 'price', 'hidden']);
    assert.deepEqual(bare!.missing.filter((entry) => entry.level === 'recommended').map((entry) => entry.field), ['description', 'category', 'type', 'brand', 'barcode', 'sku']);
    assert.equal(bare!.variantsCut, true);
    assert.equal(bare!.variants[0]!.options, 'Color: Red');
    assert.equal(bare!.variants[1]!.gtin, '', 'a malformed barcode is not offered as a GTIN');
    assert.equal(queries.every((query) => !query.includes('mutation')), true);
  });

  it('carries the real handle, meta fields, alt text and update time, and says nothing it was not told', async () => {
    const { storeId } = await fixture();
    const [complete, bare] = (await listProductFields(storeId)).products;
    assert.equal(complete!.handle, 'product-1');
    assert.equal(complete!.url, 'https://shop.example/products/product-1');
    assert.equal(complete!.seoTitle, 'Meta title 1');
    assert.equal(complete!.seoDescription, 'Meta description 1');
    assert.equal(complete!.imageAlt, 'Alt 1');
    assert.equal(complete!.updatedAt, '2026-03-01T10:00:00Z');
    // Nothing set in Shopify: empty, never a copy of the title. Not on the Online Store: no storefront address.
    assert.equal(bare!.handle, 'product-3');
    assert.equal(bare!.url, null);
    assert.equal(bare!.seoTitle, '');
    assert.equal(bare!.seoDescription, '');
    assert.equal(bare!.imageAlt, '');
    assert.equal(bare!.updatedAt, null);
    assert.ok(queries.every((q) => q.includes('updatedAt') && q.includes('seo { title description }') && q.includes('altText')));
  });

  it('needs a connected store', async () => {
    const { storeId } = await fixture(false);
    await assert.rejects(listProductFields(storeId), (error: { code?: string }) => error.code === 'SHOPIFY_NOT_CONNECTED');
  });
});

describe('questions and answers from a product’s own facts', () => {
  const clientFor = (node: Record<string, unknown>) => ({ graphql: async () => ({ node: { __typename: 'Product', id: 'gid://shopify/Product/9', title: 'Mug', handle: 'mug', ...node } }) }) as never;

  it('asks only what the record answers', async () => {
    const resource = await readResource(clientFor({
      vendor: 'Clay Co', productType: 'Mugs', options: [{ name: 'Size', values: ['350 ml', '500 ml'] }, { name: 'Title', values: ['Default Title'] }],
      metafields: { nodes: [
        { namespace: 'custom', key: 'material', type: 'single_line_text_field', value: 'Stoneware *glazed*' },
        { namespace: 'custom', key: 'weight', type: 'weight', value: '{"value":420,"unit":"GRAMS"}' },
        { namespace: 'descriptors', key: 'care_guide', type: 'multi_line_text_field', value: '- Dishwasher safe\nNo microwave' },
        { namespace: 'app--123', key: 'material', type: 'single_line_text_field', value: 'App secret' },
        { namespace: 'custom', key: 'warranty', type: 'json', value: '{"a":1}' },
      ] },
    }), 'product', '9');

    const { markup, questions } = resource!.qa!;
    assert.equal(questions, 6);
    assert.deepEqual(markup.match(/^### .*$/gm), [
      '### Which size options are there?', '### What is it made of?', '### How do I care for it?', '### How much does it weigh?',
      '### Which brand is it?', '### What kind of product is it?',
    ]);
    assert.doesNotMatch(markup, /App secret|warranty|Title options/i);
    // The store's own characters are shown as typed, not read as formatting.
    const html = markupToHtml(markup);
    assert.match(html, /<p>Stoneware \*glazed\*<\/p>/);
    assert.match(html, /<p>- Dishwasher safe; No microwave<\/p>/);
    assert.match(html, /<p>420 grams<\/p>/);
    assert.ok(resource!.facts.includes('Material: Stoneware *glazed*'));
  });

  it('offers nothing when the record answers nothing', async () => {
    const resource = await readResource(clientFor({ options: [{ name: 'Title', values: ['Default Title'] }], metafields: { nodes: [] } }), 'product', '9');
    assert.equal(resource!.qa, null);
  });
});
