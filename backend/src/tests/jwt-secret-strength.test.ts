// ─── JWT_ACCESS_SECRET: a production server will not start with a short one (npm test) ──────────────────
// Access tokens are signed with JWT_ACCESS_SECRET, and `required()` only asked that it be present: a one-character
// secret was accepted in production. A short secret can be guessed offline from any single token, and whoever has it
// can sign a token for any user. So in production the secret must be at least 32 characters, and the server says so at
// start-up, by the variable's name and the minimum, without ever printing the value.
//
// Only NODE_ENV=production is held to it. The test suite, local development and anything else keep working with the
// short throwaway secrets they use today (the test environment's own is 51 characters long, and is never refused here).
//
// What this proves: the pure check (checkedJwtSecret), and — in a fresh process per setting, because config/env.ts is
// read once at import — that importing the config really does fail in production with a short secret, and does not
// anywhere else. Nothing leaves the machine; the children get DOTENV_CONFIG_PATH pointed at a file that does not exist.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';
import * as config from '../config/env.js';

const { MIN_JWT_SECRET_LENGTH, checkedJwtSecret } = config;

const backendDir = fileURLToPath(new URL('../..', import.meta.url));
const configUrl = new URL('../config/env.ts', import.meta.url).href;

// Distinctive enough that finding it in an error message could only mean the value was printed.
const secretOf = (length: number) => 'qa-secret-'.repeat(8).slice(0, length);

describe('checkedJwtSecret', () => {
  it('asks for at least 32 characters', () => {
    assert.equal(MIN_JWT_SECRET_LENGTH, 32);
  });

  it('refuses a secret shorter than that in production, naming the variable and the minimum', () => {
    for (const length of [1, 8, 16, 31]) {
      assert.throws(
        () => checkedJwtSecret(secretOf(length), 'production'),
        (error: Error) => /JWT_ACCESS_SECRET/.test(error.message) && /\b32\b/.test(error.message),
        `${length} characters`,
      );
    }
  });

  it('never prints the secret, or any part of it, in the refusal', () => {
    const secret = secretOf(20);
    try {
      checkedJwtSecret(secret, 'production');
      assert.fail('a 20-character secret was accepted in production');
    } catch (error) {
      const message = (error as Error).message;
      assert.match(message, /JWT_ACCESS_SECRET/, 'it is the refusal that was raised, not some other failure');
      assert.ok(!message.includes(secret), message);
      assert.ok(!message.includes(secret.slice(0, 8)), message);
      assert.ok(!/\b20\b/.test(message), 'nor says how long it is');
    }
  });

  it('accepts one of 32 characters or more in production, and returns it as it was', () => {
    for (const length of [32, 33, 64, 96]) {
      const secret = secretOf(length).padEnd(length, 'x');
      assert.equal(checkedJwtSecret(secret, 'production'), secret, `${length} characters`);
    }
  });

  it('holds nothing but production to it', () => {
    for (const nodeEnv of ['development', 'test', 'staging', 'preview', 'Production', 'PRODUCTION', '', undefined]) {
      assert.equal(checkedJwtSecret('short', nodeEnv), 'short', JSON.stringify(nodeEnv));
    }
  });

  it('accepts the secret the test environment itself uses', () => {
    assert.equal(checkedJwtSecret(process.env.JWT_ACCESS_SECRET!, 'production'), process.env.JWT_ACCESS_SECRET);
  });
});

describe('importing the configuration', () => {
  /** Imports config/env.ts in a fresh process with `environment`; returns whether it loaded, and what it printed on stderr. */
  function importIn(environment: Record<string, string | undefined>): { loaded: boolean; stderr: string; stdout: string } {
    const childEnvironment: Record<string, string | undefined> = { ...process.env, DOTENV_CONFIG_PATH: 'src/tests/helpers/no.env', ...environment };
    for (const [key, value] of Object.entries(childEnvironment)) if (value === undefined) delete childEnvironment[key];
    const code = `await import(${JSON.stringify(configUrl)}); console.log('LOADED');`;
    const result = spawnSync(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', code], { cwd: backendDir, env: childEnvironment as NodeJS.ProcessEnv, encoding: 'utf8', timeout: 60_000 });
    return { loaded: result.status === 0 && result.stdout.includes('LOADED'), stderr: result.stderr, stdout: result.stdout };
  }

  it('fails in production with a short secret, saying which variable and how long it must be, and not what it was', () => {
    const secret = secretOf(31);
    const outcome = importIn({ NODE_ENV: 'production', JWT_ACCESS_SECRET: secret });
    assert.equal(outcome.loaded, false, 'the server started with a 31-character secret');
    assert.match(outcome.stderr, /JWT_ACCESS_SECRET/);
    assert.match(outcome.stderr, /\b32\b/);
    assert.ok(!outcome.stderr.includes(secret) && !outcome.stdout.includes(secret), 'the secret was printed');
  });

  it('loads in production with a secret of 32 characters', () => {
    const outcome = importIn({ NODE_ENV: 'production', JWT_ACCESS_SECRET: secretOf(32) });
    assert.equal(outcome.loaded, true, outcome.stderr);
  });

  it('still reports a missing secret by name, as before', () => {
    const outcome = importIn({ NODE_ENV: 'production', JWT_ACCESS_SECRET: undefined });
    assert.equal(outcome.loaded, false);
    assert.match(outcome.stderr, /Missing required environment variable: JWT_ACCESS_SECRET/);
  });

  for (const nodeEnv of ['development', 'test', 'staging', undefined]) {
    it(`loads with a short secret when NODE_ENV is ${JSON.stringify(nodeEnv)}`, () => {
      const outcome = importIn({ NODE_ENV: nodeEnv, JWT_ACCESS_SECRET: 'short' });
      assert.equal(outcome.loaded, true, outcome.stderr);
    });
  }
});
