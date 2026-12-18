// ─── The operator's storefront password goes to one shop, and nowhere else (npm test) ───
// CRAWL_STOREFRONT_PASSWORD is the password of ONE development store. The audit crawler and the link scan used to
// post it to `/password` on whatever address the store reported as its own, so anyone who could make a store report
// a server they control would have been handed it. It is now sent only to the connected shop's own myshopify.com
// address — and, when CRAWL_STOREFRONT_PASSWORD_SHOPS lists shops, only if that shop is on the list.
//
// Both paths run for real (the crawler class, and the link-scan engine over a real in-memory database); only the
// network underneath is replaced, by storefronts that answer like a shop behind "Restrict access": every address is
// the password page until the right password has been posted, and then it is the shop.

import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';

await import('./helpers/database.js');
const { eq } = await import('drizzle-orm');
const { env } = await import('../config/env.js');
const { db } = await import('../db/client.js');
const { insertReturning } = await import('../db/returning.js');
const { linkScans, linkScanUrls, stores, users } = await import('../db/schema.js');
const { StorefrontCrawler, storefrontPasswordFor } = await import('../audit-engine/storefront/crawler.js');
const { runLinkScanToEnd } = await import('../link-scan/engine.js');

const PASSWORD = 'operator-dev-store-password';
const DIGEST = 'storefront_digest=opened';
const SHOP = 'dev-shop.myshopify.com';

const settings = env as unknown as { crawlStorefrontPassword?: string; crawlStorefrontPasswordShops: string[] };
const realFetch = globalThis.fetch;
afterEach(() => {
  settings.crawlStorefrontPassword = undefined;
  settings.crawlStorefrontPasswordShops = [];
  globalThis.fetch = realFetch;
});

function configure(shops: string[] = []) {
  settings.crawlStorefrontPassword = PASSWORD;
  settings.crawlStorefrontPasswordShops = shops;
}

interface Sent { method: string; host: string; path: string; cookie: string | null; body: string | null }

const page = (links: string[] = []) =>
  new Response(`<html><head><title>Shop</title></head><body>${links.map((href) => `<a href="${href}">link</a>`).join('')}</body></html>`, { status: 200, headers: { 'content-type': 'text/html' } });

/**
 * Storefronts behind "Restrict access". `redirects` maps a host to the host it sends every page request to (a
 * myshopify.com address sending visitors to the shop's own domain). Returns every request made, so a test can say
 * who was sent what.
 */
function gatedStorefronts(hosts: string[], redirects: Record<string, string> = {}): Sent[] {
  const sent: Sent[] = [];
  globalThis.fetch = (async (input: string | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const headers = (init?.headers ?? {}) as Record<string, string>;
    const method = init?.method ?? 'GET';
    const body = typeof init?.body === 'string' ? init.body : null;
    const cookie = headers.Cookie ?? null;
    sent.push({ method, host: url.host, path: url.pathname, cookie, body });
    if (!hosts.includes(url.host)) return new Response('no such shop', { status: 404 });

    if (method === 'POST' && url.pathname === '/password') {
      const right = new URLSearchParams(body ?? '').get('password') === PASSWORD;
      return new Response(null, { status: 302, headers: right ? { location: '/', 'set-cookie': `${DIGEST}; path=/; HttpOnly` } : { location: '/password' } });
    }
    const target = redirects[url.host];
    if (target) return new Response(null, { status: 301, headers: { location: `https://${target}${url.pathname}` } });

    if (!(cookie ?? '').includes(DIGEST)) {
      return url.pathname === '/password'
        ? new Response('<html><body><form>Enter store using password</form></body></html>', { status: 200, headers: { 'content-type': 'text/html' } })
        : new Response(null, { status: 302, headers: { location: '/password' } });
    }
    if (url.pathname === '/') return page(['/about', '/products/a']);
    if (url.pathname === '/about' || url.pathname === '/products/a') return page(['/']);
    return new Response('not found', { status: 404, headers: { 'content-type': 'text/html' } });
  }) as typeof fetch;
  return sent;
}

const posts = (sent: Sent[]) => sent.filter((request) => request.method === 'POST');

describe('storefrontPasswordFor', () => {
  it('gives the password only for the connected shop’s own myshopify.com address', () => {
    configure();
    assert.equal(storefrontPasswordFor(SHOP, SHOP), PASSWORD);
    assert.equal(storefrontPasswordFor('DEV-SHOP.myshopify.com', 'Dev-Shop.myshopify.com'), PASSWORD, 'letter case is not a different shop');
    assert.equal(storefrontPasswordFor('tenant-server.example', SHOP), null, 'another website');
    assert.equal(storefrontPasswordFor('www.brand.example', SHOP), null, 'the shop’s own custom domain is not its myshopify.com address');
    assert.equal(storefrontPasswordFor('dev-shop.myshopify.com.evil.example', SHOP), null);
    assert.equal(storefrontPasswordFor('evil-dev-shop.myshopify.com', SHOP), null);
    assert.equal(storefrontPasswordFor('dev-shop.myshopify.com:8443', SHOP), null, 'a port is another server');
  });

  it('gives nothing when no shop is known, when the shop is not a myshopify.com address, or when no password is set', () => {
    configure();
    assert.equal(storefrontPasswordFor(SHOP, null), null);
    assert.equal(storefrontPasswordFor(SHOP, undefined), null);
    assert.equal(storefrontPasswordFor('brand.example', 'brand.example'), null);
    settings.crawlStorefrontPassword = undefined;
    assert.equal(storefrontPasswordFor(SHOP, SHOP), null);
    settings.crawlStorefrontPassword = '';
    assert.equal(storefrontPasswordFor(SHOP, SHOP), null);
  });

  it('with a list of shops, gives the password to a shop on it and to no other', () => {
    configure(['another-shop.myshopify.com', SHOP]);
    assert.equal(storefrontPasswordFor(SHOP, SHOP), PASSWORD);
    configure(['another-shop.myshopify.com']);
    assert.equal(storefrontPasswordFor(SHOP, SHOP), null);
    assert.equal(storefrontPasswordFor('another-shop.myshopify.com', 'another-shop.myshopify.com'), PASSWORD);
  });
});

describe('the audit crawler and the storefront password', () => {
  const crawl = (origin: string, shopDomain: string | null | undefined) =>
    new StorefrontCrawler(origin, { probeBots: false, indexNowKey: null, shopDomain }).crawl([{ url: `${origin}/products/a`, pageType: 'product', resourceId: '1' }]);

  it('does not send it to a server the store reports as its own, and says the storefront is password protected', async () => {
    configure();
    const sent = gatedStorefronts(['tenant-server.example']);
    const result = await crawl('https://tenant-server.example', SHOP);
    assert.deepEqual(posts(sent), [], 'no request to a foreign address carried the password');
    assert.equal(JSON.stringify(sent).includes(PASSWORD), false);
    assert.equal(result.passwordGated, true);
    assert.equal(result.unavailableReason, 'password_gated');
    assert.equal(result.available, false);
  });

  it('sends it to the shop’s own myshopify.com address, and then reads the shop', async () => {
    configure();
    const sent = gatedStorefronts([SHOP]);
    const result = await crawl(`https://${SHOP}`, SHOP);
    assert.equal(posts(sent).length, 1);
    assert.equal(posts(sent)[0]!.host, SHOP);
    assert.equal(posts(sent)[0]!.path, '/password');
    assert.equal(new URLSearchParams(posts(sent)[0]!.body ?? '').get('password'), PASSWORD);
    assert.equal(result.passwordGated, false);
    assert.equal(result.available, true);
    assert.equal(result.pages.length, 1);
  });

  it('does not send it to a shop the list leaves out, and sends it to one the list names', async () => {
    configure(['another-shop.myshopify.com']);
    const refused = gatedStorefronts([SHOP]);
    const gated = await crawl(`https://${SHOP}`, SHOP);
    assert.deepEqual(posts(refused), []);
    assert.equal(gated.passwordGated, true);

    configure([SHOP]);
    const allowed = gatedStorefronts([SHOP]);
    assert.equal((await crawl(`https://${SHOP}`, SHOP)).available, true);
    assert.equal(posts(allowed).length, 1);
  });

  it('does not send it when it was not told which shop this is, and tells the operator why it was held back', async () => {
    configure();
    const sent = gatedStorefronts([SHOP]);
    const result = await crawl(`https://${SHOP}`, undefined);
    assert.deepEqual(posts(sent), []);
    assert.equal(result.passwordGated, true);
    const note = result.warnings.join(' ');
    assert.match(note, /password protected/);
    assert.match(note, /sent only to the connected shop/);
    assert.equal(note.includes(PASSWORD), false, 'the password is never written into a message');
  });

  it('does not send it over plain http, even to the shop’s own address', async () => {
    configure();
    const sent = gatedStorefronts([SHOP]);
    const result = await crawl(`http://${SHOP}`, SHOP);
    assert.deepEqual(posts(sent), []);
    assert.equal(result.passwordGated, true);
  });

  it('does not send it to the shop’s own custom domain', async () => {
    configure();
    const sent = gatedStorefronts(['www.brand.example']);
    const result = await crawl('https://www.brand.example', SHOP);
    assert.deepEqual(posts(sent), []);
    assert.equal(result.passwordGated, true);
  });
});

describe('the link scan and the storefront password', () => {
  let counter = 0;

  async function scanOf() {
    counter += 1;
    const owner = await insertReturning(users, { fullName: 'Owner', email: `owner-password-${process.pid}-${counter}@links.example`, jobTitle: 'QA' });
    const store = await insertReturning(stores, {
      ownerId: owner.id, workspaceName: 'w', name: 'n', url: `https://${SHOP}`, platform: 'Shopify', industry: 'i', country: 'c', timezone: 't', currency: 'u',
    });
    return insertReturning(linkScans, { storeId: store.id });
  }

  const run = async (scanId: number, candidates: string[], shopHost: string | null = SHOP) => {
    await runLinkScanToEnd(scanId, { resolveEntry: async () => ({ candidates, shopHost }), allowPrivateNetwork: true });
    const [scan] = await db.select().from(linkScans).where(eq(linkScans.id, scanId));
    return scan!;
  };

  it('does not send it to a server the store reports as its own, and says the storefront is password protected', async () => {
    configure();
    const sent = gatedStorefronts(['tenant-server.example']);
    const scan = await run((await scanOf()).id, ['https://tenant-server.example']);
    assert.deepEqual(posts(sent), []);
    assert.equal(JSON.stringify(sent).includes(PASSWORD), false);
    assert.equal(scan.status, 'failed');
    assert.match(scan.error ?? '', /password protected/);
    assert.match(scan.error ?? '', /Online Store → Preferences/);
  });

  it('sends it to the shop’s own myshopify.com address — in discovery and in every batch — and finishes the scan', async () => {
    configure();
    const sent = gatedStorefronts([SHOP]);
    const scan = await run((await scanOf()).id, [`https://${SHOP}`]);
    assert.equal(scan.status, 'completed', scan.error ?? '');
    assert.ok(posts(sent).length >= 2, 'discovery, and at least one batch of pages');
    assert.ok(posts(sent).every((request) => request.host === SHOP && request.path === '/password'));
    assert.ok(posts(sent).every((request) => new URLSearchParams(request.body ?? '').get('password') === PASSWORD));
    assert.equal((scan.hosts as { gated: boolean }).gated, true);
  });

  it('does not send it over plain http, even to the shop’s own address', async () => {
    configure();
    const sent = gatedStorefronts([SHOP]);
    const scan = await run((await scanOf()).id, [`http://${SHOP}`]);
    assert.deepEqual(posts(sent), []);
    assert.equal(scan.status, 'failed');
    assert.match(scan.error ?? '', /password protected/);
  });

  it('tries the next address when the first one it opens is a custom domain behind the password', async () => {
    configure();
    // The shop's own domain is listed first (the password is never sent there); the myshopify.com address is the way in.
    const sent = gatedStorefronts(['www.brand.example', SHOP]);
    const scan = await run((await scanOf()).id, ['https://www.brand.example', `https://${SHOP}`]);
    assert.equal(scan.status, 'completed', scan.error ?? '');
    assert.ok(posts(sent).length >= 1);
    assert.ok(posts(sent).every((request) => request.host === SHOP), `posted to ${posts(sent).map((request) => request.host).join(', ')}`);
  });

  it('does not send it to a shop the list leaves out, and sends it to one the list names', async () => {
    configure(['another-shop.myshopify.com']);
    const refused = gatedStorefronts([SHOP]);
    const scan = await run((await scanOf()).id, [`https://${SHOP}`]);
    assert.deepEqual(posts(refused), []);
    assert.equal(scan.status, 'failed');
    assert.match(scan.error ?? '', /password protected/);

    configure([SHOP]);
    const allowed = gatedStorefronts([SHOP]);
    assert.equal((await run((await scanOf()).id, [`https://${SHOP}`])).status, 'completed');
    assert.ok(posts(allowed).length >= 1);
  });

  it('does not send it when no shop is known for the scan', async () => {
    configure();
    const sent = gatedStorefronts([SHOP]);
    const scan = await run((await scanOf()).id, [`https://${SHOP}`], null);
    assert.deepEqual(posts(sent), []);
    assert.equal(scan.status, 'failed');
  });

  it('does not send it to the shop’s own custom domain', async () => {
    configure();
    const sent = gatedStorefronts(['www.brand.example']);
    const scan = await run((await scanOf()).id, ['https://www.brand.example']);
    assert.deepEqual(posts(sent), []);
    assert.equal(scan.status, 'failed');
    assert.match(scan.error ?? '', /password protected/);
  });

  it('finishes a scan that began before it kept the shop on it, taking the shop from the scan itself', async () => {
    configure();
    const sent = gatedStorefronts([SHOP]);
    const { id } = await scanOf();
    await db
      .update(linkScans)
      .set({ status: 'running', phase: 'crawling', shopDomain: SHOP, origin: `https://${SHOP}`, hosts: { list: [SHOP], gated: true }, robots: { rules: [], crawlDelaySeconds: null, sitemaps: [] } })
      .where(eq(linkScans.id, id));
    await db.insert(linkScanUrls).values({ scanId: id, url: `https://${SHOP}/`, role: 'page', internal: true, inSitemap: false });
    await runLinkScanToEnd(id, { allowPrivateNetwork: true });
    const [scan] = await db.select().from(linkScans).where(eq(linkScans.id, id));
    assert.equal(scan!.status, 'completed', scan!.error ?? '');
    assert.ok(posts(sent).length >= 1);
    assert.ok(posts(sent).every((request) => request.host === SHOP));
  });

  it('opens the shop at its myshopify.com address even when the scan lives on the shop’s own domain', async () => {
    configure();
    // Visitors to the myshopify.com address are sent on to the shop's own domain, where the same gate stands.
    const sent = gatedStorefronts([SHOP, 'www.brand.example'], { [SHOP]: 'www.brand.example' });
    const scan = await run((await scanOf()).id, [`https://${SHOP}`]);
    assert.equal(scan.status, 'completed', scan.error ?? '');
    assert.equal(scan.origin, 'https://www.brand.example');
    assert.ok(posts(sent).length >= 2, 'discovery, and at least one batch of pages');
    assert.ok(posts(sent).every((request) => request.host === SHOP), `posted to ${posts(sent).map((request) => request.host).join(', ')}`);
  });
});
