import { createHash } from 'node:crypto';
import { env } from '../config/env.js';
import { ApiError } from '../middleware/error.js';
import { resolveShopifyClient } from '../audit-engine/store-data/index.js';
import { extractJsonLd, attr } from '../audit-engine/storefront/html-parser.js';
import { compileStorefrontSchema, type TemplateReport } from '../schema-engine/storefront-config.js';
import type { SchemaContextKind, SchemaTemplate } from '../schema-engine/types.js';
import { listSchemaTemplates } from './schema-template.service.js';
import { readDocument, writeDocument } from './store-document.service.js';
import { connectedShopDomain, fetchPublic, readSitemap, resolveStorefront, type Storefront } from './storefront-publishing.js';

/**
 * ─── Schema on the storefront ────────────────────────────────────────
 * Publishes the enabled schema templates to an app-data metafield on this installation, which the
 * theme app extension (extensions/rankvora-schema) reads and prints. Writing an app-owned metafield
 * needs no extra permission.
 *
 * Publishing the configuration is only half of it: the merchant also needs the extension deployed
 * (`shopify app deploy`, once, by whoever runs this app) and the app embed switched on in their
 * theme. Neither can be read from here, so "published" means the configuration was saved to Shopify,
 * and the storefront check is what shows whether the markup is on a page.
 */

export const METAFIELD_NAMESPACE = 'rankvora';
export const METAFIELD_KEY = 'schema';
/** The block's file name in extensions/rankvora-schema/blocks. */
export const APP_EMBED_HANDLE = 'rankvora-schema';
/** Shopify refuses a larger JSON metafield value. */
const MAX_CONFIG_BYTES = 100_000;

const PUBLISH_DOCUMENT = 'schema-publish';

interface PublishRecord {
  publishedAt: string;
  hash: string;
  types: Array<{ type: string; context: SchemaContextKind }>;
}

export interface SchemaPublishState {
  connected: boolean;
  /** 'never' until something was published; 'changed' when the saved templates differ from what is live. */
  state: 'never' | 'published' | 'changed';
  publishedAt: string | null;
  /** The types in the published configuration. */
  publishedTypes: PublishRecord['types'];
  /** What each switched-on template will and will not print. */
  report: TemplateReport[];
  /** Opens the theme editor with the app embed ready to switch on. Null without a connected shop. */
  themeEditorUrl: string | null;
}

const hashOf = (config: unknown) => createHash('sha256').update(JSON.stringify(config)).digest('hex');

function themeEditorUrl(shopDomain: string | null): string | null {
  if (!shopDomain || !env.shopifyApiKey) return null;
  return `https://${shopDomain}/admin/themes/current/editor?context=apps&activateAppId=${env.shopifyApiKey}/${APP_EMBED_HANDLE}`;
}

async function compiledFor(userId: number, storeId: number) {
  const templates: SchemaTemplate[] = await listSchemaTemplates(userId, storeId);
  return compileStorefrontSchema(templates);
}

export async function getSchemaPublishState(userId: number, storeId: number): Promise<SchemaPublishState> {
  const [{ templates, report }, record, shopDomain] = await Promise.all([
    compiledFor(userId, storeId),
    readDocument<PublishRecord>(storeId, PUBLISH_DOCUMENT),
    connectedShopDomain(storeId),
  ]);
  return {
    connected: shopDomain !== null,
    state: !record ? 'never' : record.hash === hashOf(templates) ? 'published' : 'changed',
    publishedAt: record?.publishedAt ?? null,
    publishedTypes: record?.types ?? [],
    report,
    themeEditorUrl: themeEditorUrl(shopDomain),
  };
}

const INSTALLATION_QUERY = `
  query RankvoraAppInstallation {
    currentAppInstallation { id }
  }
`;

const SET_METAFIELD_MUTATION = `
  mutation RankvoraPublishSchema($metafields: [MetafieldsSetInput!]!) {
    metafieldsSet(metafields: $metafields) {
      metafields { id namespace key updatedAt }
      userErrors { field message code }
    }
  }
`;

/**
 * Writes the configuration to Shopify. `remove` publishes an empty one, which takes every
 * Rankvora AI script off the storefront.
 */
export async function publishSchema(userId: number, storeId: number, options: { remove?: boolean } = {}): Promise<SchemaPublishState> {
  const shopDomain = await connectedShopDomain(storeId);
  if (!shopDomain) throw new ApiError(409, 'Connect your Shopify store before publishing.', 'SHOPIFY_NOT_CONNECTED');

  const compiled = options.remove ? [] : (await compiledFor(userId, storeId)).templates;
  if (!options.remove && compiled.length === 0) {
    throw new ApiError(409, 'There is nothing to publish: switch on at least one schema type that has a mapped property.', 'SCHEMA_NOTHING_ENABLED');
  }

  const value = JSON.stringify({ v: 1, templates: compiled });
  if (Buffer.byteLength(value, 'utf8') > MAX_CONFIG_BYTES) {
    throw new ApiError(413, 'These templates are too large to publish. Shorten the fixed values and try again.', 'SCHEMA_CONFIG_TOO_LARGE');
  }

  const client = await resolveShopifyClient(storeId);
  const installation = await client.graphql<{ currentAppInstallation: { id: string } | null }>(INSTALLATION_QUERY);
  const ownerId = installation.currentAppInstallation?.id;
  if (!ownerId) throw new ApiError(502, 'Shopify did not say which app installation this is, so nothing was published.', 'SCHEMA_PUBLISH_FAILED');

  const result = await client.graphql<{
    metafieldsSet: { metafields: Array<{ id: string }> | null; userErrors: Array<{ message: string }> } | null;
  }>(SET_METAFIELD_MUTATION, {
    metafields: [{ ownerId, namespace: METAFIELD_NAMESPACE, key: METAFIELD_KEY, type: 'json', value }],
  });
  const errors = result.metafieldsSet?.userErrors ?? [];
  if (errors.length > 0 || !result.metafieldsSet?.metafields?.length) {
    const reason = errors.map((error) => error.message).join(' ') || 'Shopify did not confirm the save.';
    throw new ApiError(502, `Shopify did not save the configuration: ${reason}`, 'SCHEMA_PUBLISH_FAILED');
  }

  if (options.remove) {
    await writeDocument(storeId, PUBLISH_DOCUMENT, { publishedAt: new Date().toISOString(), hash: hashOf([]), types: [] });
  } else {
    await writeDocument(storeId, PUBLISH_DOCUMENT, {
      publishedAt: new Date().toISOString(),
      hash: hashOf(compiled),
      types: compiled.map(({ type, context }) => ({ type, context })),
    });
  }
  return getSchemaPublishState(userId, storeId);
}

// ─── Checking the storefront ─────────────────────────────────────────

export interface JsonLdBlock {
  /** Printed by the Rankvora AI app embed, or by the theme or another app. */
  source: 'rankvora' | 'other';
  /** Top-level @type values. */
  types: string[];
  parseError: string | null;
}

export interface StorefrontSchemaCheck {
  checkedAt: string;
  url: string;
  context: SchemaContextKind;
  status: 'ok' | 'password' | 'unreadable';
  httpStatus: number | null;
  blocks: JsonLdBlock[];
  /** Types published for this kind of page. */
  expected: string[];
  /** Expected types that no Rankvora AI script on the page carries. */
  missing: string[];
  /** The same kind of thing described both by Rankvora AI and by someone else. */
  duplicates: Array<{ rankvora: string[]; other: string[] }>;
  summary: string;
}

/** Types that describe the same thing, so two of them on one page are two descriptions of it. */
const TYPE_FAMILIES = [
  ['Product', 'ProductGroup', 'IndividualProduct'],
  ['Organization', 'OnlineStore', 'LocalBusiness', 'Store'],
  ['Article', 'BlogPosting', 'NewsArticle', 'TechArticle'],
  ['WebPage', 'AboutPage', 'ContactPage', 'CollectionPage'],
];

const familyOf = (type: string) => TYPE_FAMILIES.find((family) => family.includes(type))?.[0] ?? type;

function topTypes(data: unknown): string[] {
  if (Array.isArray(data)) return data.flatMap(topTypes);
  if (!data || typeof data !== 'object') return [];
  const node = data as Record<string, unknown>;
  if (Array.isArray(node['@graph'])) return topTypes(node['@graph']);
  const type = node['@type'];
  return (Array.isArray(type) ? type : [type]).filter((value): value is string => typeof value === 'string');
}

export function readJsonLdBlocks(html: string): JsonLdBlock[] {
  const blocks: JsonLdBlock[] = [];
  for (const match of html.replace(/<!--[\s\S]*?-->/g, ' ').matchAll(/<script\b[^>]*>[\s\S]*?<\/script>/gi)) {
    const openingTag = /^<script\b[^>]*>/i.exec(match[0])?.[0] ?? '';
    const [parsed] = extractJsonLd(match[0]);
    if (!parsed) continue;
    blocks.push({
      source: attr(openingTag, 'data-rankvora') === null ? 'other' : 'rankvora',
      types: topTypes(parsed.data),
      parseError: parsed.parseError,
    });
  }
  return blocks;
}

function findDuplicates(blocks: JsonLdBlock[]): StorefrontSchemaCheck['duplicates'] {
  const families = new Map<string, { rankvora: string[]; other: string[] }>();
  for (const block of blocks) {
    for (const type of block.types) {
      const entry = families.get(familyOf(type)) ?? { rankvora: [], other: [] };
      entry[block.source].push(type);
      families.set(familyOf(type), entry);
    }
  }
  return [...families.values()].filter((entry) => entry.rankvora.length > 0 && entry.other.length > 0);
}

const CONTEXT_PATHS: Record<Exclude<SchemaContextKind, 'shop'>, RegExp> = {
  product: /^\/products\/[^/]+$/,
  collection: /^\/collections\/[^/]+$/,
  page: /^\/pages\/[^/]+$/,
  article: /^\/blogs\/[^/]+\/[^/]+$/,
};

/** One real address of the kind of page asked for. */
async function samplePage(storefront: Storefront, context: SchemaContextKind): Promise<string> {
  if (context === 'shop') return `${storefront.origin}/`;
  const { urls } = await readSitemap(storefront);
  const found = urls.find((entry) => CONTEXT_PATHS[context].test(new URL(entry.url).pathname));
  if (!found) {
    throw new ApiError(404, `Your sitemap lists no ${context} page to check. Enter the address of one.`, 'SCHEMA_CHECK_NO_PAGE');
  }
  return found.url;
}

function pageAddress(storefront: Storefront, path: string): string {
  let url: URL;
  try {
    url = path.startsWith('/') && !path.startsWith('//') ? new URL(path, storefront.origin) : new URL(path);
  } catch {
    throw new ApiError(400, 'Enter a path such as /products/name, or a full address on your store.', 'SCHEMA_CHECK_URL_INVALID');
  }
  if (url.host !== storefront.host) {
    throw new ApiError(400, `Only pages on ${storefront.host} can be checked.`, 'SCHEMA_CHECK_URL_NOT_ON_STORE');
  }
  url.protocol = 'https:';
  return url.toString();
}

function contextOfPath(pathname: string): SchemaContextKind | null {
  if (pathname === '/') return 'shop';
  // A locale prefix (/fr/products/x) and a product opened from a collection both still end the same way.
  if (/\/products\/[^/]+$/.test(pathname)) return 'product';
  if (/\/collections\/[^/]+$/.test(pathname)) return 'collection';
  if (/\/pages\/[^/]+$/.test(pathname)) return 'page';
  if (/\/blogs\/[^/]+\/(?!tagged$)[^/]+$/.test(pathname)) return 'article';
  return null;
}

function summarise(check: Omit<StorefrontSchemaCheck, 'summary'>, everPublished: boolean): string {
  const ours = check.blocks.filter((block) => block.source === 'rankvora');
  if (!everPublished) {
    return 'Nothing has been published from Rankvora AI yet. The markup listed here comes from your theme or other apps.';
  }
  if (check.expected.length === 0) {
    return ours.length > 0
      ? 'Rankvora AI markup is still on this page although none is published for this kind of page. The page may be cached; check again in a few minutes.'
      : `No Rankvora AI type is published for this kind of page (${check.context}).`;
  }
  if (ours.length === 0) {
    return 'No Rankvora AI markup is on this page. Check that the app has been deployed and the app embed is switched on in your published theme, then check again.';
  }
  if (check.missing.length > 0) {
    return `The app embed is working, but ${check.missing.join(', ')} printed nothing here: every mapped field is probably empty for this page.`;
  }
  return `${check.expected.join(', ')} ${check.expected.length === 1 ? 'is' : 'are'} on the page.`;
}

/** Fetches a real page and reports the JSON-LD on it. */
export async function checkStorefrontSchema(
  storeId: number,
  request: { path?: string; context?: SchemaContextKind },
): Promise<StorefrontSchemaCheck> {
  const storefront = await resolveStorefront(storeId);
  const record = await readDocument<PublishRecord>(storeId, PUBLISH_DOCUMENT);

  const url = request.path
    ? pageAddress(storefront, request.path.trim())
    : await samplePage(storefront, request.context ?? record?.types[0]?.context ?? 'product');
  const context = contextOfPath(new URL(url).pathname) ?? request.context ?? 'shop';

  const response = await fetchPublic(url, { accept: 'text/html' });
  const status: StorefrontSchemaCheck['status'] = response.passwordGated
    ? 'password'
    : response.error || response.status !== 200 ? 'unreadable' : 'ok';

  const blocks = status === 'ok' ? readJsonLdBlocks(response.body) : [];
  const expected = (record?.types ?? []).filter((entry) => entry.context === context).map((entry) => entry.type);
  const printed = new Set(blocks.filter((block) => block.source === 'rankvora').flatMap((block) => block.types));
  const check = {
    checkedAt: new Date().toISOString(),
    url,
    context,
    status,
    httpStatus: response.status || null,
    blocks,
    expected,
    missing: status === 'ok' ? expected.filter((type) => !printed.has(type)) : [],
    duplicates: findDuplicates(blocks),
  };

  const summary = status === 'password'
    ? 'Your storefront is password protected, so the page could not be read. Remove the password under Online Store → Preferences in Shopify.'
    : status === 'unreadable'
      ? `The page could not be read: ${response.error ?? `it answered HTTP ${response.status}`}.`
      : summarise(check, (record?.types.length ?? 0) > 0);

  return { ...check, summary };
}
