import { api } from '../lib/api';

/** What to do about slow images, apps and theme files (backend services/speed-help.service.ts). */

export interface OversizedImage {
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
  adminUrl: string;
}

export interface OversizedImagesPage {
  images: OversizedImage[];
  nextCursor: string | null;
  scannedProducts: number;
  scannedImages: number;
  partialProducts: number;
}

export interface LoadedResource {
  url: string;
  name: string;
  bytes: number;
  type: 'script' | 'stylesheet' | 'font';
  source: 'app' | 'theme' | 'shopify' | 'store' | 'third-party';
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

export const fetchOversizedImages = (cursor: string | null) =>
  api.get<OversizedImagesPage>(`/speed-help/images${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ''}`);

export const downloadResizedImage = (id: string) => api.download(`/speed-help/images/${id}/file`, `image-${id}`);

export const fetchThemeHelp = () => api.get<ThemeHelp>('/speed-help/theme');
