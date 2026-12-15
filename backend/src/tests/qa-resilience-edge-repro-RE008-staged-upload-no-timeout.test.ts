// ─── REPRO RE-008: the staged image upload to Shopify's storage has no timeout ───────────────────────────────────────
//
// REGRESSION TEST (failed before the fix) (P3). services/shopify-media.service.ts stageImage() POSTs up to 20 MB to the target Shopify names with
// `uploadFetch(target.url, { method: 'POST', body: form })` (line ~328) and the default `uploadFetch` is `(url, init) => fetch(url, init)`:
// no AbortSignal. A storage endpoint that accepts the connection and then stalls holds the merchant's upload request (and a Worker invocation)
// open indefinitely, while every other outbound call in the app sets a timeout (ShopifyClient 45 s, speed-help 20 s, OAuth 20 s, ...).
// The graphql() call before it is bounded; this call is not. Local fakes only.

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

const { stageImage } = await import('../services/shopify-media.service.js');

describe('RE-008 stageImage', () => {
  it('the production default uploader (no override) aborts a stalled upload', async () => {
    const realFetch = globalThis.fetch;
    let signal: AbortSignal | undefined;
    globalThis.fetch = (async (_url: unknown, init?: RequestInit) => { signal = init?.signal ?? undefined; return new Response('', { status: 200 }); }) as typeof fetch;
    try {
      const client = {
        graphql: async () => ({ stagedUploadsCreate: { userErrors: [], stagedTargets: [{ url: 'https://storage.example/upload', resourceUrl: 'https://storage.example/r.png', parameters: [] }] } }),
      };
      await stageImage(client as never, { bytes: Buffer.from([1, 2, 3]), mimeType: 'image/png', filename: 'a.png' });
    } finally { globalThis.fetch = realFetch; }
    assert.ok(signal, 'the default upload to Shopify storage carries no AbortSignal, so a stalled upload never times out');
  });
});
