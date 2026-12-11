/**
 * ─── What a writable field holds in the store right now ───
 *
 * The audit's record of a value is not the field's value: for a title it is the title the page
 * rendered with, which falls back to the product's own name when no SEO title is set, and any of
 * them may be days old. Undo writes the previous value back, and may only do so while the store
 * still holds what Rankvora AI wrote — so both are read from the field itself.
 *
 * The same fields fix-apply.service.ts writes: `seo { title description }` on products and
 * collections, the `global` title_tag / description_tag metafields on pages and articles, and the
 * alt text of a product image.
 */
import type { ShopifyClient } from '../audit-engine/store-data/shopify-client.js';
import { parseProductImageId } from '../lib/ai/fix-policy.js';

export interface FieldTarget {
  resourceType: string;
  resourceId: string;
  field: string;
}

export function fieldTargetKey(target: FieldTarget): string {
  return `${target.resourceType}:${target.resourceId}:${target.field}`;
}

const GID_TYPE: Record<string, string> = { product: 'Product', collection: 'Collection', page: 'Page', article: 'Article' };

/** The gid of the node that holds the field, or null when the stored id cannot be one. */
function nodeGid({ resourceType, resourceId }: FieldTarget): string | null {
  if (resourceType === 'productImage') {
    const ids = parseProductImageId(resourceId);
    return ids ? `gid://shopify/MediaImage/${ids.mediaId}` : null;
  }
  const type = GID_TYPE[resourceType];
  const raw = resourceId.trim();
  if (!type || !raw) return null;
  return raw.startsWith('gid://') ? raw : `gid://shopify/${type}/${raw}`;
}

const VALUES_QUERY = `
  query RankvoraFieldValues($ids: [ID!]!) {
    nodes(ids: $ids) {
      ... on Product { id seo { title description } }
      ... on Collection { id seo { title description } }
      ... on Page { id titleTag: metafield(namespace: "global", key: "title_tag") { value } descriptionTag: metafield(namespace: "global", key: "description_tag") { value } }
      ... on Article { id titleTag: metafield(namespace: "global", key: "title_tag") { value } descriptionTag: metafield(namespace: "global", key: "description_tag") { value } }
      ... on MediaImage { id alt }
    }
  }
`;

interface ValueNode {
  seo?: { title?: string | null; description?: string | null } | null;
  titleTag?: { value?: string | null } | null;
  descriptionTag?: { value?: string | null } | null;
  alt?: string | null;
}

/** The field's content on a node Shopify returned: '' when it is empty, undefined when the node cannot answer. */
function valueOn(node: ValueNode, target: FieldTarget): string | undefined {
  if (target.field === 'image.alt') return node.alt === undefined ? undefined : node.alt ?? '';
  if (target.field !== 'seo.title' && target.field !== 'seo.description') return undefined;
  const title = target.field === 'seo.title';
  if (target.resourceType === 'product' || target.resourceType === 'collection') {
    if (!node.seo) return undefined;
    return (title ? node.seo.title : node.seo.description) ?? '';
  }
  const metafield = title ? node.titleTag : node.descriptionTag;
  return metafield === undefined ? undefined : metafield?.value ?? '';
}

/** Nodes asked for in one request, which keeps its calculated cost inside Shopify's per-query limit. */
const READ_CHUNK = 50;

/**
 * Reads what each target holds, keyed by `fieldTargetKey`. A resource Shopify no longer has is left
 * out. Throws when Shopify cannot be asked at all.
 */
export async function readFieldValues(client: ShopifyClient, targets: readonly FieldTarget[]): Promise<Map<string, string>> {
  const byGid = new Map<string, FieldTarget[]>();
  for (const target of targets) {
    const gid = nodeGid(target);
    if (gid) byGid.set(gid, [...(byGid.get(gid) ?? []), target]);
  }

  const values = new Map<string, string>();
  const gids = [...byGid.keys()];
  for (let start = 0; start < gids.length; start += READ_CHUNK) {
    const ids = gids.slice(start, start + READ_CHUNK);
    // `nodes` answers in the order asked, with null for an id it no longer has.
    const data = await client.graphql<{ nodes?: Array<ValueNode | null> }>(VALUES_QUERY, { ids });
    ids.forEach((gid, index) => {
      const node = data.nodes?.[index];
      if (!node) return;
      for (const target of byGid.get(gid) ?? []) {
        const value = valueOn(node, target);
        if (value !== undefined) values.set(fieldTargetKey(target), value);
      }
    });
  }
  return values;
}
