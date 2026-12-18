// ─── QA · background jobs · the link-scan lifecycle (npm test) ───────────────────────────────────────
// Start / cancel / stuck-sweep / auto-start of link scans (services/link-scan.service.ts, link-scan/engine.ts) against
// the in-memory database and the real app over HTTP. The scan runner is a recording stand-in, so no storefront and no
// external website is ever requested. The scan engine's own crawling is covered by link-scan.test.ts.
// Proves: one active scan per store under concurrency, tenant scoping of read/cancel, the stuck-scan heartbeat
// edges, that a cancelled scan is never turned into 'completed' by a late batch, and the auto-start guards.

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { and, eq, inArray } from 'drizzle-orm';
import { call, makeTenant, startApp, stopApp, type Tenant } from './helpers/qa-inventory-core.js';

const { db } = await import('../db/client.js');
const { env } = await import('../config/env.js');
const { insertReturning } = await import('../db/returning.js');
const { linkScans } = await import('../db/schema.js');
const { useLinkScanStarter, failStuckLinkScans, startAutoLinkScan, startLinkScan } = await import('../services/link-scan.service.js');
const { runLinkScanBatch } = await import('../link-scan/engine.js');

const starts: Array<{ id: number; storeId: number }> = [];
let a: Tenant;
let b: Tenant;

before(async () => {
  await startApp();
  useLinkScanStarter(async (scan) => { starts.push(scan); });
  a = await makeTenant('ls-a');
  b = await makeTenant('ls-b');
});
after(stopApp);

const activeScans = (storeId: number) => db.select().from(linkScans).where(and(eq(linkScans.storeId, storeId), inArray(linkScans.status, ['queued', 'running'])));

describe('POST /api/link-scans', () => {
  it('needs a signed-in merchant', async () => {
    assert.equal((await call('/api/link-scans', { method: 'POST', token: null })).status, 401);
  });

  it('5 simultaneous starts: one 202, four 409 LINK_SCAN_IN_PROGRESS, one runner start', async () => {
    const t = await makeTenant('ls-race');
    const replies = await Promise.all(Array.from({ length: 5 }, () => call('/api/link-scans', { method: 'POST', token: t.token() })));
    const statuses = replies.map((reply) => reply.status).sort();
    assert.deepEqual(statuses, [202, 409, 409, 409, 409], statuses.join(','));
    for (const reply of replies.filter((entry) => entry.status === 409)) assert.equal(reply.json?.error?.code ?? reply.json?.code, 'LINK_SCAN_IN_PROGRESS');
    assert.equal((await activeScans(t.storeId)).length, 1);
    assert.equal(starts.filter((scan) => scan.storeId === t.storeId).length, 1);
  });

  it('another merchant’s storeId is refused and creates nothing', async () => {
    const before = (await db.select().from(linkScans).where(eq(linkScans.storeId, b.storeId))).length;
    const reply = await call(`/api/link-scans?storeId=${b.storeId}`, { method: 'POST', token: a.token() });
    assert.equal(reply.status, 404);
    assert.equal((await db.select().from(linkScans).where(eq(linkScans.storeId, b.storeId))).length, before);
  });

  it('a runner that cannot be started closes the scan out (503) and frees the store', async () => {
    const t = await makeTenant('ls-503');
    useLinkScanStarter(async () => { throw new Error('workflow quota'); });
    try {
      // The service, not HTTP: POST /api/link-scans is limited to 6 per minute per caller address, which the earlier tests have used up.
      await assert.rejects(startLinkScan(t.userId, t.storeId), (error: Error & { statusCode?: number; code?: string }) => error.statusCode === 503 && error.code === 'LINK_SCAN_START_FAILED' && !/workflow quota/.test(error.message));
    } finally {
      useLinkScanStarter(async (scan) => { starts.push(scan); });
    }
    assert.equal((await activeScans(t.storeId)).length, 0);
    // What the Internal Links page shows for the closed-out scan is a fixed sentence, not the runner's own error text.
    const [closedOut] = await db.select().from(linkScans).where(and(eq(linkScans.storeId, t.storeId), eq(linkScans.status, 'failed')));
    assert.equal(closedOut?.error, 'The link scan could not be started. Please try again in a moment.');
    assert.ok((await startLinkScan(t.userId, t.storeId)).id);
  });
});

describe('scan ids belong to one store', () => {
  it('read and cancel of another merchant’s scan are 404, and the scan keeps running', async () => {
    const scan = await insertReturning(linkScans, { storeId: b.storeId, trigger: 'manual', status: 'running' });
    for (const [method, path] of [['GET', `/api/link-scans/${scan.id}`], ['GET', `/api/link-scans/${scan.id}/links`], ['GET', `/api/link-scans/${scan.id}/export`], ['POST', `/api/link-scans/${scan.id}/cancel`]] as const) {
      const reply = await call(path, { method, token: a.token() });
      assert.equal(reply.status, 404, `${method} ${path} -> ${reply.status}`);
    }
    assert.equal((await db.select().from(linkScans).where(eq(linkScans.id, scan.id)))[0]?.status, 'running');
    await db.update(linkScans).set({ status: 'cancelled' }).where(eq(linkScans.id, scan.id));
  });

  it('cancel is idempotent and leaves a finished scan untouched', async () => {
    const t = await makeTenant('ls-cancel');
    const id = (await startLinkScan(t.userId, t.storeId)).id;
    const first = await call(`/api/link-scans/${id}/cancel`, { method: 'POST', token: t.token() });
    assert.equal(first.json.data.status, 'cancelled');
    const second = await call(`/api/link-scans/${id}/cancel`, { method: 'POST', token: t.token() });
    assert.equal(second.status, 200);
    assert.equal(second.json.data.status, 'cancelled');
    await db.update(linkScans).set({ status: 'completed' }).where(eq(linkScans.id, id));
    assert.equal((await call(`/api/link-scans/${id}/cancel`, { method: 'POST', token: t.token() })).json.data.status, 'completed');
  });

  it('a batch that runs after the scan was cancelled does nothing and does not resurrect it', async () => {
    const t = await makeTenant('ls-late');
    const scan = await insertReturning(linkScans, { storeId: t.storeId, trigger: 'manual', status: 'cancelled', finishedAt: new Date() });
    assert.deepEqual(await runLinkScanBatch(scan.id), { done: true });
    assert.equal((await db.select().from(linkScans).where(eq(linkScans.id, scan.id)))[0]?.status, 'cancelled');
  });
});

describe('failStuckLinkScans', () => {
  const NOW = new Date('2026-12-14T10:00:00.000Z');
  it('closes a scan whose heartbeat is older than LINK_SCAN_STUCK_MS, strictly, and nothing else', async () => {
    const mk = async (status: string, updatedAt: Date) => {
      const t = await makeTenant('ls-stuck');
      return (await insertReturning(linkScans, { storeId: t.storeId, trigger: 'schedule', status, updatedAt })).id;
    };
    const edge = await mk('running', new Date(NOW.getTime() - env.linkScanStuckMs));
    const old = await mk('running', new Date(NOW.getTime() - env.linkScanStuckMs - 1));
    const queued = await mk('queued', new Date(NOW.getTime() - env.linkScanStuckMs - 1));
    const done = await mk('completed', new Date(NOW.getTime() - 10 * env.linkScanStuckMs));
    assert.equal(await failStuckLinkScans(NOW), 2);
    const status = Object.fromEntries((await db.select().from(linkScans).where(inArray(linkScans.id, [edge, old, queued, done]))).map((row) => [row.id, row.status]));
    assert.deepEqual(status, { [edge]: 'running', [old]: 'failed', [queued]: 'failed', [done]: 'completed' });
  });

  it('closing a stuck scan frees the store for a new one', async () => {
    const t = await makeTenant('ls-stuck-free');
    await insertReturning(linkScans, { storeId: t.storeId, trigger: 'manual', status: 'running', updatedAt: new Date(NOW.getTime() - env.linkScanStuckMs - 60_000) });
    await assert.rejects(startLinkScan(t.userId, t.storeId), (error: Error & { code?: string }) => error.code === 'LINK_SCAN_IN_PROGRESS');
    await failStuckLinkScans(NOW);
    assert.ok((await startLinkScan(t.userId, t.storeId)).id);
  });
});

describe('startAutoLinkScan (after an audit)', () => {
  const setAuto = (value: boolean) => { (env as { linkScanAuto: boolean }).linkScanAuto = value; };
  const was = env.linkScanAuto;
  after(() => setAuto(was));

  it('does nothing while LINK_SCAN_AUTO is off (the test default)', async () => {
    setAuto(false);
    const t = await makeTenant('ls-auto-off');
    assert.equal(await startAutoLinkScan(t.storeId), false);
    assert.equal((await db.select().from(linkScans).where(eq(linkScans.storeId, t.storeId))).length, 0);
  });

  it('starts one scan, and a second concurrent call, an active scan, and a recent scan all decline', async () => {
    setAuto(true);
    const t = await makeTenant('ls-auto-on');
    const results = await Promise.all([startAutoLinkScan(t.storeId), startAutoLinkScan(t.storeId), startAutoLinkScan(t.storeId)]);
    assert.equal(results.filter(Boolean).length, 1, JSON.stringify(results));
    assert.equal((await db.select().from(linkScans).where(eq(linkScans.storeId, t.storeId))).length, 1);
    await db.update(linkScans).set({ status: 'completed' }).where(eq(linkScans.storeId, t.storeId));
    assert.equal(await startAutoLinkScan(t.storeId), false, 'the last scan is newer than LINK_SCAN_AUTO_MIN_HOURS');
    await db.update(linkScans).set({ createdAt: new Date(Date.now() - (env.linkScanAutoMinHours + 1) * 3_600_000) }).where(eq(linkScans.storeId, t.storeId));
    assert.equal(await startAutoLinkScan(t.storeId), true, 'old enough: a new one starts');
  });

  it('a disconnected store gets none, and the call never throws', async () => {
    setAuto(true);
    assert.equal(await startAutoLinkScan(987_654_321), false);
  });
});
