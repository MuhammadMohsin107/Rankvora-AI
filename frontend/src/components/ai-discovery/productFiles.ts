import type { ProductRecord } from '../../data/productFields.repository';
import { csvFile } from '../../lib/csv';

/** The two files the Product readiness page offers, both made from what was just read from the store. */

export function missingFieldsFile(products: ProductRecord[]): Blob {
  const notes = (product: ProductRecord, level: 'required' | 'recommended') =>
    product.missing.filter((entry) => entry.level === level).map((entry) => entry.note).join('; ');
  return csvFile(
    ['Product', 'Required, missing', 'Recommended, missing', 'Product in Shopify', 'Product page'],
    products.map((product) => [product.title, notes(product, 'required'), notes(product, 'recommended'), product.adminUrl, product.url]),
  );
}

export const DATA_COLUMNS = [
  'id', 'item_group_id', 'title', 'description', 'link', 'image_link', 'additional_image_link', 'availability', 'price',
  'brand', 'gtin', 'sku', 'product_type', 'shopify_category', 'options',
] as const;

function variantLink(url: string | null, variantId: string): string {
  if (!url) return '';
  try {
    const link = new URL(url);
    link.searchParams.set('variant', variantId);
    return link.toString();
  } catch {
    return url;
  }
}

/** One row per variant, the shape product files are usually read in. A value the store lacks stays empty. */
export function productDataFile(products: ProductRecord[], currency: string | null): Blob {
  return csvFile(
    DATA_COLUMNS,
    products.flatMap((product) => product.variants.map((variant) => [
      variant.id,
      product.id,
      variant.title ? `${product.title} - ${variant.title}` : product.title,
      product.description,
      variantLink(product.url, variant.id),
      product.images[0] ?? '',
      product.images.slice(1).join(','),
      variant.available ? 'in_stock' : 'out_of_stock',
      variant.price && currency ? `${Number(variant.price).toFixed(2)} ${currency}` : variant.price ?? '',
      product.vendor,
      variant.gtin,
      variant.sku,
      product.productType,
      product.category,
      variant.options,
    ])),
  );
}
