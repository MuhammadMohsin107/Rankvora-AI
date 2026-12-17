/**
 * ─── Product fields AI shopping relies on ────────────────────────────
 *
 * Reads the store's published products and says, for each, which details a shopping system would
 * need and does not have, and hands back the same details for the merchant to save as a file.
 *
 * Two levels, kept apart:
 *   required     Shopify's stated requirements for a product to be eligible for Shopify Catalog that
 *                can be read here: an image, a price above zero, and not hidden from search engines.
 *   recommended  Details that help a product be matched and described: a description that says
 *                something, a Shopify category, a product type, a brand, a valid barcode and a SKU.
 *
 * Nothing is sent to any channel and nothing in the store is changed. Whether Shopify or an assistant
 * actually lists a product cannot be read, and is not claimed.
 */
import { and, eq, isNull } from 'drizzle-orm';
import { htmlToText, wordCount } from '../audit-engine/checks/shared/html.js';
import { isPublishedProduct } from '../audit-engine/checks/shared/published.js';
import { resolveShopifyClient } from '../audit-engine/store-data/index.js';
import type { ShopifyClient } from '../audit-engine/store-data/shopify-client.js';
import { db } from '../db/client.js';
import { shopifyConnections } from '../db/schema.js';
import { throwShopifyError } from '../lib/shopify-errors.js';
import { ApiError } from '../middleware/error.js';

const PRODUCT_PAGE = 25;
/** Pages per request, so one call stays short. The screen continues from the cursor. */
const MAX_PAGES = 4;
const VARIANT_LIMIT = 50;
const MIN_DESCRIPTION_WORDS = 40;
const MAX_DESCRIPTION = 5000;

const QUERY = `
  query RankvoraProductFields($first: Int!, $after: String) {
    shop { currencyCode }
    products(first: $first, after: $after) {
      pageInfo { hasNextPage endCursor }
      nodes {
        id
        title
        handle
        status
        publishedAt
        updatedAt
        onlineStoreUrl
        seo { title description }
        vendor
        productType
        descriptionHtml
        category { fullName }
        seoHidden: metafield(namespace: "seo", key: "hidden") { value }
        media(first: 10, query: "media_type:IMAGE") { nodes { ... on MediaImage { image { url altText } } } }
        variantsCount { count }
        variants(first: ${VARIANT_LIMIT}) {
          nodes { id title sku barcode price availableForSale selectedOptions { name value } }
        }
      }
    }
  }
`;

interface ProductNode {
  id: string;
  title: string | null;
  handle: string | null;
  status: string | null;
  publishedAt: string | null;
  updatedAt: string | null;
  onlineStoreUrl: string | null;
  seo: { title: string | null; description: string | null } | null;
  vendor: string | null;
  productType: string | null;
  descriptionHtml: string | null;
  category: { fullName: string | null } | null;
  seoHidden: { value: string | null } | null;
  media: { nodes: Array<{ image?: { url: string | null; altText?: string | null } | null }> } | null;
  variantsCount: { count: number } | null;
  variants: { nodes: Array<{ id: string; title: string | null; sku: string | null; barcode: string | null; price: string | null; availableForSale: boolean | null; selectedOptions: Array<{ name: string; value: string }> | null }> } | null;
}

export type FieldLevel = 'required' | 'recommended';
export type ProductField = 'image' | 'price' | 'hidden' | 'description' | 'category' | 'type' | 'brand' | 'barcode' | 'sku';

export interface MissingField {
  field: ProductField;
  level: FieldLevel;
  note: string;
}

export interface ProductVariantRecord {
  id: string;
  title: string;
  sku: string;
  barcode: string;
  /** The barcode when it is a well-formed GTIN, otherwise empty. */
  gtin: string;
  price: string | null;
  available: boolean;
  options: string;
}

export interface ProductRecord {
  id: string;
  title: string;
  /** The address part of the product URL, as Shopify holds it. */
  handle: string;
  /** The storefront address. Null when the product is not on the Online Store channel. */
  url: string | null;
  adminUrl: string;
  vendor: string;
  productType: string;
  category: string;
  /** Plain text, shortened to what shopping files accept. */
  description: string;
  images: string[];
  /** The meta title and description set in Shopify. Empty when none is set. */
  seoTitle: string;
  seoDescription: string;
  /** Alt text of the first image. Empty when it has none. */
  imageAlt: string;
  /** When the product last changed in Shopify. Null if Shopify did not say. */
  updatedAt: string | null;
  variants: ProductVariantRecord[];
  /** True when the product has more variants than one read returns. */
  variantsCut: boolean;
  missing: MissingField[];
}

export interface ProductFieldsPage {
  currency: string | null;
  products: ProductRecord[];
  /** Draft, archived and unpublished products, which no shopper can reach and which are left out. */
  skipped: number;
  nextCursor: string | null;
}

const numericId = (gid: string) => gid.slice(gid.lastIndexOf('/') + 1);

/** A GTIN-8, 12, 13 or 14 whose check digit is right. */
export function isGtin(value: string): boolean {
  if (!/^(\d{8}|\d{12}|\d{13}|\d{14})$/.test(value)) return false;
  const digits = [...value].map(Number);
  const check = digits.pop()!;
  const sum = digits.reverse().reduce((total, digit, index) => total + digit * (index % 2 === 0 ? 3 : 1), 0);
  return (10 - (sum % 10)) % 10 === check;
}

function missingFields(node: ProductNode, record: Omit<ProductRecord, 'missing'>): MissingField[] {
  const missing: MissingField[] = [];
  const add = (field: ProductField, level: FieldLevel, note: string) => missing.push({ field, level, note });
  const total = record.variants.length;

  if (record.images.length === 0) add('image', 'required', 'No image');
  const unpriced = record.variants.filter((variant) => !(Number(variant.price) > 0)).length;
  if (total === 0 || unpriced > 0) add('price', 'required', total === 0 ? 'No variant to price' : `${unpriced} of ${total} variants have no price above zero`);
  if (node.seoHidden?.value && node.seoHidden.value !== '0') add('hidden', 'required', 'Hidden from search engines (seo.hidden)');

  const words = wordCount(node.descriptionHtml ?? '');
  if (words < MIN_DESCRIPTION_WORDS) add('description', 'recommended', words === 0 ? 'No description' : `Description is only ${words} words`);
  if (!record.category) add('category', 'recommended', 'No Shopify product category');
  if (!record.productType) add('type', 'recommended', 'No product type');
  if (!record.vendor) add('brand', 'recommended', 'No vendor (brand)');

  const without = record.variants.filter((variant) => !variant.barcode).length;
  const malformed = record.variants.filter((variant) => variant.barcode && !variant.gtin).length;
  if (without > 0) add('barcode', 'recommended', `${without} of ${total} variants have no barcode`);
  else if (malformed > 0) add('barcode', 'recommended', `${malformed} of ${total} barcodes are not valid GTINs`);
  const noSku = record.variants.filter((variant) => !variant.sku).length;
  if (noSku > 0) add('sku', 'recommended', `${noSku} of ${total} variants have no SKU`);
  return missing;
}

function toRecord(node: ProductNode, shopDomain: string): ProductRecord {
  const id = numericId(node.id);
  const variants = (node.variants?.nodes ?? []).map((variant): ProductVariantRecord => {
    const barcode = variant.barcode?.trim() ?? '';
    return {
      id: numericId(variant.id),
      title: variant.title && variant.title !== 'Default Title' ? variant.title : '',
      sku: variant.sku?.trim() ?? '',
      barcode,
      gtin: isGtin(barcode) ? barcode : '',
      price: variant.price,
      available: Boolean(variant.availableForSale),
      options: (variant.selectedOptions ?? []).filter((option) => option.value !== 'Default Title').map((option) => `${option.name}: ${option.value}`).join('; '),
    };
  });
  const record: Omit<ProductRecord, 'missing'> = {
    id,
    title: node.title ?? '',
    handle: node.handle?.trim() ?? '',
    url: node.onlineStoreUrl,
    adminUrl: `https://${shopDomain}/admin/products/${id}`,
    vendor: node.vendor?.trim() ?? '',
    productType: node.productType?.trim() ?? '',
    category: node.category?.fullName?.trim() ?? '',
    description: htmlToText(node.descriptionHtml ?? '').slice(0, MAX_DESCRIPTION),
    images: (node.media?.nodes ?? []).flatMap((media) => (media.image?.url ? [media.image.url] : [])),
    seoTitle: node.seo?.title?.trim() ?? '',
    seoDescription: node.seo?.description?.trim() ?? '',
    imageAlt: (node.media?.nodes ?? []).find((media) => media.image?.url)?.image?.altText?.trim() ?? '',
    updatedAt: node.updatedAt ?? null,
    variants,
    variantsCut: (node.variantsCount?.count ?? variants.length) > variants.length,
  };
  return { ...record, missing: missingFields(node, record) };
}

export async function listProductFields(storeId: number, after?: string): Promise<ProductFieldsPage> {
  const [connection] = await db
    .select({ shopDomain: shopifyConnections.shopDomain })
    .from(shopifyConnections)
    .where(and(eq(shopifyConnections.storeId, storeId), isNull(shopifyConnections.uninstalledAt)))
    .limit(1);
  if (!connection) throw new ApiError(409, 'Connect your Shopify store first.', 'SHOPIFY_NOT_CONNECTED');

  const products: ProductRecord[] = [];
  let currency: string | null = null;
  let skipped = 0;
  let cursor: string | null = after ?? null;
  try {
    const client: ShopifyClient = await resolveShopifyClient(storeId);
    for (let page = 0; page < MAX_PAGES; page += 1) {
      const data: { shop?: { currencyCode?: string | null }; products?: { pageInfo: { hasNextPage: boolean; endCursor: string | null }; nodes: ProductNode[] } } =
        await client.graphql(QUERY, { first: PRODUCT_PAGE, after: cursor });
      if (!data.products) throw new ApiError(502, 'Shopify did not return a product list.', 'SHOPIFY_UNAVAILABLE');
      currency = data.shop?.currencyCode ?? currency;
      for (const node of data.products.nodes) {
        if (isPublishedProduct({ status: node.status ?? '', publishedAt: node.publishedAt })) products.push(toRecord(node, connection.shopDomain));
        else skipped += 1;
      }
      cursor = data.products.pageInfo.hasNextPage ? data.products.pageInfo.endCursor : null;
      if (!cursor) break;
    }
  } catch (error) {
    return throwShopifyError(error);
  }
  return { currency, products, skipped, nextCursor: cursor };
}
