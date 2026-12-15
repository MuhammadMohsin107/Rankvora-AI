// ─── Server-side request forgery guards (npm test) ───────────────────
//
// The store's web address is merchant-editable and the server requests it (bot test, index coverage, publishing
// checks). These tests protect three properties found missing in the audit (RV-003, RV-004):
//   · the address is refused when SAVED unless it is an ordinary public website,
//   · the bot test refuses a private address and a path that the URL parser reads as another host,
//   · a public page that redirects to a private address is not followed there.
// No test reaches a real network: every private address is refused before a request, and fetch is stubbed.

import assert from 'node:assert/strict';
import { afterEach, describe, it, mock } from 'node:test';
import { updateStoreSchema } from '../schemas/store.schema.js';
import { botTestSchema } from '../schemas/aiDiscovery.schema.js';
import { runBotTest } from '../services/bot-test.service.js';

const PUBLIC_ORIGIN = 'https://93.184.216.34'; // a public IP literal, so no DNS lookup is involved

describe('the store web address', () => {
  for (const bad of [
    'javascript:alert(1)',
    'ftp://example.com/',
    'http://127.0.0.1:5099/',
    'http://localhost/',
    'http://169.254.169.254/latest/meta-data/',
    'https://user:pass@example.com/',
    'http://10.0.0.5/',
    'http://[::1]/',
  ]) {
    it(`is refused when saved: ${bad}`, () => {
      assert.equal(updateStoreSchema.safeParse({ url: bad }).success, false);
    });
  }

  it('accepts an ordinary public store address', () => {
    assert.equal(updateStoreSchema.safeParse({ url: 'https://example-store.com' }).success, true);
  });
});

describe('the bot test path', () => {
  for (const bad of ['//evil.example', '/\\evil.example', '/\\\\evil.example', 'https://evil.example/', 'evil']) {
    it(`is refused by the schema: ${JSON.stringify(bad)}`, () => {
      assert.equal(botTestSchema.safeParse({ bot: 'GPTBot', path: bad }).success, false);
    });
  }

  it('is refused by the service when it would resolve to another host, before any request', async () => {
    const fetchSpy = mock.method(globalThis, 'fetch', async () => { throw new Error('must not be called'); });
    await assert.rejects(
      () => runBotTest(PUBLIC_ORIGIN, 'GPTBot', '/\\evil.example'),
      (error: Error & { code?: string }) => error.code === 'BOT_PATH_INVALID',
    );
    assert.equal(fetchSpy.mock.callCount(), 0);
  });
});

describe('the bot test network guard', () => {
  afterEach(() => mock.restoreAll());

  for (const origin of ['http://127.0.0.1:5099', 'https://localhost', 'http://169.254.169.254', 'http://[::1]', 'https://intranet.local']) {
    it(`refuses a private storefront address without requesting it: ${origin}`, async () => {
      const fetchSpy = mock.method(globalThis, 'fetch', async () => new Response('secret'));
      await assert.rejects(
        () => runBotTest(origin, 'GPTBot', '/'),
        (error: Error & { code?: string }) => error.code === 'STORE_URL_INVALID',
      );
      assert.equal(fetchSpy.mock.callCount(), 0);
    });
  }

  it('does not follow a redirect from a public page to a private address', async () => {
    const requested: string[] = [];
    mock.method(globalThis, 'fetch', async (input: string | URL | Request) => {
      requested.push(String(input));
      return new Response(null, { status: 302, headers: { location: 'http://127.0.0.1:5099/secret' } });
    });
    const result = await runBotTest(PUBLIC_ORIGIN, 'GPTBot', '/');
    assert.ok(requested.length > 0);
    assert.ok(requested.every((url) => !url.includes('127.0.0.1')), `requested: ${requested.join(', ')}`);
    assert.equal(result.response.status, null);
    assert.match(result.response.error ?? '', /did not complete|Not requested/i);
    assert.equal(result.content.textPreview, null);
  });
});
