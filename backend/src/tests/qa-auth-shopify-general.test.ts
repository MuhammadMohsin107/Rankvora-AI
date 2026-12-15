// ─── QA auth/shopify: CORS, rate limits, error leakage, MOCK_AUTH, logging (npm test) ─
// The cross-cutting protections around the Shopify auth surface, proven on the real app (app.ts) over HTTP, plus —
// for anything that is decided once at process start (NODE_ENV, MOCK_AUTH, isDev) — a fresh child process per
// setting, because config/env.ts is read at import time. Nothing leaves the machine; no real credential is read
// (the children get DOTENV_CONFIG_PATH pointed at a file that does not exist).

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { after, before, describe, it } from 'node:test';
import { base, call, closeDatabase, makeTenant, startApp, stopApp, webhookSignature } from './helpers/qa-auth-shopify.js';

void closeDatabase;
const backendDir = fileURLToPath(new URL('../..', import.meta.url));
const fileUrl = (relative: string) => new URL(relative, import.meta.url).href;

/** Runs `code` (an ES module body) in a fresh process with the given environment, and returns its last stdout line. */
function inFreshProcess(code: string, environment: Record<string, string | undefined>): string {
  const childEnvironment: Record<string, string | undefined> = { ...process.env, DOTENV_CONFIG_PATH: 'src/tests/helpers/no.env', ...environment };
  for (const [key, value] of Object.entries(childEnvironment)) if (value === undefined) delete childEnvironment[key];
  const result = spawnSync(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', code], { cwd: backendDir, env: childEnvironment as NodeJS.ProcessEnv, encoding: 'utf8', timeout: 60_000 });
  assert.equal(result.status, 0, `child failed: ${result.stderr}`);
  return result.stdout.trim().split('\n').pop()!;
}

const envProbe = `const m = await import(${JSON.stringify(fileUrl('../config/env.ts'))}); console.log(JSON.stringify({ node: m.env.nodeEnv, mock: m.env.mockAuthEnabled, isDev: m.isDev }));`;

describe('MOCK_AUTH can never switch on outside development', () => {
  for (const nodeEnv of ['production', 'test', 'staging', 'preview', 'PRODUCTION', '']) {
    it(`NODE_ENV=${JSON.stringify(nodeEnv)} with MOCK_AUTH=true keeps authentication ON`, () => {
      const out = JSON.parse(inFreshProcess(envProbe, { NODE_ENV: nodeEnv, MOCK_AUTH: 'true' }));
      assert.equal(out.mock, false, JSON.stringify(out));
    });
  }

  it('is on only for NODE_ENV=development AND MOCK_AUTH=true (the documented developer switch)', () => {
    assert.equal(JSON.parse(inFreshProcess(envProbe, { NODE_ENV: 'development', MOCK_AUTH: 'true' })).mock, true);
    assert.equal(JSON.parse(inFreshProcess(envProbe, { NODE_ENV: 'development', MOCK_AUTH: 'false' })).mock, false);
    assert.equal(JSON.parse(inFreshProcess(envProbe, { NODE_ENV: 'development', MOCK_AUTH: 'TRUE' })).mock, false, 'only the exact string "true"');
    assert.equal(JSON.parse(inFreshProcess(envProbe, { NODE_ENV: 'development', MOCK_AUTH: undefined })).mock, false);
  });
});

describe('the error handler in production', () => {
  const handlerProbe = `
    console.error = () => {};
    const { errorHandler, ApiError } = await import(${JSON.stringify(fileUrl('../middleware/error.ts'))});
    const results = [];
    for (const error of [
      new Error('Failed query: insert into users (email) values (?)\\nparams: owner@example.test,shpat_secret_token_value'),
      Object.assign(new Error('connect ECONNREFUSED 10.1.2.3:3306'), { code: 'ECONNREFUSED' }),
      new ApiError(409, 'A clear, user-facing message', 'SOME_CODE'),
    ]) {
      const res = { locals: {}, statusCode: 0, status(code) { this.statusCode = code; return this; }, json(body) { results.push({ status: this.statusCode, body }); }, setHeader() {} };
      errorHandler(error, { method: 'GET', originalUrl: '/api/x?token=abc', requestId: 'rid-1' }, res, () => {});
    }
    console.log(JSON.stringify(results));
  `;

  it('answers an unexpected failure with a generic 500 and the request id — no message, SQL, host, stack or token', () => {
    const [sql, network, api] = JSON.parse(inFreshProcess(handlerProbe, { NODE_ENV: 'production' })) as Array<{ status: number; body: Record<string, unknown> }>;
    for (const entry of [sql!, network!]) {
      assert.equal(entry.status, 500);
      assert.deepEqual(Object.keys(entry.body).sort(), ['error', 'requestId']);
      assert.equal(entry.body.error, 'Internal server error');
      assert.doesNotMatch(JSON.stringify(entry.body), /Failed query|owner@example|shpat_|ECONNREFUSED|10\.1\.2\.3|\bat \w+/);
    }
    assert.deepEqual(api!.body, { error: 'A clear, user-facing message', code: 'SOME_CODE' });
  });
});

// ─── Over HTTP ───────────────────────────────────────────────────────

describe('CORS allow-list and sign-in rate limit (real app)', () => {
  before(startApp);
  after(stopApp);

  it('echoes the frontend origin with credentials, and no other origin', async () => {
    const allowed = await call('/api/health', { headers: { Origin: 'http://localhost:5173' } });
    assert.equal(allowed.headers.get('access-control-allow-origin'), 'http://localhost:5173');
    assert.equal(allowed.headers.get('access-control-allow-credentials'), 'true');
    assert.equal(allowed.headers.get('vary')?.includes('Origin'), true);
    for (const origin of ['http://evil.example', 'null', 'http://localhost:5173.evil.example', 'https://localhost:5173', 'http://localhost:5000', 'https://admin.shopify.com', 'https://x.myshopify.com']) {
      const reply = await call('/api/health', { headers: { Origin: origin } });
      assert.equal(reply.headers.get('access-control-allow-origin'), null, origin);
      assert.equal(reply.headers.get('access-control-allow-credentials'), null, origin);
    }
  });

  it('answers a preflight from a foreign origin without granting anything, and one from the app with only what it needs', async () => {
    const foreign = await fetch(`${base}/api/shopify/disconnect`, { method: 'OPTIONS', headers: { Origin: 'http://evil.example', 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'authorization,content-type' } });
    assert.equal(foreign.headers.get('access-control-allow-origin'), null);
    assert.equal(foreign.headers.get('access-control-allow-methods'), null);
    const own = await fetch(`${base}/api/shopify/disconnect`, { method: 'OPTIONS', headers: { Origin: 'http://localhost:5173', 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'authorization,content-type' } });
    assert.equal(own.status, 204);
    assert.equal(own.headers.get('access-control-allow-origin'), 'http://localhost:5173');
  });

  it('webhooks and the OAuth callback work with no Origin at all (server-to-server / browser redirect), so CORS cannot block Shopify', async () => {
    const tenant = await makeTenant('cors');
    const raw = JSON.stringify({ current: ['read_products'] });
    const reply = await call('/api/shopify/webhooks/app-scopes-update', { method: 'POST', rawBody: raw, headers: { 'X-Shopify-Hmac-Sha256': webhookSignature(raw), 'X-Shopify-Shop-Domain': tenant.shop } });
    assert.equal(reply.status, 200);
    assert.equal((await call('/api/shopify/callback')).status, 302);
  });

  it('POST /api/auth/shopify/embedded is limited to 30 a minute per caller: the 31st is a 429 with Retry-After and a generic message', async () => {
    const statuses: number[] = [];
    let last: Awaited<ReturnType<typeof call>> | undefined;
    for (let i = 0; i < 32; i += 1) {
      last = await call('/api/auth/shopify/embedded', { method: 'POST', headers: { 'X-Forwarded-For': '203.0.113.9' } });
      statuses.push(last.status);
    }
    assert.deepEqual(statuses.slice(0, 30), Array(30).fill(401), 'refused as unauthenticated, not yet throttled');
    assert.deepEqual(statuses.slice(30), [429, 429]);
    assert.equal(last!.json.code, 'RATE_LIMITED');
    assert.ok(Number(last!.headers.get('retry-after')) >= 1);
    assert.doesNotMatch(last!.text, /30|embedded|limit of/i, 'the response does not reveal the limit');
    // Another caller is not locked out by it.
    const other = await call('/api/auth/shopify/embedded', { method: 'POST', headers: { 'X-Forwarded-For': '203.0.113.77' } });
    assert.equal(other.status, 401);
  });

  it('a 401 / 404 / 400 never carries a stack, SQL, file path or secret', async () => {
    const tenant = await makeTenant('leak');
    const replies = [
      await call('/api/shopify/status'),
      await call('/api/shopify/status', { token: 'a.b.c' }),
      await call('/api/shopify/status?storeId=abc', { token: tenant.token() }),
      await call('/api/shopify/status?storeId=99999999', { token: tenant.token() }),
      await call('/api/does-not-exist'),
      await call('/api/shopify/install?shop=evil.example', { token: tenant.token() }),
    ];
    for (const reply of replies) {
      assert.doesNotMatch(reply.text, /node_modules|\.ts:\d|at \w+ \(|Failed query|select .* from|SQLITE|secret|shpat_/i, reply.text);
    }
  });
});
