// ─── REPRO AS-005: three small hardening gaps around the auth surface ────────────────────────────────
//   a) config/env.ts: `mockAuthEnabled` is `(NODE_ENV ?? 'development') === 'development' && MOCK_AUTH === 'true'`.
//      A process started with NO NODE_ENV at all (a bare `node`/pm2 launch, a container that forgot it) is treated
//      as development, so a stray MOCK_AUTH=true there signs EVERY request in as user 1. The Worker and the
//      production pm2 file set NODE_ENV explicitly, which is the only thing standing between this and an open API.
//   b) app.ts never calls app.disable('x-powered-by'), so every Node response announces "Express".
//   c) lib/logger.ts describeError()/redact() masks e-mail addresses and MySQL quoted values only. A Shopify access
//      token (shpat_/shprt_), a bearer/ID token (JWT) or an OAuth `code=` that ends up inside an error message
//      (a library's message, a URL in a fetch failure) is written to the log verbatim.
//
// EXPECTED behaviour, asserted below. These tests FAIL today; they are the acceptance tests for the fix.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { after, before, describe, it } from 'node:test';
import { call, startApp, stopApp } from './helpers/qa-auth-shopify.js';

const { describeError } = await import('../lib/logger.js');

const backendDir = fileURLToPath(new URL('../..', import.meta.url));

describe('AS-005a: MOCK_AUTH needs NODE_ENV to say "development" out loud', () => {
  it('NODE_ENV unset + MOCK_AUTH=true does not switch authentication off', () => {
    const envUrl = new URL('../config/env.ts', import.meta.url).href;
    const code = `const m = await import(${JSON.stringify(envUrl)}); console.log(JSON.stringify({ mock: m.env.mockAuthEnabled }));`;
    const childEnv: Record<string, string | undefined> = { ...process.env, MOCK_AUTH: 'true', DOTENV_CONFIG_PATH: 'src/tests/helpers/no.env' };
    delete childEnv.NODE_ENV;
    const result = spawnSync(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', code], { cwd: backendDir, env: childEnv as NodeJS.ProcessEnv, encoding: 'utf8', timeout: 60_000 });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(JSON.parse(result.stdout.trim().split('\n').pop()!).mock, false, 'every request would be user 1');
  });
});

describe('AS-005b: no framework banner', () => {
  before(startApp);
  after(stopApp);
  it('responses carry no X-Powered-By header', async () => {
    const reply = await call('/api/health');
    assert.equal(reply.headers.get('x-powered-by'), null);
  });
});

describe('AS-005c: the log redactor knows what a credential looks like', () => {
  const secrets = {
    // Split so the line is not shaped like a real token: GitHub push protection (rightly) blocks one that looks real.
    'a Shopify access token': 'shp' + 'at_0123456789abcdef0123456789abcdef',
    'a Shopify refresh token': 'shp' + 'rt_0123456789abcdef0123456789abcdef',
    'a JWT / ID token': 'eyJhbGciOiJIUzI1NiJ9.eyJkZXN0IjoiaHR0cHM6Ly94Lm15c2hvcGlmeS5jb20ifQ.c2lnbmF0dXJlc2lnbmF0dXJlc2lnbmF0dXJl',
    'an OAuth code in a URL': 'https://x.myshopify.com/cb?code=0123456789abcdef0123456789abcdef&hmac=',
  };
  for (const [name, secret] of Object.entries(secrets)) {
    it(`does not write ${name} to the log`, () => {
      const line = describeError(new Error(`upstream said no for ${secret} (retrying)`));
      const needle = name === 'an OAuth code in a URL' ? '0123456789abcdef0123456789abcdef' : secret;
      assert.ok(!line.includes(needle), `leaked: ${line}`);
    });
  }
});
