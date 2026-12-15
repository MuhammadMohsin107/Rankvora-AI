/**
 * QA data-integrity: development shortcuts (MOCK_AUTH, the local seed) cannot be switched on in a
 * production-shaped configuration, and the seed writes no invented merchant data.
 *
 * config/env.ts is evaluated at import, so each configuration is tried in a child process with a
 * scrubbed environment (in-memory database, no .env, no real credentials, no network used).
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';

const backend = path.resolve(import.meta.dirname, '../..');

function mockAuthFor(extra: Record<string, string | undefined>): boolean {
  const env: NodeJS.ProcessEnv = {
    PATH: process.env.PATH,
    SystemRoot: process.env.SystemRoot,
    JWT_ACCESS_SECRET: 'test-access-secret-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
    DATABASE_PATH: ':memory:',
    DOTENV_CONFIG_PATH: 'src/tests/helpers/no.env',
  };
  for (const [key, value] of Object.entries(extra)) if (value !== undefined) env[key] = value;
  const result = spawnSync(
    process.execPath,
    ['--import', 'tsx', '--input-type=module', '-e', "import { env } from './src/config/env.ts'; console.log('RESULT=' + env.mockAuthEnabled);"],
    { cwd: backend, env, encoding: 'utf8', timeout: 60_000 },
  );
  const match = /RESULT=(true|false)/.exec(result.stdout ?? '');
  assert.ok(match, `could not evaluate env.ts: ${result.stderr?.slice(0, 400)} ${result.stdout?.slice(0, 200)}`);
  return match[1] === 'true';
}

describe('MOCK_AUTH is development-only', () => {
  it('is off for production, staging, test and any other NODE_ENV even with MOCK_AUTH=true', () => {
    for (const nodeEnv of ['production', 'staging', 'test', 'preview', 'Production', '']) {
      assert.equal(mockAuthFor({ NODE_ENV: nodeEnv, MOCK_AUTH: 'true' }), false, `NODE_ENV=${JSON.stringify(nodeEnv)} must not allow MOCK_AUTH`);
    }
  });

  it('is off in development unless MOCK_AUTH is exactly "true"', () => {
    for (const flag of [undefined, 'false', '1', 'TRUE', 'yes', ' true']) {
      assert.equal(mockAuthFor({ NODE_ENV: 'development', MOCK_AUTH: flag }), false, `MOCK_AUTH=${JSON.stringify(flag)}`);
    }
    assert.equal(mockAuthFor({ NODE_ENV: 'development', MOCK_AUTH: 'true' }), true, 'control: the documented local-dev switch still works');
  });

  it('the test environment pins NODE_ENV=test and MOCK_AUTH=false', () => {
    assert.equal(process.env.NODE_ENV, 'test');
    assert.equal(process.env.MOCK_AUTH, 'false');
  });

  it('deploy.sh refuses MOCK_AUTH=true and every deployable wrangler environment pins NODE_ENV=production', () => {
    const deploy = readFileSync(path.join(backend, 'deploy.sh'), 'utf8');
    assert.match(deploy, /MOCK_AUTH=true.*fail/s);
    const wrangler = readFileSync(path.join(backend, 'wrangler.jsonc'), 'utf8');
    const environments = [...wrangler.matchAll(/"(staging|production)":\s*\{[\s\S]*?"NODE_ENV":\s*"(\w+)"/g)];
    assert.deepEqual(environments.map((m) => [m[1], m[2]]), [['staging', 'production'], ['production', 'production']]);
    assert.ok(!/MOCK_AUTH/.test(wrangler), 'MOCK_AUTH must never be a wrangler var');
  });
});

describe('the local seed script', () => {
  const seed = readFileSync(path.join(backend, 'src/scripts/seed-local.ts'), 'utf8');

  it('refuses to run unless the API itself would accept MOCK_AUTH', () => {
    assert.match(seed, /if \(!env\.mockAuthEnabled\)[\s\S]{0,200}process\.exit\(1\)/);
  });

  it('writes no audit, finding, score, product or metric: only one user and one empty workspace', () => {
    const tables = [...seed.matchAll(/db\s*\.insert\((\w+)\)/g)].map((m) => m[1]).sort();
    assert.deepEqual(tables, ['stores', 'users']);
    assert.ok(!/audits|findings|auditScores|promptChecks|pagespeed/i.test(seed.replace(/\/\*[\s\S]*?\*\//, '')), 'the seed must not touch audit data');
  });

  it('is not reachable from any production npm script', () => {
    const pkg = JSON.parse(readFileSync(path.join(backend, 'package.json'), 'utf8')) as { scripts: Record<string, string> };
    const users = Object.entries(pkg.scripts).filter(([, command]) => /seed-local|db:seed/.test(command)).map(([name]) => name);
    assert.deepEqual(users, ['db:seed:local']);
    const deploy = readFileSync(path.join(backend, 'deploy.sh'), 'utf8');
    assert.ok(!/seed/.test(deploy), 'deploy.sh must not run a seed');
  });

  it('no application code path creates a "seed" audit', () => {
    const sources = ['src/audit-engine/runner.ts', 'src/services/job.service.ts', 'src/services/audit.service.ts', 'src/worker.ts'];
    for (const file of sources) {
      const text = readFileSync(path.join(backend, file), 'utf8');
      assert.ok(!/source:\s*'seed'/.test(text), `${file} writes a seed audit`);
    }
  });
});
