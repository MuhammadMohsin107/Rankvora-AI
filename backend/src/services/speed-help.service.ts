/**
 * ─── Speed · what to do about it ─────────────────────────────────────
 *
 * The speed checks say that images are oversized and that apps and theme files are heavy. This reads
 * the same store live and says WHICH, with what the merchant needs to act: a smaller copy of an image
 * from Shopify's own CDN, the heaviest files by name, and links to the place in the admin where each is
 * changed.
 *
 * NOTHING IN THE STORE IS CHANGED. Every Shopify call here is a read. Replacing an image would need a
 * permission the app does not ask for and would overwrite an original, and removing an app or a theme
 * file can break a storefront; both stay in the merchant's hands.
 *
 * ─── Shopify's CDN width parameter ───────────────────────────────────
 * An image's CDN address takes `width` (up to 5760) and returns a copy that size, keeping its shape and
 * never enlarging it; the format follows what the requester accepts (Shopify's image_url reference).
 */
import { and, eq, isNull } from 'drizzle-orm';
import { OVERSIZED_PIXELS } from '../audit-engine/checks/speed/image-weight.js';
import { CSS_HEAVY_BYTES, FONT_HEAVY_BYTES, JS_HEAVY_BYTES, kindOf } from '../audit-engine/checks/speed/theme-weight.js';
import { resolveShopifyClient } from '../audit-engine/store-data/index.js';
import type { ShopifyClient } from '../audit-engine/store-data/shopify-client.js';
import { fetchTheme, type FetchedTheme } from '../audit-engine/store-data/shopify.queries.js';
import { db } from '../db/client.js';
import { shopifyConnections, stores } from '../db/schema.js';
import { throwShopifyError } from '../lib/shopify-errors.js';
import { mayRequest } from '../link-scan/network-guard.js';
import { ApiError } from '../middleware/error.js';
import { latestPageSpeedReports, type PageSpeedResource } from './pagespeed.service.js';

const PRODUCT_PAGE = 50;
/** Products read per request, in pages: bounded so one call stays short. The screen continues from the cursor. */
const MAX_PAGES = 4;
const MAX_IMAGE_BYTES = 20 * 1024 * 1024;
const MAX_SCRIPT_BYTES = 3 * 1024 * 1024;

/** The body, read as it arrives, or null once it is longer than `limit` (so a missing or false content-length cannot make this buffer it all). */
async function readUpTo(response: Response, limit: number): Promise<Buffer | null> {
  const reader = response.body?.getReader();
  if (!reader) return Buffer.alloc(0);
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel().catch(() => {});
      return null;
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks);
}
const MAX_LAYOUT_SCRIPTS = 8;
const HEAVIEST_FILES = 20;

const numericId = (gid: string) => gid.slice(gid.lastIndexOf('/') + 1);

async function connect(storeId: number): Promise<{ client: ShopifyClient; shopDomain: string }> {
  const [connection] = await db
    .select({ shopDomain: shopifyConnections.shopDomain })
    .from(shopifyConnections)
    .where(and(eq(shopifyConnections.storeId, storeId), isNull(shopifyConnections.uninstalledAt)))
    .limit(1);
  if (!connection) throw new ApiError(409, 'Connect your Shopify store first.', 'SHOPIFY_NOT_CONNECTED');
  try {
    return { client: await resolveShopifyClient(storeId), shopDomain: connection.shopDomain };
  } catch (error) {
    return throwShopifyError(error);
  }
}

// ─── Oversized images ────────────────────────────────────────────────

const IMAGES_QUERY = `
  query RankvoraSpeedImages($first: Int!, $after: String) {
    products(first: $first, after: $after) {
      pageInfo { hasNextPage endCursor }
      nodes {
        id
        title
        media(first: 20, query: "media_type:IMAGE") {
          pageInfo { hasNextPage }
          nodes { ... on MediaImage { id alt image { url width height } } }
        }
      }
    }
  }
`;

const IMAGE_QUERY = `
  query RankvoraSpeedImage($id: ID!) {
    node(id: $id) { ... on MediaImage { id image { url width height } } }
  }
`;

interface MediaNode { id?: string; alt?: string | null; image?: { url?: string | null; width?: number | null; height?: number | null } | null }
interface ImagesResponse {
  products: null | {
    pageInfo: { hasNextPage: boolean; endCursor: string | null };
    nodes: Array<{ id: string; title: string | null; media: { pageInfo?: { hasNextPage?: boolean }; nodes: MediaNode[] } | null }>;
  };
}

export interface OversizedImage {
  /** Numeric media id. */
  id: string;
  productId: string;
  productTitle: string;
  alt: string | null;
  url: string;
  width: number;
  height: number;
  targetWidth: number;
  targetHeight: number;
  resizedUrl: string;
  /** The product in the Shopify admin, where its media is replaced. */
  adminUrl: string;
}

export interface OversizedImagesPage {
  images: OversizedImage[];
  nextCursor: string | null;
  scannedProducts: number;
  scannedImages: number;
  /** Products with more images than one read returns, so not all of theirs were looked at. */
  partialProducts: number;
}

/**
 * The size to bring an image down to: within 2048 × 2560, the size the image check allows, keeping its
 * shape. Never larger than it already is.
 */
export function targetSize(width: number, height: number): { width: number; height: number } {
  const target = Math.max(1, Math.floor(Math.min(2048, width, (2560 * width) / height)));
  return { width: target, height: Math.max(1, Math.round((height * target) / width)) };
}

export function resizedUrl(url: string, width: number): string {
  const resized = new URL(url);
  resized.searchParams.set('width', String(width));
  return resized.toString();
}

export async function listOversizedImages(storeId: number, after?: string): Promise<OversizedImagesPage> {
  const { client, shopDomain } = await connect(storeId);
  const images: OversizedImage[] = [];
  let cursor: string | null = after ?? null;
  let scannedProducts = 0;
  let scannedImages = 0;
  let partialProducts = 0;

  try {
    for (let page = 0; page < MAX_PAGES; page += 1) {
      const data: ImagesResponse = await client.graphql<ImagesResponse>(IMAGES_QUERY, { first: PRODUCT_PAGE, after: cursor });
      const connection = data.products;
      if (!connection) throw new ApiError(502, 'Shopify did not return a product list.', 'SHOPIFY_UNAVAILABLE');
      for (const product of connection.nodes) {
        scannedProducts += 1;
        if (product.media?.pageInfo?.hasNextPage) partialProducts += 1;
        for (const media of product.media?.nodes ?? []) {
          const { url, width, height } = media.image ?? {};
          if (!media.id || !url || !width || !height) continue;
          scannedImages += 1;
          if (width * height <= OVERSIZED_PIXELS) continue;
          const target = targetSize(width, height);
          const productId = numericId(product.id);
          images.push({
            id: numericId(media.id),
            productId,
            productTitle: product.title ?? 'Untitled product',
            alt: media.alt?.trim() || null,
            url,
            width,
            height,
            targetWidth: target.width,
            targetHeight: target.height,
            resizedUrl: resizedUrl(url, target.width),
            adminUrl: `https://${shopDomain}/admin/products/${productId}`,
          });
        }
      }
      cursor = connection.pageInfo.hasNextPage ? connection.pageInfo.endCursor : null;
      if (!cursor) break;
    }
  } catch (error) {
    return throwShopifyError(error);
  }
  return { images, nextCursor: cursor, scannedProducts, scannedImages, partialProducts };
}

const EXTENSIONS: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/gif': 'gif', 'image/webp': 'webp', 'image/avif': 'avif' };

/**
 * The smaller copy of one of this store's images, fetched from Shopify's CDN so the browser can save it
 * (a link to another site cannot name a download). The id is looked up with the store's own access, so
 * only this store's images can be asked for.
 */
export async function resizedImageFile(storeId: number, mediaId: string): Promise<{ bytes: Buffer; contentType: string; filename: string }> {
  const { client } = await connect(storeId);
  let node: MediaNode | null;
  try {
    node = (await client.graphql<{ node: MediaNode | null }>(IMAGE_QUERY, { id: `gid://shopify/MediaImage/${mediaId}` })).node;
  } catch (error) {
    return throwShopifyError(error);
  }
  const { url, width, height } = node?.image ?? {};
  if (!url || !width || !height || !url.startsWith('https://')) {
    throw new ApiError(404, 'That image was not found in your store. It may have been removed.', 'IMAGE_NOT_FOUND');
  }
  const target = targetSize(width, height);
  const unavailable = () => new ApiError(502, 'Shopify’s image server did not return the image. Try again.', 'IMAGE_UNAVAILABLE');

  let response: Response;
  let bytes: Buffer;
  try {
    // No WebP or AVIF in the list, so the copy comes back in a format every upload and editor takes.
    response = await fetch(resizedUrl(url, target.width), { headers: { Accept: 'image/jpeg,image/png,image/gif;q=0.9' }, signal: AbortSignal.timeout(20_000) });
    if (!response.ok || Number(response.headers.get('content-length') ?? 0) > MAX_IMAGE_BYTES) throw unavailable();
    const body = await readUpTo(response, MAX_IMAGE_BYTES);
    if (!body) throw unavailable();
    bytes = body;
  } catch (error) {
    throw error instanceof ApiError ? error : unavailable();
  }
  const contentType = (response.headers.get('content-type') ?? '').split(';')[0]!.trim().toLowerCase();
  if (!contentType.startsWith('image/') || bytes.length === 0 || bytes.length > MAX_IMAGE_BYTES) throw unavailable();

  const stem = (new URL(url).pathname.split('/').pop() ?? '').replace(/\.[a-z0-9]+$/i, '').replace(/[^a-z0-9_-]+/gi, '-').slice(0, 80) || `image-${mediaId}`;
  return { bytes, contentType, filename: `${stem}-${target.width}x${target.height}.${EXTENSIONS[contentType] ?? 'img'}` };
}

// ─── Apps and theme ──────────────────────────────────────────────────

export type ResourceSource = 'app' | 'theme' | 'shopify' | 'store' | 'third-party';

export interface LoadedResource {
  url: string;
  name: string;
  bytes: number;
  type: PageSpeedResource['type'];
  source: ResourceSource;
  /** The app's name, or the outside host. */
  owner: string | null;
}

export type Measured =
  | { state: 'not-measured' | 'no-file-list' }
  | {
      state: 'measured';
      strategy: string;
      url: string;
      measuredAt: string;
      resources: LoadedResource[];
      /** The same files added up by who they come from, heaviest first. */
      owners: Array<{ owner: string; source: 'app' | 'third-party'; bytes: number; files: number }>;
    };

export interface ThemeHelp {
  theme: { name: string; editorUrl: string; appEmbedsUrl: string; layoutUrl: string; themesUrl: string };
  appEmbeds: Array<{ app: string; block: string; disabled: boolean }> | null;
  layoutScripts: Array<{ src: string; host: string; bytes: number | null }> | null;
  heaviest: Array<{ filename: string; kind: 'js' | 'css' | 'font'; bytes: number; heavy: boolean; editUrl: string }>;
  totals: { js: number; css: number; font: number; files: number };
  assetsTruncated: boolean;
  measured: Measured;
}

/** "judge-me-reviews" → "Judge Me Reviews". */
const readableName = (handle: string) => handle.split(/[-_]+/).filter(Boolean).map((word) => word[0]!.toUpperCase() + word.slice(1)).join(' ') || handle;

/** `shopify://apps/<app>/blocks/<block>/<id>`, as the theme's settings name an app embed. */
export function describeEmbed(type: string): { app: string; block: string } {
  const [, app, block] = /^shopify:\/\/apps\/([^/]+)\/blocks\/([^/]+)/.exec(type) ?? [];
  return app ? { app: readableName(app), block: readableName(block!) } : { app: type, block: '' };
}

/** Whose a downloaded file is, judged from its address. */
export function classifyResource(url: string, storeHosts: ReadonlySet<string>): { source: ResourceSource; owner: string | null; name: string } {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return { source: 'third-party', owner: url, name: url };
  }
  const host = parsed.hostname.toLowerCase();
  const path = parsed.pathname;
  const name = path.split('/').filter(Boolean).pop() ?? host;

  // An app's theme extension: /extensions/<id>/<app-handle>-<version>/assets/<file>.
  const extension = /\/extensions\/[^/]+\/([^/]+)\/assets\//.exec(path)?.[1];
  if (extension && host === 'cdn.shopify.com') return { source: 'app', owner: readableName(extension.replace(/-\d+$/, '')), name };
  if (/\/t\/\d+\/assets\//.test(path) && (host === 'cdn.shopify.com' || path.startsWith('/cdn/shop/'))) return { source: 'theme', owner: null, name };
  if (path.startsWith('/cdn/shopifycloud/') || path.startsWith('/cdn/wpm/') || path.startsWith('/checkouts/')
    || host === 'shop.app' || /(^|\.)(shopify\.com|shopifycdn\.com|shopifysvc\.com)$/.test(host)) {
    return { source: 'shopify', owner: null, name };
  }
  if (storeHosts.has(host)) {
    const proxied = /^\/apps\/([^/]+)/.exec(path)?.[1];
    return proxied ? { source: 'app', owner: readableName(proxied), name } : { source: 'store', owner: null, name };
  }
  return { source: 'third-party', owner: host, name };
}

async function measuredFiles(storeId: number, storeHosts: Set<string>): Promise<Measured> {
  const reports = await latestPageSpeedReports(storeId);
  if (reports.length === 0) return { state: 'not-measured' };
  // Mobile first: it is the measurement Google ranks on and the one that hurts most.
  const report = [...reports].sort((a, b) => Number(b.strategy === 'mobile') - Number(a.strategy === 'mobile')).find((entry) => entry.lab.resources?.length);
  if (!report) return { state: 'no-file-list' };

  const hosts = new Set(storeHosts);
  try { hosts.add(new URL(report.finalUrl ?? report.requestedUrl).hostname.toLowerCase()); } catch { /* the store's own hosts remain */ }
  const resources = report.lab.resources!.map((resource) => ({ ...resource, ...classifyResource(resource.url, hosts) }));

  const owners = new Map<string, { owner: string; source: 'app' | 'third-party'; bytes: number; files: number }>();
  for (const resource of resources) {
    if (resource.source !== 'app' && resource.source !== 'third-party') continue;
    const key = `${resource.source}:${resource.owner}`;
    const entry = owners.get(key) ?? { owner: resource.owner!, source: resource.source, bytes: 0, files: 0 };
    entry.bytes += resource.bytes;
    entry.files += 1;
    owners.set(key, entry);
  }
  return {
    state: 'measured',
    strategy: report.strategy,
    url: report.finalUrl ?? report.requestedUrl,
    measuredAt: report.fetchedAt,
    resources,
    owners: [...owners.values()].sort((a, b) => b.bytes - a.bytes),
  };
}

/** The size of a script the theme loads from elsewhere, or null when it cannot be read. */
async function scriptSize(src: string): Promise<number | null> {
  try {
    const url = new URL(src);
    // Only ordinary public web addresses are requested.
    if (url.protocol !== 'https:' || url.port !== '' || !url.hostname.includes('.') || /^[\d.]+$|^\[/.test(url.hostname) || /\.(local|internal|localhost)$/i.test(url.hostname)) return null;
    // Redirects are followed by hand so every hop is checked, including what its host name resolves to.
    let current = url.toString();
    for (let hop = 0; hop <= 3; hop += 1) {
      if (!(await mayRequest(current)).ok) return null;
      const response = await fetch(current, { signal: AbortSignal.timeout(5000), redirect: 'manual' });
      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get('location');
        await response.body?.cancel().catch(() => {});
        if (!location) return null;
        current = new URL(location, current).toString();
        if (new URL(current).protocol !== 'https:') return null;
        continue;
      }
      if (!response.ok || Number(response.headers.get('content-length') ?? 0) > MAX_SCRIPT_BYTES) return null;
      return (await readUpTo(response, MAX_SCRIPT_BYTES))?.byteLength ?? null;
    }
    return null;
  } catch {
    return null;
  }
}

export async function getThemeHelp(storeId: number): Promise<ThemeHelp> {
  const { client, shopDomain } = await connect(storeId);
  let theme: FetchedTheme | null;
  try {
    theme = await fetchTheme(client);
  } catch (error) {
    return throwShopifyError(error);
  }
  if (!theme) throw new ApiError(404, 'Shopify returned no published theme for this store.', 'THEME_NOT_FOUND');

  const base = `https://${shopDomain}/admin/themes`;
  const themeUrl = `${base}/${numericId(theme.id)}`;
  const assets = theme.assets
    .map((asset) => ({ filename: asset.filename, bytes: asset.size, kind: kindOf(asset.filename, asset.contentType) }))
    .filter((asset): asset is { filename: string; bytes: number; kind: 'js' | 'css' | 'font' } => asset.kind !== 'other');
  const limits = { js: JS_HEAVY_BYTES, css: CSS_HEAVY_BYTES, font: FONT_HEAVY_BYTES };
  const totals = { js: 0, css: 0, font: 0, files: assets.length };
  for (const asset of assets) totals[asset.kind] += asset.bytes;

  const sources = theme.externalScripts?.slice(0, MAX_LAYOUT_SCRIPTS) ?? null;
  const [store] = await db.select({ url: stores.url }).from(stores).where(eq(stores.id, storeId)).limit(1);
  const storeHosts = new Set([shopDomain.toLowerCase()]);
  try { storeHosts.add(new URL(store?.url ?? '').hostname.toLowerCase()); } catch { /* no storefront address saved */ }

  const [layoutScripts, measured] = await Promise.all([
    sources === null
      ? Promise.resolve(null)
      : Promise.all(sources.map(async (src) => {
          let host = src;
          try { host = new URL(src).hostname; } catch { /* shown as written */ }
          return { src, host, bytes: await scriptSize(src) };
        })),
    measuredFiles(storeId, storeHosts),
  ]);

  return {
    theme: {
      name: theme.name,
      editorUrl: `${themeUrl}/editor`,
      appEmbedsUrl: `${themeUrl}/editor?context=apps`,
      layoutUrl: `${themeUrl}?key=${encodeURIComponent('layout/theme.liquid')}`,
      themesUrl: base,
    },
    appEmbeds: theme.appEmbeds?.map((embed) => ({ ...describeEmbed(embed.type), disabled: embed.disabled })) ?? null,
    layoutScripts: layoutScripts?.sort((a, b) => (b.bytes ?? 0) - (a.bytes ?? 0)) ?? null,
    heaviest: assets
      .sort((a, b) => b.bytes - a.bytes)
      .slice(0, HEAVIEST_FILES)
      .map((asset) => ({ ...asset, heavy: asset.bytes > limits[asset.kind], editUrl: `${themeUrl}?key=${encodeURIComponent(asset.filename)}` })),
    totals,
    assetsTruncated: theme.assetsTruncated,
    measured,
  };
}
