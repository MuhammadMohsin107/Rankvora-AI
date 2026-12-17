import { api } from '../lib/api';

/** Published products and the shopping details each one lacks (backend services/product-fields.service.ts). */

export type FieldLevel = 'required' | 'recommended';
export type ProductField = 'image' | 'price' | 'hidden' | 'description' | 'category' | 'type' | 'brand' | 'barcode' | 'sku';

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
  description: string;
  images: string[];
  /** The meta title and description set in Shopify. Empty when none is set. */
  seoTitle: string;
  seoDescription: string;
  /** Alt text of the first image. Empty when it has none. */
  imageAlt: string;
  /** When the product last changed in Shopify. */
  updatedAt: string | null;
  variants: Array<{ id: string; title: string; sku: string; barcode: string; gtin: string; price: string | null; available: boolean; options: string }>;
  variantsCut: boolean;
  missing: Array<{ field: ProductField; level: FieldLevel; note: string }>;
}

export interface ProductFieldsPage {
  currency: string | null;
  products: ProductRecord[];
  skipped: number;
  nextCursor: string | null;
}

export const fetchProductFields = (cursor: string | null) =>
  api.get<ProductFieldsPage>(`/ai-discovery/product-fields${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ''}`);
