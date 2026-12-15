// ─── REPRO BG-006: a blank or non-numeric scheduling setting becomes 0 / NaN, and one timer is never released (npm test) ─────
// Expected to FAIL until fixed.
// (a) config/env.ts:259-289 reads STUCK_JOB_RUNNING_MS, STUCK_JOB_QUEUED_MS, AUTO_ANALYSIS_*, WEEKLY_SUMMARY_INTERVAL_MS as
//     `Number(process.env.X ?? default)`. `??` only falls back for an UNSET variable: a variable that is set to "" (an empty
//     Cloudflare `vars` entry, a blank line in .env) gives Number("") = 0, and "abc" gives NaN. STUCK_JOB_RUNNING_MS=0 makes
//     failStuckJobs close EVERY running job on the next cron tick (cut-off = now), so no audit can ever finish; a NaN
//     cut-off makes the statement throw. (promptSweep* in the same file already use `||`.)
// (b) services/auto-analysis.service.ts (the setTimeout for the first sweep) is not unref()'d, unlike the interval right below
//     it and the weekly timer: it holds a Node process open for up to AUTO_ANALYSIS_START_DELAY_MS (5 min) on a graceful stop.
// Fix direction: a small `positiveNumber(name, fallback)` reader that falls back for blank/NaN/<=0 values; `.unref()` the first-sweep timer.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { after, describe, it } from 'node:test';
import './helpers/database.js';
import { env } from '../config/env.js';
import { closeDatabase } from '../db/client.js';
import { startAutoAnalysisScheduler } from '../services/auto-analysis.service.js';

after(() => closeDatabase());

function readSettings(overrides: Record<string, string>) {
  const code = "const { env } = await import('./src/config/env.ts'); console.log(JSON.stringify({ running: env.stuckJobRunningMs, queued: env.stuckJobQueuedMs, cap: env.autoAnalysisMaxPerSweep, interval: env.autoAnalysisIntervalMs }));";
  const result = spawnSync(process.execPath, ['--import', 'tsx', '--import', './src/tests/helpers/test-env.ts', '--input-type=module', '-e', code], {
    cwd: process.cwd(), env: { ...process.env, ...overrides }, encoding: 'utf8',
  });
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout.trim().split('\n').pop()!) as { running: number; queued: number; cap: number; interval: number };
}

describe('BG-006 scheduling settings', () => {
  it('a blank STUCK_JOB_RUNNING_MS keeps the 40-minute default instead of becoming 0', () => {
    const settings = readSettings({ STUCK_JOB_RUNNING_MS: '', STUCK_JOB_QUEUED_MS: '' });
    assert.equal(settings.running, 40 * 60_000, `running cut-off = ${settings.running} ms`);
    assert.equal(settings.queued, 15 * 60_000, `queued cut-off = ${settings.queued} ms`);
  });

  it('a non-numeric AUTO_ANALYSIS_MAX_PER_SWEEP / interval keeps its default instead of NaN', () => {
    const settings = readSettings({ AUTO_ANALYSIS_MAX_PER_SWEEP: 'three', AUTO_ANALYSIS_INTERVAL_MS: '' });
    assert.equal(settings.cap, 3);
    assert.equal(settings.interval, 30 * 60_000);
  });
});

describe('BG-006 timers', () => {
  it('the first auto-analysis sweep timer does not keep the process alive', () => {
    const refd = () => process.getActiveResourcesInfo().filter((resource) => resource === 'Timeout').length;
    const before = refd();
    (env as { autoAnalysisStartDelayMs: number }).autoAnalysisStartDelayMs = 400;
    startAutoAnalysisScheduler();
    assert.equal(refd() - before, 0, 'a ref’d Timeout was left behind by startAutoAnalysisScheduler()');
  });
});
