/**
 * REPRO DI-004 (hardening, P3): MOCK_AUTH fails OPEN when NODE_ENV is simply absent.
 *
 * config/env.ts: mockAuthEnabled = (process.env.NODE_ENV ?? 'development') === 'development' && MOCK_AUTH === 'true'.
 * A process that never had NODE_ENV set (a Node host, a container, a systemd unit) and has MOCK_AUTH=true
 * in its environment authenticates EVERY request as user 1. Production Cloudflare envs pin
 * NODE_ENV=production and deploy.sh greps .env, so this needs a second mistake - but "absent" should not
 * mean "development" for a switch that disables authentication.
 *
 * EXPECTED (after fix): requires an explicit NODE_ENV=development. ACTUAL: true. Expected to FAIL until fixed.
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { describe, it } from 'node:test';

const backend = path.resolve(import.meta.dirname, '../..');

describe('DI-004 MOCK_AUTH without NODE_ENV', () => {
  it('does not switch authentication off when NODE_ENV is not set', () => {
    const env: NodeJS.ProcessEnv = {
      PATH: process.env.PATH, SystemRoot: process.env.SystemRoot,
      JWT_ACCESS_SECRET: 'test-access-secret-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', DATABASE_PATH: ':memory:',
      DOTENV_CONFIG_PATH: 'src/tests/helpers/no.env', MOCK_AUTH: 'true',
    };
    const result = spawnSync(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', "import { env } from './src/config/env.ts'; console.log('RESULT=' + env.mockAuthEnabled + ' nodeEnv=' + env.nodeEnv);"], { cwd: backend, env, encoding: 'utf8', timeout: 60_000 });
    const match = /RESULT=(true|false)/.exec(result.stdout ?? '');
    assert.ok(match, result.stderr?.slice(0, 300));
    assert.equal(match[1], 'false', `MOCK_AUTH is ON with NODE_ENV unset (${result.stdout.trim()})`);
  });
});
