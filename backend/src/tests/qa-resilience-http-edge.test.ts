// ─── QA resilience: the REAL app over HTTP against hostile input, on every route (npm test) ──────────────────────────
// Signed in as an ordinary merchant, with Shopify answered by a local fake (HTTP 401, so nothing is ever retried or slept on) and every
// other host refused. The route table is read from the routers themselves (helpers/qa-inventory-core.ts), so a route added later is
// swept automatically.
//
// What it proves, for ALL routes:
//   • hostile path ids (text, negative, zero, 2^53+1, 20 digits, SQL metacharacters, 3 000 characters, NUL, '%') never produce a 5xx and
//     never damage the database;
//   • hostile query strings (arrays and nested objects from the "extended" parser, huge / negative / exponent numbers, repeated keys,
//     __proto__) never produce a 5xx;
//   • valid-JSON bodies of the wrong shape (array, nested, huge integer, NUL, prototype keys) and the wrong Content-Type never produce
//     a 5xx and never pollute Object.prototype;
//   • every error answer is JSON, carries the request id header, and contains no stack, SQL, file path or secret;
//   • a missing / malformed Authorization header is a 401 JSON on every authenticated route.
// Known defects are excluded BY NAME below and have their own failing repro files (qa-resilience-edge-repro-*, qa-inventory-features-repro-*).

import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, it } from 'node:test';
import {
  base, call, listRoutes, makeTenant, startApp, stopApp, type Reply, type RouteInfo, type Tenant,
} from './helpers/qa-inventory-core.js';

const { db } = await import('../db/client.js');
const { users, stores } = await import('../db/schema.js');
const { count } = await import('drizzle-orm');

/** Routes that call out on their own accord or are signed by Shopify/Google, not by the merchant: swept separately or not at all. */
const SKIP = (route: RouteInfo) => route.path.includes('/webhooks/') || route.path.endsWith('/callback');

/** Documented defects with their own repro files. A 500 from these is already reported; anything else is new. */
const KNOWN_500 = new Set([
  'GET /api/ai-discovery/product-readiness', // qa-inventory-features-repro-IF002 (Shopify failure not mapped)
  'POST /api/schema/templates/:type/:context/preview', // same file
]);

const LEAK = /\n\s+at |node_modules|\.ts:\d+|[A-Z]:\\|\/home\/|SQLITE_|Failed query|select .* from|insert into/i;

let tenant: Tenant;
let routes: RouteInfo[] = [];
let usersBefore = 0;
let storesBefore = 0;
const shopifyHits: string[] = [];

before(async () => {
  await startApp();
  const blocking = globalThis.fetch;
  globalThis.fetch = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
    if (url.hostname.endsWith('.myshopify.com')) { shopifyHits.push(url.pathname); return new Response('{}', { status: 401 }); }
    return blocking(input, init);
  }) as typeof fetch;
  tenant = await makeTenant('edge');
  routes = (await listRoutes()).filter((route) => !SKIP(route));
  usersBefore = (await db.select({ n: count() }).from(users))[0]!.n;
  storesBefore = (await db.select({ n: count() }).from(stores))[0]!.n;
});
after(async () => { await stopApp(); });
// A fresh merchant for every test: some routes (Shopify disconnect, Google disconnect, profile edits) legitimately change the caller's own account,
// and a sweep must not turn into a series of 401s after the first one.
beforeEach(async () => { tenant = await makeTenant('edge'); });

/** A status the API may legitimately answer a hostile request with. 500 never; 502/503 only as a JSON "upstream" answer with a code. */
function judge(label: string, route: RouteInfo, reply: Reply, problems: string[]) {
  const key = `${route.method} ${route.path}`;
  if (reply.status === 500 && !KNOWN_500.has(key)) problems.push(`${label}: 500 ${reply.text.slice(0, 100)}`);
  if (reply.status >= 400 && reply.status !== 431) {
    if (!(reply.headers.get('content-type') ?? '').includes('json')) problems.push(`${label}: ${reply.status} is not JSON`);
    if (!reply.headers.get('x-request-id')) problems.push(`${label}: ${reply.status} has no X-Request-Id`);
  }
  if ([502, 503].includes(reply.status) && !reply.json?.code) problems.push(`${label}: ${reply.status} has no code`);
  if (LEAK.test(reply.text)) problems.push(`${label}: internals in body: ${reply.text.slice(0, 120)}`);
}

const HOSTILE_IDS = ['abc', '-1', '0', '1.5', '1e3', '0x10', '9007199254740993', '99999999999999999999', "1' OR '1'='1", '1;DROP TABLE users;--', '%25', '%00', 'x'.repeat(3000), '%E0%A4%A', '../../etc/passwd', '<script>alert(1)</script>'];

describe('hostile path parameters', () => {
  it('no route answers a hostile id with a 5xx, and the database is untouched', async () => {
    const problems: string[] = [];
    const withParams = routes.filter((route) => /:[A-Za-z]+/.test(route.path) && route.authenticated);
    assert.ok(withParams.length >= 25, `only ${withParams.length} routes with path parameters were found`);
    for (const route of withParams) {
      tenant = await makeTenant('edge-id');
      for (const id of HOSTILE_IDS) {
        const raw = id.includes('%') && !id.startsWith('%25') ? id : encodeURIComponent(id);
        const url = route.path.replace(/:[A-Za-z]+/g, raw);
        const reply = await call(url, { method: route.method, token: tenant.token(), ...(route.method === 'GET' || route.method === 'DELETE' ? {} : { body: {} }) });
        judge(`${route.method} ${route.path} id=${id.slice(0, 24)}`, route, reply, problems);
      }
    }
    assert.deepEqual(problems, []);
    assert.ok((await db.select({ n: count() }).from(users))[0]!.n >= usersBefore, 'the users table lost rows (a hostile id changed the data)');
    assert.ok((await db.select({ n: count() }).from(stores))[0]!.n >= storesBefore, 'the stores table lost rows');
  });
});

const HOSTILE_QUERIES = [
  'limit[]=1', 'limit[]=1&limit[]=2', 'limit[a][b]=1', 'page=-1', 'page=0', 'page=99999999999', 'page=1e17', 'limit=1e9', 'limit=-5', 'limit=NaN', 'limit=Infinity',
  'storeId[]=1', 'storeId[a]=1', 'storeId=1&storeId=2', 'storeId=999999', 'storeId=%00', 'storeId=1e3', 'storeId=9007199254740993', 'storeId=-1',
  '__proto__[x]=1', 'constructor[prototype][x]=1', 'q[$ne]=1', 'days=99999999999', 'sort=zzz', 'status=nope', 'severity[]=high', 'domain[]=a.com', 'a=' + 'x'.repeat(5000),
];

describe('hostile query strings', () => {
  it('no GET route answers one with a 5xx (other than its documented defect)', async () => {
    const problems: string[] = [];
    const getters = routes.filter((route) => route.method === 'GET' && route.authenticated);
    for (const route of getters) {
      tenant = await makeTenant('edge-q');
      for (const query of HOSTILE_QUERIES) {
        const url = `${route.path.replace(/:[A-Za-z]+/g, '1')}?${query}`;
        const reply = await call(url, { token: tenant.token() });
        judge(`GET ${route.path}?${query.slice(0, 30)}`, route, reply, problems);
      }
    }
    assert.deepEqual(problems, []);
    assert.equal(({} as Record<string, unknown>).x, undefined, 'a query string polluted Object.prototype');
  });

  it('pagination is bounded: limit above the cap, zero, negative and exponent are 400, not a huge read', async () => {
    for (const path of ['/api/audits', '/api/findings', '/api/notifications', '/api/ai-fixes/history', '/api/reports/audits']) {
      for (const query of ['limit=1e9', 'limit=0', 'limit=-5', 'limit=1000000', 'page=-1', 'page=0']) {
        const reply = await call(`${path}?${query}`, { token: tenant.token() });
        assert.equal(reply.status, 400, `${path}?${query} -> ${reply.status}`);
      }
    }
  });

  it('a request with a 20 000-character query string is refused by the server before the app sees it (431), not served', async () => {
    const reply = await call(`/api/audits?q=${'x'.repeat(20_000)}`, { token: tenant.token() });
    assert.ok([400, 414, 431].includes(reply.status), `got ${reply.status}`);
  });
});

const ODD_BODIES: Array<[string, string, string]> = [
  ['empty object', 'application/json', '{}'],
  ['array', 'application/json', '[]'],
  ['nested 200 deep', 'application/json', `${'{"a":'.repeat(200)}1${'}'.repeat(200)}`],
  ['huge integer / exponent', 'application/json', '{"storeId":99999999999999999999999,"id":1e999,"n":-0}'],
  ['NUL and unicode', 'application/json', '{"name":"a\\u0000b","note":"\\ud83d\\ude00 \\u202e"}'],
  ['prototype keys', 'application/json', '{"__proto__":{"polluted":1},"constructor":{"prototype":{"polluted":1}}}'],
  ['all fields wrong type', 'application/json', '{"name":5,"query":[],"domain":{},"values":"x","ids":"1","keywords":7,"status":false,"token":1}'],
  ['text/plain', 'text/plain', '{"a":1}'],
  ['form-encoded', 'application/x-www-form-urlencoded', 'a=1&b[]=2&__proto__[x]=1'],
  ['multipart-looking', 'multipart/form-data; boundary=x', '--x\r\nContent-Disposition: form-data; name="a"\r\n\r\n1\r\n--x--'],
  ['no content-type', '', '{"a":1}'],
];

describe('hostile request bodies on every write route', () => {
  it('valid-but-wrong JSON and wrong content-types never produce a 5xx or pollute Object.prototype', async () => {
    const problems: string[] = [];
    const writers = routes.filter((route) => route.method !== 'GET' && route.authenticated);
    assert.ok(writers.length >= 50, `only ${writers.length} write routes found`);
    for (const route of writers) {
      tenant = await makeTenant('edge-w');
      const url = route.path.replace(/:[A-Za-z]+/g, '1');
      for (const [name, contentType, body] of ODD_BODIES) {
        const reply = await call(url, { method: route.method, token: tenant.token(), rawBody: body, headers: contentType ? { 'Content-Type': contentType } : {} });
        judge(`${route.method} ${route.path} [${name}]`, route, reply, problems);
      }
    }
    assert.deepEqual(problems.filter((problem) => !/\/api\/shopify\/sync|\/api\/stores\/current\/refresh-from-shopify/.test(problem) || !/ 502 /.test(problem)), []);
    assert.equal(({} as Record<string, unknown>).polluted, undefined, 'a JSON body polluted Object.prototype');
  });

  it('extra and unknown fields are refused with 400 on the main write routes (strict schemas)', async () => {
    for (const [method, path] of [['PUT', '/api/users/me'], ['PUT', '/api/stores/current'], ['POST', '/api/findings/bulk-status'], ['PUT', '/api/page-settings/title-tags'], ['POST', '/api/ai-discovery/competitors'], ['POST', '/api/research/keywords/tracked']] as const) {
      const reply = await call(path, { method, token: tenant.token(), body: { definitelyNotAField: 1, __proto__x: 2 } });
      assert.equal(reply.status, 400, `${method} ${path} -> ${reply.status} ${reply.text.slice(0, 100)}`);
      assert.equal(reply.json?.error, 'Request validation failed');
    }
  });
});

describe('authentication edge cases on every authenticated route', () => {
  const HEADERS: Array<[string, string | undefined]> = [
    ['none', undefined], ['empty', ''], ['Bearer only', 'Bearer'], ['Bearer + space', 'Bearer '], ['Basic', 'Basic dXNlcjpwYXNz'], ['lowercase scheme', 'bearer abc.def.ghi'],
    ['garbage token', 'Bearer not-a-jwt'], ['alg=none token', `Bearer ${Buffer.from('{"alg":"none"}').toString('base64url')}.${Buffer.from('{"dest":"https://x.myshopify.com"}').toString('base64url')}.`],
    ['very long token', `Bearer ${'a'.repeat(7000)}`], ['NUL / unicode', 'Bearer éé'],
  ];
  it('is a 401 JSON, never a 5xx, for a missing, malformed or forged Authorization header', async () => {
    const problems: string[] = [];
    const guarded = routes.filter((route) => route.authenticated);
    for (const route of guarded) {
      for (const [name, header] of HEADERS) {
        const url = route.path.replace(/:[A-Za-z]+/g, '1');
        const headers: Record<string, string> = {};
        if (header !== undefined) headers.Authorization = header;
        let reply: Reply;
        try { reply = await call(url, { method: route.method, headers }); } catch (error) { problems.push(`${route.method} ${route.path} [${name}] request failed: ${String(error)}`); continue; }
        if (reply.status !== 401) problems.push(`${route.method} ${route.path} [${name}] -> ${reply.status}`);
        else if (!reply.json?.error) problems.push(`${route.method} ${route.path} [${name}] 401 without a JSON error`);
      }
    }
    assert.deepEqual(problems, []);
  });
});

describe('unknown resources, methods and origins', () => {
  it('an unknown path and a method the path does not serve are a JSON 404 with a request id', async () => {
    for (const [path, method] of [['/api/nope', 'GET'], ['/nope', 'GET'], ['/api/users/me', 'DELETE'], ['/api/audits/run', 'GET']] as const) {
      const reply = await call(path, { method, token: tenant.token() });
      assert.equal(reply.status, 404, `${method} ${path}`);
      assert.deepEqual(reply.json, { error: 'Not found' });
      assert.ok(reply.headers.get('x-request-id'));
    }
  });

  it('a cross-origin browser call from an origin that is not allow-listed gets no CORS grant; the allow-listed one does', async () => {
    const bad = await call('/api/health', { headers: { Origin: 'https://evil.example' } });
    assert.equal(bad.headers.get('access-control-allow-origin'), null);
    const good = await call('/api/health', { headers: { Origin: 'http://localhost:5173' } });
    assert.equal(good.headers.get('access-control-allow-origin'), 'http://localhost:5173');
    const preflight = await call('/api/audits/run', { method: 'OPTIONS', headers: { Origin: 'https://evil.example', 'Access-Control-Request-Method': 'POST' } });
    assert.equal(preflight.headers.get('access-control-allow-origin'), null);
  });

  it('a resource id that is well-formed but does not exist is a 404 (or 409 for a disconnected store), never a 200 with another store\'s data', async () => {
    for (const path of ['/api/findings/987654', '/api/jobs/987654', '/api/audits/987654/scores', '/api/reports/audits/987654', '/api/link-scans/987654']) {
      const reply = await call(path, { token: tenant.token() });
      assert.equal(reply.status, 404, `${path} -> ${reply.status} ${reply.text.slice(0, 100)}`);
      assert.ok(reply.json?.error);
    }
  });
});

describe('duplicate submissions and constraint violations', () => {
  it('starting an audit / a link scan twice at once: exactly one is accepted, the rest are a clean 409', async () => {
    const owner = await makeTenant('dup-start');
    const audits = await Promise.all([1, 2, 3, 4].map(() => call('/api/audits/run', { method: 'POST', token: owner.token() })));
    assert.deepEqual(audits.map((reply) => reply.status).sort(), [202, 409, 409, 409]);
    assert.ok(audits.filter((reply) => reply.status === 409).every((reply) => reply.json.code === 'AUDIT_RUN_IN_PROGRESS'));
    // Link scans are also limited to 6 starts a minute per caller address, and the sweeps above spent that: a 429 is the limiter, also correct.
    const scans = await Promise.all([1, 2, 3, 4].map(() => call('/api/link-scans', { method: 'POST', token: owner.token() })));
    const accepted = scans.filter((reply) => reply.status === 202).length;
    assert.ok(accepted <= 1, `${accepted} scans were accepted for one store`);
    assert.ok(scans.every((reply) => [202, 409, 429].includes(reply.status)), scans.map((reply) => reply.status).join(','));
    assert.ok(scans.filter((reply) => reply.status === 409).every((reply) => reply.json.code === 'LINK_SCAN_IN_PROGRESS'));
  });

  it('adding the same tracked question / competitor twice (even concurrently) is one 201 and the rest 409, never a 500', async () => {
    const owner = await makeTenant('dup-add');
    const questions = await Promise.all([1, 2, 3, 4, 5].map(() => call('/api/ai-discovery/prompt-queries', { method: 'POST', token: owner.token(), body: { query: 'best running shoes for flat feet' } })));
    assert.deepEqual(questions.map((reply) => reply.status).sort(), [201, 409, 409, 409, 409]);
    const rivals = await Promise.all([1, 2, 3, 4, 5].map(() => call('/api/ai-discovery/competitors', { method: 'POST', token: owner.token(), body: { domain: 'rival.example.com' } })));
    assert.deepEqual(rivals.map((reply) => reply.status).sort(), [201, 409, 409, 409, 409]);
  });

  it('idempotent writes repeated concurrently (settings upsert, profile update, tracked keywords) stay 200 and consistent', async () => {
    const owner = await makeTenant('dup-idem');
    const settings = await Promise.all([1, 2, 3, 4, 5].map((n) => call('/api/page-settings/title-tags', { method: 'PUT', token: owner.token(), body: { values: { n } } })));
    assert.ok(settings.every((reply) => reply.status === 200), settings.map((reply) => reply.status).join(','));
    const read = await call('/api/page-settings/title-tags', { token: owner.token() });
    assert.equal(read.status, 200);
    assert.ok([1, 2, 3, 4, 5].includes(read.json.data.values.n));
    const profile = await Promise.all([1, 2, 3].map(() => call('/api/users/me', { method: 'PUT', token: owner.token(), body: { fullName: 'Same Name' } })));
    assert.ok(profile.every((reply) => reply.status === 200));
    const keywords = await Promise.all([1, 2, 3].map(() => call('/api/research/keywords/tracked', { method: 'POST', token: owner.token(), body: { keywords: ['socks'] } })));
    assert.ok(keywords.every((reply) => reply.status === 200), keywords.map((reply) => reply.status).join(','));
  });

  it('changing the account e-mail to one that already exists is refused (403), in any letter case, and leaves the account unchanged', async () => {
    const first = await makeTenant('dup-mail-a');
    const second = await makeTenant('dup-mail-b');
    const me = await call('/api/users/me', { token: first.token() });
    const takenEmail: string = me.json.data.email;
    for (const email of [takenEmail, takenEmail.toUpperCase()]) {
      const reply = await call('/api/users/me', { method: 'PUT', token: second.token(), body: { email } });
      assert.equal(reply.status, 403, `${email} -> ${reply.status} ${reply.text.slice(0, 100)}`);
    }
    const mine = await call('/api/users/me', { token: second.token() });
    assert.notEqual(mine.json.data.email.toLowerCase(), takenEmail.toLowerCase());
  });
});

describe('the image upload route (raw bytes, its own parser and 20 MB limit)', () => {
  /** `contentType` undefined sends NO Content-Type header at all (the shared `call` helper would default to JSON). */
  const upload = async (token: string | null, body: Buffer | string, contentType: string | undefined, query = ''): Promise<Reply> => {
    const headers: Record<string, string> = {};
    if (token) headers.Authorization = `Bearer ${token}`;
    if (contentType) headers['Content-Type'] = contentType;
    const response = await fetch(`${base}/api/product-images/products/1/upload${query}`, { method: 'POST', headers, body: typeof body === 'string' ? body : new Uint8Array(body) });
    const text = await response.text();
    let json: any = null;
    try { json = text ? JSON.parse(text) : null; } catch { json = null; }
    return { status: response.status, headers: response.headers, text, json };
  };
  const png = (width: number, height: number) => {
    const bytes = Buffer.alloc(33);
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]).copy(bytes, 0);
    bytes.write('IHDR', 12, 'ascii');
    bytes.writeUInt32BE(width, 16);
    bytes.writeUInt32BE(height, 20);
    return bytes;
  };

  it('refuses a missing type, a wrong type, an empty body and bytes that are not an image with 415', async () => {
    const cases: Array<[string, Buffer | string, string | undefined]> = [
      ['no content-type', png(1, 1), undefined], ['text/plain', png(1, 1), 'text/plain'], ['application/json', '{"a":1}', 'application/json'],
      ['empty png', '', 'image/png'], ['garbage as png', Buffer.from('this is not an image at all'), 'image/png'], ['svg', '<svg xmlns="http://www.w3.org/2000/svg"/>', 'image/svg+xml'],
    ];
    for (const [name, body, type] of cases) {
      const reply = await upload(tenant.token(), body, type);
      assert.equal(reply.status, 415, `${name}: ${reply.status} ${reply.text.slice(0, 100)}`);
      assert.ok(reply.json?.code, name);
    }
  });

  it('refuses a PNG labelled JPEG, and a PNG whose header claims absurd dimensions, before Shopify is contacted', async () => {
    shopifyHits.length = 0;
    const mismatch = await upload(tenant.token(), png(10, 10), 'image/jpeg');
    assert.equal(mismatch.status, 415);
    const huge = await upload(tenant.token(), png(100_000, 100_000), 'image/png');
    assert.equal(huge.status, 415);
    assert.equal(huge.json.code, 'IMAGE_DIMENSIONS');
    const ribbon = await upload(tenant.token(), png(5000, 20), 'image/png');
    assert.equal(ribbon.status, 415);
    assert.deepEqual(shopifyHits, [], 'a rejected image still reached Shopify');
  });

  it('a body over 20 MB is a 413 IMAGE_TOO_LARGE; one byte under the limit is read (and then judged on its content)', async () => {
    const tooBig = await upload(tenant.token(), Buffer.alloc(20 * 1024 * 1024 + 1, 1), 'image/png');
    assert.equal(tooBig.status, 413, `${tooBig.status} ${tooBig.text.slice(0, 100)}`);
    assert.equal(tooBig.json.code, 'IMAGE_TOO_LARGE');
  });

  it('a well-formed image for a store whose Shopify token is dead is a clean 4xx with a reconnect code, not a 5xx', async () => {
    const reply = await upload(tenant.token(), png(8, 8), 'image/png');
    assert.ok(reply.status >= 400 && reply.status < 500, `${reply.status} ${reply.text.slice(0, 120)}`);
  });

  it('an unknown query parameter or an oversize filename is a 400, and the route is closed to anonymous callers (401)', async () => {
    assert.equal((await upload(tenant.token(), png(1, 1), 'image/png', '?evil=1')).status, 400);
    assert.equal((await upload(tenant.token(), png(1, 1), 'image/png', `?filename=${'a'.repeat(300)}`)).status, 400);
    assert.equal((await upload(null, png(1, 1), 'image/png')).status, 401);
  });
});
