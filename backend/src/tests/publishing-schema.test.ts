/**
 * Schema on the storefront: compiling the builder’s templates for the theme, keeping the theme code
 * in step with the compiler, publishing the configuration to Shopify and checking a real page.
 * Shopify and the storefront are played by this file.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, beforeEach, describe, it } from 'node:test';

await import('./helpers/database.js');
const { db } = await import('../db/client.js');
const { shopifyConnections, stores, users } = await import('../db/schema.js');
const { insertReturning } = await import('../db/returning.js');
const { encryptToken } = await import('../lib/crypto.js');
const { compileStorefrontSchema, STOREFRONT_FIELDS, UNSUPPORTED_ON_STOREFRONT } = await import('../schema-engine/storefront-config.js');
const { FIELD_CATALOG } = await import('../schema-engine/fields.js');
const { defaultTemplateFor } = await import('../schema-engine/library.js');
const { saveSchemaTemplate } = await import('../services/schema-template.service.js');
const { checkStorefrontSchema, getSchemaPublishState, publishSchema, readJsonLdBlocks } = await import('../services/schema-publish.service.js');
type SchemaTemplate = import('../schema-engine/types.js').SchemaTemplate;
type ValueSource = import('../schema-engine/types.js').ValueSource;

const field = (fieldPath: string): ValueSource => ({ kind: 'shopify', path: fieldPath });
const template = (type: string, context: SchemaTemplate['context'], properties: Record<string, ValueSource>, enabled = true): SchemaTemplate => ({ type, context, enabled, properties });

// ─── Compiling ───────────────────────────────────────────────────────

describe('compiling templates for the theme', () => {
  it('keeps only switched-on templates and orders them the same way every time', () => {
    const { templates, report } = compileStorefrontSchema([
      template('Product', 'product', { name: field('product.title') }),
      template('Organization', 'shop', { name: field('shop.name') }, false),
      template('CollectionPage', 'collection', { name: field('collection.title') }),
    ]);
    assert.deepEqual(templates.map((t) => t.type), ['CollectionPage', 'Product']);
    assert.equal(report.length, 2);
  });

  it('compiles the library’s default Product, with the visitor’s currency inside the offer', () => {
    const { templates, report } = compileStorefrontSchema([{ ...(defaultTemplateFor('Product', 'product') as SchemaTemplate), enabled: true }]);
    const props = templates[0]!.props;

    assert.deepEqual(props.find((node) => node.k === 'name'), { k: 'name', s: 'product.title' });
    const offer = props.find((node) => node.k === 'offers')!;
    assert.equal(offer.o, 'Offer');
    assert.equal(offer.p!.find((node) => node.k === 'priceCurrency')!.s, 'offer.currency');
    assert.ok(report[0]!.publishes.includes('offers.price'));
    assert.deepEqual([report[0]!.cannot, report[0]!.missingRequired, report[0]!.willOutput], [[], [], true]);
    assert.ok(report[0]!.notes.some((note) => /first one in stock/.test(note)));
  });

  it('names every mapping it cannot print, with the reason', () => {
    const { templates, report } = compileStorefrontSchema([
      template('Product', 'product', {
        dateModified: field('product.updated_at'),
        headline: field('article.title'),
        slogan: { kind: 'static', value: '   ' },
        unknown: field('product.nothing'),
        brand: { kind: 'object', type: 'Brand', properties: { owner: { kind: 'object', type: 'Organization', properties: { founder: { kind: 'object', type: 'Person', properties: { name: field('shop.name') } } } } } },
        offers: { kind: 'object', type: 'Offer', properties: { eligibleRegion: { kind: 'array', items: [field('shop.country')] } } },
        keywords: { kind: 'array', items: [{ kind: 'array', items: [field('product.type')] }] },
      }),
    ]);
    assert.deepEqual(report[0]!.cannot.map((entry) => entry.property).sort(), [
      'brand.owner.founder', 'dateModified', 'headline', 'keywords', 'offers.eligibleRegion', 'slogan', 'unknown',
    ]);
    assert.ok(report[0]!.cannot.every((entry) => entry.reason.length > 10));
    assert.deepEqual([report[0]!.willOutput, templates.length], [false, 0]);
    assert.ok(report[0]!.missingRequired.includes('name'));
  });

  it('carries fixed values, metafields and lists through', () => {
    const { templates, report } = compileStorefrontSchema([
      template('Product', 'product', {
        material: { kind: 'metafield', namespace: 'custom', key: 'material' },
        isFamilyFriendly: { kind: 'static', value: false },
        sameAs: { kind: 'array', items: [{ kind: 'static', value: 'https://a.example.com' }, { kind: 'none' }] },
      }),
    ]);
    assert.deepEqual(templates[0]!.props, [
      { k: 'material', m: { on: 'product', ns: 'custom', key: 'material' } },
      { k: 'isFamilyFriendly', v: false },
      { k: 'sameAs', a: [{ v: 'https://a.example.com' }] },
    ]);
    assert.ok(report[0]!.notes.some((note) => /Metafields/.test(note)));
  });

  it('builds the breadcrumb trail itself, as a field mapping cannot', () => {
    const { templates, report } = compileStorefrontSchema([template('BreadcrumbList', 'product', {})]);
    assert.deepEqual(templates[0]!.props, [{ k: 'itemListElement', b: true }]);
    assert.deepEqual(report[0]!.missingRequired, []);
  });
});

// ─── The theme code ──────────────────────────────────────────────────

const extension = path.resolve(import.meta.dirname, '../../../extensions/rankvora-schema');
const liquid = (file: string) => fs.readFileSync(path.join(extension, file), 'utf8');
const liquidFiles = ['blocks', 'snippets'].flatMap((folder) => fs.readdirSync(path.join(extension, folder)).map((name) => `${folder}/${name}`));

describe('the theme app extension', () => {
  it('handles exactly the fields the compiler can send it', () => {
    const handled = [...liquid('snippets/rankvora-value.liquid').matchAll(/when '([a-z]+\.[a-z_]+)'/g)].map((match) => match[1]!);
    assert.deepEqual([...handled].sort(), [...STOREFRONT_FIELDS].sort());
  });

  it('leaves no field of the builder unaccounted for', () => {
    for (const entry of FIELD_CATALOG) {
      assert.ok(STOREFRONT_FIELDS.includes(entry.path) || entry.path in UNSUPPORTED_ON_STOREFRONT, entry.path);
    }
  });

  it('escapes "<" in every piece of merchant text it prints, so it cannot close the script', () => {
    // Values that are not merchant free text: validated type names, and addresses Shopify builds.
    const fixed = /^(template\.type|node\.o|request\.origin|crumb_url|source)$/;
    let checked = 0;
    for (const file of liquidFiles) {
      for (const match of liquid(file).matchAll(/([\w.]+)\s*\|\s*json\b(\s*\|\s*replace: '<', '\\u003c')?/g)) {
        checked += 1;
        assert.ok(match[2] || fixed.test(match[1]!), `${file}: ${match[0]} is not escaped`);
      }
    }
    assert.ok(checked > 10);
  });

  it('is an app embed in the head, under the handle the deep link uses', () => {
    const block = liquid('blocks/rankvora-schema.liquid');
    const schema = JSON.parse(/\{% schema %\}([\s\S]*?)\{% endschema %\}/.exec(block)![1]!) as { name: string; target: string };
    assert.equal(schema.target, 'head');
    assert.ok(schema.name.length <= 25, 'Shopify limits a block name to 25 characters');
    assert.match(block, /app\.metafields\.rankvora\.schema\.value/);
    assert.match(liquid('shopify.extension.toml'), /type = "theme"/);
  });
});

// ─── Publishing and checking ─────────────────────────────────────────

let operations: Array<{ name: string; variables: any }>;
let pages: Map<string, { body: string; status?: number; location?: string; type?: string }>;
let userErrors: Array<{ message: string }>;
let identityDomain = '';

const realFetch = globalThis.fetch;
const answer = (data: unknown) => new Response(JSON.stringify({ data }), { status: 200, headers: { 'Content-Type': 'application/json' } });

globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = String(input instanceof Request ? input.url : input);
  if (url.includes('.myshopify.com/admin/api/')) {
    const { query, variables } = JSON.parse(String(init?.body)) as { query: string; variables: any };
    const name = /(?:query|mutation)\s+(\w+)/.exec(query)![1]!;
    operations.push({ name, variables });
    if (name === 'ScoreloShopIdentity') {
      return answer({ shop: { id: 'gid://shopify/Shop/1', name: 'Mugs', contactEmail: null, myshopifyDomain: 'mugs.myshopify.com', currencyCode: 'GBP', ianaTimezone: 'UTC', plan: null, billingAddress: null, primaryDomain: { url: identityDomain, host: new URL(identityDomain).host } } });
    }
    if (name === 'RankvoraAppInstallation') return answer({ currentAppInstallation: { id: 'gid://shopify/AppInstallation/7' } });
    if (name === 'RankvoraPublishSchema') {
      return answer({ metafieldsSet: userErrors.length ? { metafields: [], userErrors } : { metafields: [{ id: 'gid://shopify/Metafield/1' }], userErrors: [] } });
    }
    throw new Error(`Unexpected query: ${name}`);
  }
  const page = pages.get(url);
  if (!page) throw new Error(`No test may call ${url}`);
  return new Response(page.location ? null : page.body, {
    status: page.status ?? (page.location ? 302 : 200),
    headers: { 'Content-Type': page.type ?? 'text/html', ...(page.location ? { Location: page.location } : {}) },
  });
}) as typeof fetch;
after(() => { globalThis.fetch = realFetch; });
beforeEach(() => {
  operations = [];
  pages = new Map();
  userErrors = [];
});

let counter = 0;

async function fixture(options: { connected?: boolean; product?: boolean } = {}) {
  counter += 1;
  const origin = `https://schema${counter}.example.com`;
  identityDomain = origin;
  const user = await insertReturning(users, { fullName: 'Test', email: `schema${counter}@example.com` });
  const store = await insertReturning(stores, {
    ownerId: user.id, workspaceName: 'W', name: 'Mugs', url: origin, platform: 'Shopify', industry: 'x', country: 'PK', timezone: 'UTC', currency: 'PKR',
  });
  if (options.connected !== false) {
    await db.insert(shopifyConnections).values({ storeId: store.id, shopDomain: `schema-${counter}.myshopify.com`, accessTokenEncrypted: encryptToken('token'), scope: 'read_products' });
  }
  const enable = (name = 'name') => saveSchemaTemplate(user.id, 'Product', 'product', { enabled: true, properties: { name: { kind: 'shopify', path: 'product.title' }, ...(name === 'name' ? {} : { [name]: { kind: 'static', value: 'x' } }) } }, store.id);
  if (options.product !== false) await enable();
  return { userId: user.id, storeId: store.id, origin, enable };
}

const writes = () => operations.filter((op) => op.name === 'RankvoraPublishSchema');
const ours = (type: string) => `<script type="application/ld+json" data-rankvora="${type}">{"@context":"https://schema.org","@type":"${type}","name":"Mug"}</script>`;
const theirs = (data: object) => `<script type="application/ld+json">${JSON.stringify(data)}</script>`;
const html = (...scripts: string[]) => ({ body: `<!doctype html><html><head>${scripts.join('')}</head><body></body></html>` });

describe('publishing the configuration', () => {
  it('needs a connected store and at least one type', async () => {
    const unconnected = await fixture({ connected: false });
    await assert.rejects(publishSchema(unconnected.userId, unconnected.storeId), { code: 'SHOPIFY_NOT_CONNECTED' });

    const empty = await fixture({ product: false });
    await assert.rejects(publishSchema(empty.userId, empty.storeId), { code: 'SCHEMA_NOTHING_ENABLED' });
    assert.equal(writes().length, 0);
  });

  it('writes an app-data metafield on this installation, then notices later edits', async () => {
    const { userId, storeId, enable } = await fixture();
    assert.equal((await getSchemaPublishState(userId, storeId)).state, 'never');

    const state = await publishSchema(userId, storeId);

    const [metafield] = writes()[0]!.variables.metafields;
    assert.deepEqual([metafield.ownerId, metafield.namespace, metafield.key, metafield.type], ['gid://shopify/AppInstallation/7', 'rankvora', 'schema', 'json']);
    assert.deepEqual(JSON.parse(metafield.value), { v: 1, templates: [{ type: 'Product', context: 'product', props: [{ k: 'name', s: 'product.title' }] }] });
    assert.deepEqual([state.state, state.publishedTypes], ['published', [{ type: 'Product', context: 'product' }]]);
    assert.match(state.themeEditorUrl!, /\.myshopify\.com\/admin\/themes\/current\/editor\?context=apps&activateAppId=test-client-id\/rankvora-schema$/);

    await enable('color');
    assert.equal((await getSchemaPublishState(userId, storeId)).state, 'changed');
  });

  it('does not record a publish that Shopify refused', async () => {
    const { userId, storeId } = await fixture();
    userErrors = [{ message: 'Value is invalid JSON' }];
    await assert.rejects(publishSchema(userId, storeId), { code: 'SCHEMA_PUBLISH_FAILED', message: /Value is invalid JSON/ });
    assert.equal((await getSchemaPublishState(userId, storeId)).state, 'never');
  });

  it('removes the markup by publishing an empty configuration', async () => {
    const { userId, storeId } = await fixture();
    await publishSchema(userId, storeId);

    const state = await publishSchema(userId, storeId, { remove: true });

    assert.deepEqual(JSON.parse(writes()[1]!.variables.metafields[0].value), { v: 1, templates: [] });
    assert.deepEqual(state.publishedTypes, []);
  });
});

describe('reading the JSON-LD on a page', () => {
  it('tells Rankvora’s scripts from everyone else’s and reads @graph and type lists', () => {
    const blocks = readJsonLdBlocks(
      `<!-- ${ours('Hidden')} -->${ours('Product')}${theirs({ '@graph': [{ '@type': ['Organization', 'Store'] }, { '@type': 'WebSite' }] })}<script>var x = 1;</script><script type="application/ld+json">{broken</script>`,
    );
    assert.deepEqual(blocks.map((block) => [block.source, block.types, block.parseError !== null]), [
      ['rankvora', ['Product'], false],
      ['other', ['Organization', 'Store', 'WebSite'], false],
      ['other', [], true],
    ]);
  });
});

describe('checking the storefront', () => {
  it('finds a product page in the sitemap, and warns when the theme describes the product too', async () => {
    const { userId, storeId, origin } = await fixture();
    await publishSchema(userId, storeId);
    pages.set(`${origin}/sitemap.xml`, { body: `<urlset><url><loc>${origin}/pages/about</loc></url><url><loc>${origin}/products/mug</loc></url></urlset>`, type: 'application/xml' });
    pages.set(`${origin}/products/mug`, html(ours('Product'), theirs({ '@type': 'ProductGroup' }), theirs({ '@type': 'WebSite' })));

    const check = await checkStorefrontSchema(storeId, {});

    assert.deepEqual([check.url, check.context, check.status], [`${origin}/products/mug`, 'product', 'ok']);
    assert.deepEqual([check.expected, check.missing], [['Product'], []]);
    assert.deepEqual(check.duplicates, [{ rankvora: ['Product'], other: ['ProductGroup'] }]);
    assert.match(check.summary, /Product is on the page/);
  });

  it('says the embed is missing when the published type is not there', async () => {
    const { userId, storeId, origin } = await fixture();
    await publishSchema(userId, storeId);
    pages.set(`${origin}/products/mug`, html(theirs({ '@type': 'Product' })));

    const check = await checkStorefrontSchema(storeId, { path: '/products/mug' });

    assert.deepEqual([check.missing, check.duplicates], [['Product'], []]);
    assert.match(check.summary, /app embed is switched on/);
  });

  it('does not blame the embed before anything was published', async () => {
    const { storeId, origin } = await fixture();
    pages.set(`${origin}/`, html());
    const check = await checkStorefrontSchema(storeId, { context: 'shop' });
    assert.deepEqual([check.context, check.expected], ['shop', []]);
    assert.match(check.summary, /Nothing has been published/);
  });

  it('reports a password page and a failing page for what they are', async () => {
    const { storeId, origin } = await fixture();
    pages.set(`${origin}/products/mug`, { body: '', location: '/password' });
    pages.set(`${origin}/password`, html());
    const gated = await checkStorefrontSchema(storeId, { path: '/products/mug' });
    assert.deepEqual([gated.status, gated.blocks, gated.missing], ['password', [], []]);

    pages.set(`${origin}/products/mug`, { body: '', status: 500 });
    const broken = await checkStorefrontSchema(storeId, { path: '/products/mug' });
    assert.deepEqual([broken.status, broken.httpStatus], ['unreadable', 500]);
  });

  it('only requests pages on the store', async () => {
    const { storeId } = await fixture();
    for (const address of ['https://elsewhere.example.com/products/mug', '//elsewhere.example.com/x']) {
      await assert.rejects(checkStorefrontSchema(storeId, { path: address }), (error: { code?: string }) => error.code?.startsWith('SCHEMA_CHECK_URL') === true);
    }
  });
});

// ─── Over HTTP ───────────────────────────────────────────────────────

describe('/api/publishing', () => {
  it('needs a sign-in, validates what it is sent and keeps to the caller’s store', async () => {
    const jwt = (await import('jsonwebtoken')).default;
    const { env } = await import('../config/env.js');
    await fixture();
    const domain = `schema-${counter}.myshopify.com`;
    const other = await fixture();
    const now = Math.floor(Date.now() / 1000);
    const idToken = jwt.sign(
      { iss: `https://${domain}/admin`, dest: `https://${domain}`, aud: env.shopifyApiKey, sub: '1', exp: now + 60, nbf: now - 5, iat: now - 5, jti: 'publishing' },
      env.shopifyApiSecret!,
      { algorithm: 'HS256' },
    );
    const headers = { Authorization: `Bearer ${idToken}`, 'Content-Type': 'application/json' };
    const { app } = await import('../app.js');
    const server = app.listen(0, '127.0.0.1');
    await new Promise<void>((resolve) => server.once('listening', resolve));
    try {
      const base = `http://127.0.0.1:${(server.address() as { port: number }).port}/api/publishing`;
      const call = (route: string, method = 'GET', body?: unknown) =>
        realFetch(`${base}${route}`, { method, headers, ...(body ? { body: JSON.stringify(body) } : {}) });
      const dataOf = async (response: Response) => ((await response.json()) as { data: any }).data;

      assert.equal((await realFetch(`${base}/indexnow`)).status, 401);
      assert.equal((await call(`/indexnow?storeId=${other.storeId}`)).status, 404);

      const overview = await dataOf(await call('/indexnow'));
      assert.deepEqual([overview.key, overview.settings.autoSubmit, overview.log, overview.waiting], [null, false, [], false]);
      assert.equal((await dataOf(await call('/indexnow/settings', 'PUT', { autoSubmit: true }))).autoSubmit, true);
      assert.equal((await call('/indexnow/settings', 'PUT', { autoSubmit: 'yes' })).status, 400);
      assert.equal((await call('/indexnow/submit', 'POST', { mode: 'everything' })).status, 400);
      assert.equal((await call('/indexnow/submit', 'POST', { mode: 'selected', urls: [] })).status, 400);
      const noKey = await call('/indexnow/submit', 'POST', { mode: 'all' });
      assert.equal(noKey.status, 409);
      assert.equal(((await noKey.json()) as { code: string }).code, 'INDEXNOW_NO_KEY');

      assert.equal((await dataOf(await call('/schema'))).state, 'never');
      // With no body at all, as the page sends it.
      assert.equal((await dataOf(await call('/schema/publish', 'POST'))).state, 'published');
      assert.equal((await call('/schema/publish', 'POST', { remove: 'yes' })).status, 400);
      assert.equal((await call('/schema/check', 'POST', { context: 'cart' })).status, 400);
    } finally {
      server.close();
    }
  });
});
