// ─── CORS: the local-development origins are only allowed in development (npm test) ────────────────────
// The API answers credentialed CORS to the origins in an allow-list. That list always held FRONTEND_URL and, on top of
// it, the two addresses the Vite dev server answers on (http://localhost:5173 and http://127.0.0.1:5173) — in
// production too. A page served from a visitor's OWN machine (a local dev server, a desktop app on that port) is then
// a trusted origin of the production API. Those two belong to development only; staging and production allow
// FRONTEND_URL and nothing else.
//
// What this proves:
//   • allowedCorsOrigins / corsOrigin, the pure pieces app.ts builds the middleware from, decide as described;
//   • in the real app under the test runner (NODE_ENV=test, which is not development) 127.0.0.1:5173 is refused, while
//     localhost:5173 — which is FRONTEND_URL in the test environment — still is allowed;
//   • in a fresh process per setting, the whole wiring: production and staging allow only FRONTEND_URL, an unset
//     NODE_ENV does too (the dev origins are never "on by default"), and development allows both dev origins.
// "Development" here is the standard MOCK_AUTH uses: NODE_ENV is exactly "development". config/env.ts defaults an unset
// NODE_ENV to "development" for its own reasons; that default must not open the dev origins on a server that forgot it.
// Nothing leaves the machine; the children get DOTENV_CONFIG_PATH pointed at a file that does not exist.

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { after, before, describe, it } from 'node:test';
import * as appModule from '../app.js';
import { base, call, startApp, stopApp } from './helpers/qa-auth-shopify.js';

const backendDir = fileURLToPath(new URL('../..', import.meta.url));
const fileUrl = (relative: string) => new URL(relative, import.meta.url).href;

const FRONTEND = 'https://app.example.com';
const LOCALHOST = 'http://localhost:5173';
const LOOPBACK = 'http://127.0.0.1:5173';

/** What the origin callback told the cors middleware about `origin`. */
function decide(allowed: ReadonlySet<string>, origin: string | undefined): { error: Error | null; allow: boolean | undefined } {
  let answer: { error: Error | null; allow: boolean | undefined } | undefined;
  appModule.corsOrigin(allowed)(origin, (error, allow) => { answer = { error, allow }; });
  assert.ok(answer, 'the callback is called, and at once');
  return answer;
}

describe('allowedCorsOrigins', () => {
  it('in production is FRONTEND_URL and nothing else', () => {
    assert.deepEqual([...appModule.allowedCorsOrigins(FRONTEND, false)], [FRONTEND]);
  });

  it('in development is FRONTEND_URL and the two Vite dev origins', () => {
    assert.deepEqual([...appModule.allowedCorsOrigins(FRONTEND, true)].sort(), [FRONTEND, LOCALHOST, LOOPBACK].sort());
  });

  it('holds no empty entry when FRONTEND_URL is blank', () => {
    assert.deepEqual([...appModule.allowedCorsOrigins('', false)], []);
    assert.deepEqual([...appModule.allowedCorsOrigins('', true)].sort(), [LOCALHOST, LOOPBACK].sort());
  });
});

describe('corsOrigin', () => {
  const production = appModule.allowedCorsOrigins(FRONTEND, false);
  const development = appModule.allowedCorsOrigins(FRONTEND, true);

  it('lets a request with no Origin through (curl, the Vite proxy, server to server)', () => {
    assert.deepEqual(decide(production, undefined), { error: null, allow: true });
  });

  it('allows a listed origin and refuses everything else, without raising an error', () => {
    assert.deepEqual(decide(production, FRONTEND), { error: null, allow: true });
    for (const origin of [LOCALHOST, LOOPBACK, 'http://evil.example', 'null', `${FRONTEND}.evil.example`, 'http://app.example.com', `${FRONTEND}/`, 'https://APP.example.com']) {
      assert.deepEqual(decide(production, origin), { error: null, allow: false }, origin);
    }
  });

  it('allows the dev origins only when they are in the list', () => {
    for (const origin of [FRONTEND, LOCALHOST, LOOPBACK]) assert.deepEqual(decide(development, origin), { error: null, allow: true }, origin);
    for (const origin of ['http://localhost:5174', 'https://localhost:5173', 'http://127.0.0.1:5000', 'http://localhost']) {
      assert.deepEqual(decide(development, origin), { error: null, allow: false }, origin);
    }
  });
});

describe('the real app under the test runner (NODE_ENV=test, FRONTEND_URL=http://localhost:5173)', () => {
  before(startApp);
  after(stopApp);

  it('refuses 127.0.0.1:5173: the dev origins are not on outside development', async () => {
    const reply = await call('/api/health', { headers: { Origin: LOOPBACK } });
    assert.equal(reply.headers.get('access-control-allow-origin'), null);
    assert.equal(reply.headers.get('access-control-allow-credentials'), null);
  });

  it('refuses a preflight from 127.0.0.1:5173 too', async () => {
    const response = await fetch(`${base}/api/shopify/disconnect`, {
      method: 'OPTIONS',
      headers: { Origin: LOOPBACK, 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'authorization,content-type' },
    });
    assert.equal(response.headers.get('access-control-allow-origin'), null);
  });

  it('still allows FRONTEND_URL, with credentials', async () => {
    const reply = await call('/api/health', { headers: { Origin: LOCALHOST } });
    assert.equal(reply.headers.get('access-control-allow-origin'), LOCALHOST);
    assert.equal(reply.headers.get('access-control-allow-credentials'), 'true');
  });
});

// ─── The whole wiring, once per NODE_ENV ─────────────────────────────

const ORIGINS = [FRONTEND, LOCALHOST, LOOPBACK, 'http://evil.example'];

/**
 * Starts the real app in a fresh process with `environment`, asks /api/health from each origin, and resolves with
 * what was echoed back in Access-Control-Allow-Origin. The child is stopped as soon as it has answered: waiting for
 * it to wind down on its own only waits for sockets, and an explicit process.exit() while they close crashes Node on
 * Windows. (A child is a few seconds of start-up each, so the cases below run side by side.)
 */
function originsAnsweredIn(environment: Record<string, string | undefined>): Promise<Record<string, string | null>> {
  const code = `
    const { app } = await import(${JSON.stringify(fileUrl('../app.ts'))});
    const server = await new Promise((resolve) => { const listening = app.listen(0, '127.0.0.1', () => resolve(listening)); });
    const { port } = server.address();
    const answers = {};
    for (const origin of ${JSON.stringify(ORIGINS)}) {
      const reply = await fetch('http://127.0.0.1:' + port + '/api/health', { headers: { Origin: origin } });
      answers[origin] = reply.headers.get('access-control-allow-origin');
    }
    console.log('CORS_ANSWERS ' + JSON.stringify(answers));
  `;
  const childEnvironment: Record<string, string | undefined> = { ...process.env, DOTENV_CONFIG_PATH: 'src/tests/helpers/no.env', FRONTEND_URL: FRONTEND, ...environment };
  for (const [key, value] of Object.entries(childEnvironment)) if (value === undefined) delete childEnvironment[key];
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', code], { cwd: backendDir, env: childEnvironment as NodeJS.ProcessEnv, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    const giveUp = setTimeout(() => { child.kill(); reject(new Error(`the child gave no answer in time: ${err}`)); }, 90_000);
    child.stderr.on('data', (chunk) => { err += chunk; });
    child.stdout.on('data', (chunk) => {
      out += chunk;
      const line = out.split('\n').find((text) => text.startsWith('CORS_ANSWERS '));
      if (!line?.endsWith('}')) return;
      clearTimeout(giveUp);
      child.kill();
      resolve(JSON.parse(line.slice('CORS_ANSWERS '.length)));
    });
    child.on('close', () => { clearTimeout(giveUp); reject(new Error(`the child ended without an answer: ${out} ${err}`)); });
  });
}

describe('which origins a whole process answers, by NODE_ENV', () => {
  const frontendOnly = { [FRONTEND]: FRONTEND, [LOCALHOST]: null, [LOOPBACK]: null, 'http://evil.example': null };
  const withDevOrigins = { [FRONTEND]: FRONTEND, [LOCALHOST]: LOCALHOST, [LOOPBACK]: LOOPBACK, 'http://evil.example': null };
  const cases: Array<{ nodeEnv: string | undefined; expected: Record<string, string | null>; why: string }> = [
    { nodeEnv: 'production', expected: frontendOnly, why: 'production allows FRONTEND_URL only' },
    { nodeEnv: 'staging', expected: frontendOnly, why: 'staging allows FRONTEND_URL only' },
    { nodeEnv: undefined, expected: frontendOnly, why: 'a server that forgot NODE_ENV allows FRONTEND_URL only' },
    { nodeEnv: 'Development', expected: frontendOnly, why: 'only the exact word "development" turns the dev origins on' },
    { nodeEnv: 'development', expected: withDevOrigins, why: 'development also allows both Vite dev origins, and still refuses a stranger' },
  ];

  it('is FRONTEND_URL only everywhere but development', async () => {
    const answers = await Promise.all(cases.map((entry) => originsAnsweredIn({ NODE_ENV: entry.nodeEnv })));
    cases.forEach((entry, index) => assert.deepEqual(answers[index], entry.expected, `NODE_ENV=${JSON.stringify(entry.nodeEnv)}: ${entry.why}`));
  });
});
