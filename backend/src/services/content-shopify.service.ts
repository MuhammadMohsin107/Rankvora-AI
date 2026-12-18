import { and, eq, isNull } from 'drizzle-orm';
import { db } from '../db/client.js';
import { shopifyConnections } from '../db/schema.js';
import { ApiError } from '../middleware/error.js';
import { resolveShopifyClient } from '../audit-engine/store-data/index.js';
import { StoreDataError } from '../audit-engine/store-data/types.js';
import { ShopifyClient } from '../audit-engine/store-data/shopify-client.js';
import { titleSearchQuery } from './shopify-media.service.js';
import { getValidAccessToken, markShopifyTokenRejected, renewRejectedAccessToken } from './shopify-oauth.service.js';

/**
 * ─── What the content studio asks Shopify ────────────────────────────
 *
 * Every GraphQL document the studio sends, written against SHOPIFY_API_VERSION (shopify-client.ts)
 * and checked against the Admin API reference for it:
 *
 *   articleCreate(article: ArticleCreateInput!)  needs write_content or write_online_store_pages;
 *                                                `author` and `title` are required.
 *   pageCreate(page: PageCreateInput!)           same scopes. `isPublished` DEFAULTS TO TRUE, so it is
 *                                                always sent, false unless the merchant said otherwise.
 *   productUpdate(product: ProductUpdateInput)   needs write_products.
 *   collectionUpdate(collection: …)              needs write_products (`input:` is deprecated).
 *
 * The app already requests write_content and write_products (shopify-oauth.service.ts).
 */

export type ResourceType = 'product' | 'collection';

export const gidFor = (type: 'Product' | 'Collection' | 'Page' | 'Article', id: string) =>
  id.startsWith('gid://') ? id : `gid://shopify/${type}/${id}`;

export const numericId = (gid: string) => gid.slice(gid.lastIndexOf('/') + 1);

/** A Shopify failure as an error the studio can show. The message never carries a token. */
export function shopifyFailure(error: unknown): never {
  if (error instanceof ApiError) throw error;
  if (error instanceof StoreDataError) {
    switch (error.code) {
      case 'NOT_CONNECTED':
        throw new ApiError(409, 'Connect your Shopify store first.', 'SHOPIFY_NOT_CONNECTED');
      case 'TOKEN_REVOKED':
        throw new ApiError(409, 'Shopify no longer accepts Rankvora AI’s access to this store. Reconnect it on the Integrations page.', 'SHOPIFY_RECONNECT_REQUIRED');
      case 'MISSING_SCOPES':
        throw new ApiError(403, 'Shopify refused: Rankvora AI is missing a permission for this. Reconnect your store to grant it.', 'MISSING_WRITE_SCOPE');
      case 'RATE_LIMITED':
        throw new ApiError(429, 'Shopify is rate-limiting requests from this store. Wait a moment and try again.', 'SHOPIFY_RATE_LIMITED');
      default:
        throw new ApiError(502, 'Shopify could not be reached. Try again shortly.', 'SHOPIFY_UNAVAILABLE');
    }
  }
  throw error;
}

export async function connectionFor(storeId: number) {
  const [connection] = await db
    .select()
    .from(shopifyConnections)
    .where(and(eq(shopifyConnections.storeId, storeId), isNull(shopifyConnections.uninstalledAt)))
    .limit(1);
  return connection ?? null;
}

/** For reading, and for writes that are safe to repeat. */
export async function contentClient(storeId: number): Promise<ShopifyClient> {
  try {
    return await resolveShopifyClient(storeId);
  } catch (error) {
    return shopifyFailure(error);
  }
}

/**
 * For creating a page or an article. NO RETRIES: after a dropped connection or a 5xx, Shopify may
 * already have created it, and sending the same request again would put a second copy on the store.
 */
export async function createOnlyClient(storeId: number): Promise<ShopifyClient> {
  const connection = await connectionFor(storeId);
  if (!connection) throw new ApiError(409, 'Connect your Shopify store first.', 'SHOPIFY_NOT_CONNECTED');
  const accessToken = await getValidAccessToken(connection);
  return new ShopifyClient({
    shopDomain: connection.shopDomain,
    accessToken,
    maxRetries: 0,
    // A 401 is the one failure that is still safe to send again: Shopify refused the request before it
    // ran, so nothing was created. Without this, a token that expired between being read and being used
    // failed the publish and marked a healthy connection as needing the merchant.
    renewToken: (rejected) => renewRejectedAccessToken(connection.id, rejected),
    onRevoked: () => markShopifyTokenRejected(storeId),
  });
}

async function read<T>(client: ShopifyClient, query: string, variables: Record<string, unknown> = {}): Promise<T> {
  try {
    return await client.graphql<T>(query, variables);
  } catch (error) {
    return shopifyFailure(error);
  }
}

// ─── Blogs ───────────────────────────────────────────────────────────

export interface Blog { id: string; title: string; handle: string }

const BLOGS_QUERY = `
  query RankvoraBlogs {
    blogs(first: 50) { nodes { id title handle } }
  }
`;

export async function listBlogs(client: ShopifyClient): Promise<Blog[]> {
  const data = await read<{ blogs?: { nodes?: Blog[] } }>(client, BLOGS_QUERY);
  return data.blogs?.nodes ?? [];
}

// ─── Products and collections ────────────────────────────────────────

export interface ResourceChoice { id: string; title: string; handle: string; status: string | null }

const PRODUCT_SEARCH_QUERY = `
  query RankvoraStudioProducts($query: String) {
    products(first: 20, query: $query) { nodes { id title handle status } }
  }
`;

const COLLECTION_SEARCH_QUERY = `
  query RankvoraStudioCollections($query: String) {
    collections(first: 20, query: $query) { nodes { id title handle } }
  }
`;

export async function searchResources(client: ShopifyClient, type: ResourceType, search: string | undefined): Promise<ResourceChoice[]> {
  const variables = { query: titleSearchQuery(search) };
  const data = await read<Record<string, { nodes?: Array<{ id: string; title: string; handle: string; status?: string }> } | undefined>>(
    client,
    type === 'product' ? PRODUCT_SEARCH_QUERY : COLLECTION_SEARCH_QUERY,
    variables,
  );
  const nodes = (type === 'product' ? data.products : data.collections)?.nodes ?? [];
  return nodes.map((node) => ({ id: numericId(node.id), title: node.title, handle: node.handle, status: node.status ?? null }));
}

export interface StudioResource {
  id: string;
  type: ResourceType;
  title: string;
  handle: string;
  descriptionHtml: string;
  seoTitle: string;
  seoDescription: string;
  /** "Label: value" lines read from the store, for the drafting prompt. */
  facts: string[];
  /** A questions-and-answers section made only from those facts; null when there is nothing to ask. */
  qa: ProductQa | null;
}

const RESOURCE_QUERY = `
  query RankvoraStudioResource($id: ID!) {
    node(id: $id) {
      __typename
      ... on Product { id title handle descriptionHtml productType vendor tags options { name values } seo { title description } metafields(first: 40) { nodes { namespace key type value } } }
      ... on Collection { id title handle descriptionHtml seo { title description } products(first: 20) { nodes { title } } }
    }
  }
`;

interface ResourceNode {
  __typename?: string;
  id?: string;
  title?: string;
  handle?: string;
  descriptionHtml?: string | null;
  productType?: string | null;
  vendor?: string | null;
  tags?: string[] | null;
  options?: Array<{ name?: string | null; values?: string[] | null }> | null;
  seo?: { title?: string | null; description?: string | null } | null;
  products?: { nodes?: Array<{ title?: string | null }> } | null;
  metafields?: { nodes?: Array<{ namespace?: string | null; key?: string | null; type?: string | null; value?: string | null }> } | null;
}

// ─── Facts a product states about itself ─────────────────────────────

/**
 * Metafields a merchant commonly keeps a plain product fact in. Only these namespaces and key words
 * are read: an app's own data is not a fact about the product, and is never shown to shoppers.
 */
const FACT_NAMESPACES = new Set(['custom', 'descriptors', 'facts']);
const FACT_KINDS: Array<{ key: RegExp; label: string; question: string }> = [
  { key: /material|fabric/, label: 'Material', question: 'What is it made of?' },
  { key: /care|washing/, label: 'Care', question: 'How do I care for it?' },
  { key: /dimension|measurement/, label: 'Dimensions', question: 'What are its dimensions?' },
  { key: /(^|_)weight(_|$)/, label: 'Weight', question: 'How much does it weigh?' },
  { key: /warranty|guarantee/, label: 'Warranty', question: 'What warranty does it have?' },
  { key: /compatib/, label: 'Compatibility', question: 'What does it work with?' },
  { key: /origin|made_in/, label: 'Origin', question: 'Where is it from?' },
  { key: /ingredient/, label: 'Ingredients', question: 'What are the ingredients?' },
  { key: /(^|_)usage|how_to_use/, label: 'How to use', question: 'How do I use it?' },
  { key: /whats_included|in_the_box|(^|_)included/, label: 'What is included', question: 'What is included?' },
];

/** A metafield's value in words, or '' when it is not a kind that reads as words. */
function factValue(type: string, raw: string): string {
  const measure = (value: unknown) => {
    const entry = value as { value?: unknown; unit?: unknown };
    return typeof entry?.value === 'number' && typeof entry.unit === 'string' ? `${entry.value} ${entry.unit.toLowerCase().replace(/_/g, ' ')}` : '';
  };
  try {
    if (type === 'single_line_text_field' || type === 'multi_line_text_field') return raw.replace(/\s*\n\s*/g, '; ').trim();
    if (type === 'number_integer' || type === 'number_decimal') return raw.trim();
    if (type === 'dimension' || type === 'weight' || type === 'volume') return measure(JSON.parse(raw));
    if (type === 'list.single_line_text_field') return (JSON.parse(raw) as unknown[]).filter((entry) => typeof entry === 'string').join(', ').trim();
  } catch {
    return '';
  }
  return '';
}

function productFacts(node: ResourceNode): Array<{ label: string; question: string; value: string }> {
  const facts = new Map<string, { label: string; question: string; value: string }>();
  for (const field of node.metafields?.nodes ?? []) {
    if (!FACT_NAMESPACES.has(field.namespace ?? '')) continue;
    const kind = FACT_KINDS.find((entry) => entry.key.test((field.key ?? '').toLowerCase()));
    const value = factValue(field.type ?? '', field.value ?? '').slice(0, 600);
    if (kind && value && !facts.has(kind.label)) facts.set(kind.label, { label: kind.label, question: kind.question, value });
  }
  return FACT_KINDS.flatMap((kind) => facts.get(kind.label) ?? []);
}

export interface ProductQa {
  /** In the studio's text format, ready to add to a description. */
  markup: string;
  questions: number;
}

export const QA_HEADING = '## Questions and answers';

/** Text written so the studio's marks in it are shown as typed. */
const literal = (value: string) => value.replace(/([\\`*_[\]|])/g, '\\$1').replace(/^([->#!])/, '\\$1').replace(/^(\d{1,3})([.)]) /, '$1\\$2 ');

/**
 * Questions a shopper asks, each answered with something the product's own record says: its options,
 * its vendor, its type and the facts kept in its metafields. Nothing is inferred or filled in, and
 * stock and price are left out because they change.
 */
function productQa(node: ResourceNode): ProductQa | null {
  const pairs: Array<[string, string]> = [];
  for (const option of node.options ?? []) {
    const name = option.name?.trim();
    const values = (option.values ?? []).filter((value) => value && value !== 'Default Title');
    if (!name || name === 'Title' || values.length === 0) continue;
    pairs.push([`Which ${name.toLowerCase()} options are there?`, `${values.slice(0, 30).join(', ')}.`]);
  }
  for (const fact of productFacts(node)) pairs.push([fact.question, fact.value]);
  if (node.vendor?.trim()) pairs.push(['Which brand is it?', `${node.vendor.trim()}.`]);
  if (node.productType?.trim()) pairs.push(['What kind of product is it?', `${node.productType.trim()}.`]);
  if (pairs.length === 0) return null;
  return {
    markup: [QA_HEADING, ...pairs.map(([question, answer]) => `### ${literal(question)}\n\n${literal(answer)}`)].join('\n\n'),
    questions: pairs.length,
  };
}

function resourceFacts(node: ResourceNode, type: ResourceType): string[] {
  const facts: string[] = [`${type === 'product' ? 'Product' : 'Collection'} name: ${node.title ?? ''}`];
  if (type === 'product') {
    if (node.productType?.trim()) facts.push(`Product type: ${node.productType.trim()}`);
    if (node.vendor?.trim()) facts.push(`Vendor: ${node.vendor.trim()}`);
    if (node.tags?.length) facts.push(`Tags: ${node.tags.slice(0, 20).join(', ')}`);
    for (const option of node.options ?? []) {
      const values = (option.values ?? []).filter((value) => value && value !== 'Default Title');
      if (option.name && values.length > 0) facts.push(`${option.name} options: ${values.slice(0, 20).join(', ')}`);
    }
    for (const fact of productFacts(node)) facts.push(`${fact.label}: ${fact.value}`);
  } else {
    const titles = (node.products?.nodes ?? []).map((product) => product.title?.trim()).filter(Boolean);
    if (titles.length > 0) facts.push(`Some products in this collection: ${titles.join('; ')}`);
  }
  return facts;
}

/** One product or collection as the store holds it now. Null when it is not there. */
export async function readResource(client: ShopifyClient, type: ResourceType, id: string): Promise<StudioResource | null> {
  const typename = type === 'product' ? 'Product' : 'Collection';
  const data = await read<{ node?: ResourceNode | null }>(client, RESOURCE_QUERY, { id: gidFor(typename, id) });
  const node = data.node;
  if (!node?.id || node.__typename !== typename) return null;
  return {
    id: numericId(node.id),
    type,
    title: node.title ?? '',
    handle: node.handle ?? '',
    descriptionHtml: node.descriptionHtml ?? '',
    seoTitle: node.seo?.title ?? '',
    seoDescription: node.seo?.description ?? '',
    facts: resourceFacts(node, type),
    qa: type === 'product' ? productQa(node) : null,
  };
}

// ─── Facts about the store, for drafting posts and pages ─────────────

const STORE_FACTS_QUERY = `
  query RankvoraStudioStoreFacts {
    products(first: 15, query: "status:active") { nodes { title productType } }
    collections(first: 15) { nodes { title } }
  }
`;

const STORE_POLICIES_QUERY = `
  query RankvoraStudioPolicies {
    shop { shopPolicies { type body } }
  }
`;

export async function readStoreFacts(client: ShopifyClient): Promise<{ products: string[]; collections: string[] }> {
  const data = await read<{
    products?: { nodes?: Array<{ title?: string; productType?: string | null }> };
    collections?: { nodes?: Array<{ title?: string }> };
  }>(client, STORE_FACTS_QUERY);
  return {
    products: (data.products?.nodes ?? []).flatMap((node) => (node.title ? [node.productType ? `${node.title} (${node.productType})` : node.title] : [])),
    collections: (data.collections?.nodes ?? []).flatMap((node) => (node.title ? [node.title] : [])),
  };
}

export async function readStorePolicies(client: ShopifyClient): Promise<Array<{ type: string; body: string }>> {
  const data = await read<{ shop?: { shopPolicies?: Array<{ type?: string; body?: string | null }> } }>(client, STORE_POLICIES_QUERY);
  return (data.shop?.shopPolicies ?? []).flatMap((policy) => (policy.type && policy.body?.trim() ? [{ type: policy.type, body: policy.body }] : []));
}

// ─── Writing ─────────────────────────────────────────────────────────

export const PAGE_CREATE_MUTATION = `
  mutation RankvoraCreatePage($page: PageCreateInput!) {
    pageCreate(page: $page) {
      page { id handle isPublished }
      userErrors { field message }
    }
  }
`;

export const ARTICLE_CREATE_MUTATION = `
  mutation RankvoraCreateArticle($article: ArticleCreateInput!) {
    articleCreate(article: $article) {
      article { id handle isPublished blog { handle } }
      userErrors { field message }
    }
  }
`;

export const PRODUCT_DESCRIPTION_MUTATION = `
  mutation RankvoraUpdateProductDescription($product: ProductUpdateInput!) {
    productUpdate(product: $product) {
      product { id handle }
      userErrors { field message }
    }
  }
`;

export const COLLECTION_DESCRIPTION_MUTATION = `
  mutation RankvoraUpdateCollectionDescription($collection: CollectionUpdateInput!) {
    collectionUpdate(collection: $collection) {
      collection { id handle }
      userErrors { field message }
    }
  }
`;

// ─── Finding what an unanswered create left behind ───────────────────

export interface CreatedResource { id: string; title: string; handle: string; isPublished: boolean; createdAt: string; blog?: { handle?: string | null } | null }

const RECENT_PAGES_QUERY = `
  query RankvoraRecentPages {
    pages(first: 50, reverse: true) { nodes { id title handle isPublished createdAt } }
  }
`;

const RECENT_ARTICLES_QUERY = `
  query RankvoraRecentArticles {
    articles(first: 50, reverse: true) { nodes { id title handle isPublished createdAt blog { handle } } }
  }
`;

/** The newest pages or articles, newest first. */
export async function readRecentlyCreated(client: ShopifyClient, type: 'page' | 'blog'): Promise<CreatedResource[]> {
  const data = await read<{ pages?: { nodes?: CreatedResource[] }; articles?: { nodes?: CreatedResource[] } }>(
    client,
    type === 'page' ? RECENT_PAGES_QUERY : RECENT_ARTICLES_QUERY,
  );
  return (type === 'page' ? data.pages : data.articles)?.nodes ?? [];
}
