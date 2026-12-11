// ─── What the Reports page reads (npm test) ──────────────────────────
// Which analyses can be listed, opened, compared and exported; what a comparison says is new, gone
// or unknown; and the rule that nothing of a different Shopify store is ever read or measured
// against. Runs on the in-memory database built from the D1 migration. Every row is the test's own.

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import jwt from 'jsonwebtoken';
import './helpers/database.js';
import { env } from '../config/env.js';
import { db } from '../db/client.js';
import { insertReturning } from '../db/returning.js';
import { auditScores, audits, findings, shopifyConnections, stores, users } from '../db/schema.js';
import { ApiError } from '../middleware/error.js';
import { getReportAudit, getReportAudits, getReportComparison, getReportCsv } from '../services/report.service.js';

let counter = 0;

/** A merchant, their store and — unless `shop` is null — its live Shopify connection. */
async function owner(shop?: string | null) {
  counter += 1;
  const user = await insertReturning(users, { fullName: 'Test', email: `reports${counter}@example.com` });
  const store = await insertReturning(stores, {
    ownerId: user.id, workspaceName: 'W', name: `Reports ${counter}`, url: 'https://r.example', platform: 'Shopify',
    industry: 'x', country: 'PK', timezone: 'UTC', currency: 'PKR',
  });
  const domain = shop === undefined ? `reports-${process.pid}-${counter}.myshopify.com` : shop;
  if (domain) await db.insert(shopifyConnections).values({ storeId: store.id, shopDomain: domain, accessTokenEncrypted: 'x', scope: 'x' });
  return { user, store, shop: domain };
}

const day = (n: number) => new Date(Date.UTC(2026, 9, n));

async function audit(storeId: number, shop: string | null, at: number, overall: number, metadata: Record<string, unknown> = {}) {
  return insertReturning(audits, {
    storeId, overallScore: overall, runAt: day(at),
    metadata: { ...(shop ? { shopDomain: shop } : {}), ...metadata },
  });
}

function issue(auditId: number, title: string, over: Partial<typeof findings.$inferInsert> = {}) {
  return db.insert(findings).values({
    auditId, pillar: 'seo', subPillar: 'title-tags', title, severity: 'high',
    affectedCount: 1, affectedLabel: 'page', why: 'w', recommendation: 'r', ...over,
  });
}

function score(auditId: number, pillar: string, subPillar: string | null, value: number, details: Record<string, unknown> = { status: 'ok' }) {
  return db.insert(auditScores).values({ auditId, pillar, subPillar, score: value, details });
}

const refusedWith = (code: string) => (error: unknown) => error instanceof ApiError && error.code === code;

describe('the previous analysis a change is measured against', () => {
  it('is never one of a different Shopify store', async () => {
    const { user, store, shop } = await owner();
    // The history of a shop that was connected before this one.
    await audit(store.id, 'old-shop.myshopify.com', 1, 90);
    await audit(store.id, shop, 2, 40);

    const { csv } = await getReportCsv(user.id, { storeId: store.id });
    assert.match(csv, /Compared with,No earlier audit/);
    assert.match(csv, /Previous overall score,\r\n/);
  });

  it('skips past any number of other-shop runs to the same shop’s last one', async () => {
    const { user, store, shop } = await owner();
    await audit(store.id, shop, 1, 30);
    for (let at = 2; at < 16; at += 1) await audit(store.id, 'other.myshopify.com', at, 90);
    await audit(store.id, shop, 20, 45);

    const { csv } = await getReportCsv(user.id, { storeId: store.id });
    assert.match(csv, /Previous overall score,30\r\n/);
    assert.match(csv, /Change,\+15\r\n/);
  });

  it('skips a run that measured nothing', async () => {
    const { user, store, shop } = await owner();
    await audit(store.id, shop, 1, 50);
    await audit(store.id, shop, 2, 0, { overallAvailable: false });
    await audit(store.id, shop, 3, 60);

    const { previous } = await getReportComparison(user.id, {}, store.id);
    assert.equal(previous?.overallScore, 50);
  });

  it('refuses to export another shop’s analysis, by id or as the latest', async () => {
    const { user, store } = await owner();
    const other = await audit(store.id, 'old-shop.myshopify.com', 1, 90);

    await assert.rejects(getReportCsv(user.id, { storeId: store.id, auditId: other.id }), refusedWith('AUDIT_STALE_STORE'));
    await assert.rejects(getReportCsv(user.id, { storeId: store.id }), refusedWith('AUDIT_STALE_STORE'));
    await assert.rejects(getReportComparison(user.id, {}, store.id), refusedWith('AUDIT_STALE_STORE'));
  });

  it('exports against the analysis the merchant chose', async () => {
    const { user, store, shop } = await owner();
    const first = await audit(store.id, shop, 1, 30);
    await audit(store.id, shop, 2, 50);
    const third = await audit(store.id, shop, 3, 70);

    const { csv } = await getReportCsv(user.id, { storeId: store.id, auditId: third.id, previousId: first.id });
    assert.match(csv, /Previous overall score,30\r\n/);
    assert.match(csv, /Change,\+40\r\n/);
  });

  it('leaves "not checked" notes out of the export’s issues', async () => {
    const { user, store, shop } = await owner();
    const run = await audit(store.id, shop, 1, 50);
    await issue(run.id, 'Real issue');
    await issue(run.id, 'Could not read a file', { details: { notChecked: true } });

    const { csv } = await getReportCsv(user.id, { storeId: store.id });
    assert.match(csv, /Issues found,1\r\n/);
    assert.doesNotMatch(csv, /Could not read a file/);
  });
});

describe('the list of analyses', () => {
  it('holds only the connected shop’s, newest first, with honest scores and counts', async () => {
    const { user, store, shop } = await owner();
    const legacy = await audit(store.id, null, 1, 20);
    await audit(store.id, 'old-shop.myshopify.com', 2, 99);
    const unmeasured = await audit(store.id, shop, 3, 0, { overallAvailable: false });
    const latest = await audit(store.id, shop!.toUpperCase(), 4, 80);
    await issue(latest.id, 'A', { severity: 'critical' });
    await issue(latest.id, 'B');
    await issue(latest.id, 'Hidden pillar issue', { pillar: 'cro', subPillar: 'trust' });
    await issue(latest.id, 'Note', { details: { notChecked: true } });
    // A seeded fixture is never a result to show.
    await insertReturning(audits, { storeId: store.id, overallScore: 5, runAt: day(5), source: 'seed' });

    const list = await getReportAudits(user.id, { limit: 50, exclude: 'cro' }, store.id);
    assert.equal(list.total, 3);
    assert.deepEqual(
      list.items.map((item) => [item.id, item.overallScore, item.issues, item.critical]),
      [[latest.id, 80, 2, 1], [unmeasured.id, null, 0, 0], [legacy.id, 20, 0, 0]],
    );
  });

  it('counts issues across more analyses than one statement can name', async () => {
    const { user, store, shop } = await owner();
    for (let index = 0; index < 100; index += 1) {
      const run = await insertReturning(audits, { storeId: store.id, overallScore: 50, runAt: new Date(day(1).getTime() + index * 60_000), metadata: { shopDomain: shop } });
      await issue(run.id, 'One');
    }
    const list = await getReportAudits(user.id, { limit: 100 }, store.id);
    assert.equal(list.items.length, 100);
    assert.ok(list.items.every((item) => item.issues === 1));
  });

  it('never lists another merchant’s analyses', async () => {
    const mine = await owner();
    const theirs = await owner();
    const run = await audit(theirs.store.id, theirs.shop, 1, 50);

    assert.equal((await getReportAudits(mine.user.id, { limit: 50 }, mine.store.id)).total, 0);
    await assert.rejects(getReportAudit(mine.user.id, run.id, {}, mine.store.id), refusedWith('REPORT_NOT_FOUND'));
    await assert.rejects(getReportComparison(mine.user.id, { currentId: run.id }, mine.store.id), refusedWith('REPORT_NOT_FOUND'));
    await assert.rejects(getReportAudits(mine.user.id, { limit: 50 }, theirs.store.id), refusedWith('STORE_NOT_FOUND'));
  });
});

describe('one past analysis', () => {
  it('gives its pillars, areas and issues, most severe first', async () => {
    const { user, store, shop } = await owner();
    const before = await audit(store.id, shop, 1, 40);
    const run = await audit(store.id, shop, 2, 55);
    await score(run.id, 'speed', null, 0, { status: 'unavailable' });
    await score(run.id, 'seo', null, 55);
    await score(run.id, 'seo', 'title-tags', 55);
    await score(run.id, 'seo', 'schema', 0, { status: 'unavailable', unavailableReason: 'The storefront could not be read' });
    await score(run.id, 'cro', null, 10);
    await issue(run.id, 'Low one', { severity: 'low' });
    await issue(run.id, 'Critical one', { severity: 'critical' });
    await issue(run.id, 'Note', { details: { notChecked: true } });
    await issue(run.id, 'Hidden', { pillar: 'cro', subPillar: 'trust' });

    const report = await getReportAudit(user.id, run.id, { exclude: 'cro' }, store.id);
    assert.equal(report.overallScore, 55);
    assert.equal(report.previous?.id, before.id);
    assert.deepEqual(report.pillars.map((pillar) => [pillar.pillar, pillar.score]), [['seo', 55], ['speed', null]]);
    assert.deepEqual(report.pillars[0].areas.map((area) => [area.subPillar, area.score, area.unavailableReason]), [
      ['schema', null, 'The storefront could not be read'],
      ['title-tags', 55, null],
    ]);
    assert.deepEqual(report.issues.map((entry) => entry.title), ['Critical one', 'Low one']);
  });
});

describe('comparing two analyses', () => {
  /** An older and a newer run covering every way an issue can differ. */
  async function pair() {
    const who = await owner();
    const older = await audit(who.store.id, who.shop, 1, 50);
    const newer = await audit(who.store.id, who.shop, 2, 62);

    await score(older.id, 'seo', null, 50);
    await score(older.id, 'seo', 'title-tags', 40);
    await score(older.id, 'seo', 'meta-descriptions', 60);
    await score(older.id, 'seo', 'canonicals', 0, { status: 'unavailable' });
    await score(newer.id, 'seo', null, 70);
    await score(newer.id, 'seo', 'title-tags', 90);
    await score(newer.id, 'seo', 'meta-descriptions', 0, { status: 'unavailable' });
    await score(newer.id, 'seo', 'canonicals', 80);

    await issue(older.id, 'Still there');
    await issue(older.id, 'Fixed since');
    await issue(older.id, 'Could not be reread', { subPillar: 'meta-descriptions' });
    await issue(newer.id, 'still there ');
    await issue(newer.id, 'Brand new', { severity: 'critical' });
    await issue(newer.id, 'First time checked', { subPillar: 'canonicals' });
    return { ...who, older, newer };
  }

  it('reports the change overall, per pillar and per area', async () => {
    const { user, store, older, newer } = await pair();
    // Picked the wrong way round: it is still read older to newer.
    const result = await getReportComparison(user.id, { currentId: older.id, previousId: newer.id }, store.id);

    assert.equal(result.current.id, newer.id);
    assert.equal(result.previous?.id, older.id);
    assert.deepEqual(result.overall, { current: 62, previous: 50, delta: 12 });
    const [seo] = result.pillars;
    assert.deepEqual([seo.pillar, seo.current, seo.previous, seo.delta], ['seo', 70, 50, 20]);
    const areas = Object.fromEntries(seo.areas.map((area) => [area.subPillar, [area.previous, area.current, area.delta]]));
    assert.deepEqual(areas['title-tags'], [40, 90, 50]);
    assert.deepEqual(areas['meta-descriptions'], [60, null, null]);
    assert.deepEqual(areas.canonicals, [null, 80, null]);
  });

  it('separates new issues, issues gone, and issues nobody re-read', async () => {
    const { user, store, older, newer } = await pair();
    const { issues } = await getReportComparison(user.id, { currentId: newer.id, previousId: older.id }, store.id);

    assert.deepEqual(issues.appeared.map((entry) => [entry.title, entry.firstCheck]), [['Brand new', false], ['First time checked', true]]);
    assert.deepEqual(issues.gone.map((entry) => entry.title), ['Fixed since']);
    assert.deepEqual(issues.notRechecked.map((entry) => entry.title), ['Could not be reread']);
    assert.equal(issues.continuing, 1);
  });

  it('does not call an issue gone when the newer run could only partly read its area', async () => {
    const { user, store, older, newer } = await pair();
    await issue(newer.id, 'One file could not be read', { details: { notChecked: true } });
    const { issues } = await getReportComparison(user.id, { currentId: newer.id, previousId: older.id }, store.id);

    assert.deepEqual(issues.gone, []);
    assert.deepEqual(issues.notRechecked.map((entry) => entry.title).sort(), ['Could not be reread', 'Fixed since']);
  });

  it('has nothing to compare for a store with one analysis', async () => {
    const { user, store, shop } = await owner();
    const only = await audit(store.id, shop, 1, 50);
    await score(only.id, 'seo', null, 50);
    await issue(only.id, 'Something');

    const result = await getReportComparison(user.id, {}, store.id);
    assert.equal(result.previous, null);
    assert.deepEqual(result.overall, { current: 50, previous: null, delta: null });
    assert.deepEqual(result.issues, { appeared: [], gone: [], notRechecked: [], continuing: 0 });
  });

  it('refuses the same analysis twice', async () => {
    const { user, store, shop } = await owner();
    const run = await audit(store.id, shop, 1, 50);
    await assert.rejects(getReportComparison(user.id, { currentId: run.id, previousId: run.id }, store.id), refusedWith('SAME_ANALYSIS'));
  });

  it('refuses two shops’ analyses even with no store connected', async () => {
    const { user, store } = await owner(null);
    const a = await audit(store.id, 'a.myshopify.com', 1, 50);
    const b = await audit(store.id, 'b.myshopify.com', 2, 60);

    await assert.rejects(getReportComparison(user.id, { currentId: b.id, previousId: a.id }, store.id), refusedWith('DIFFERENT_STORES'));
    // Each is still readable: with no live connection the history is the store's own.
    assert.equal((await getReportAudits(user.id, { limit: 50 }, store.id)).total, 2);
    assert.equal((await getReportAudit(user.id, a.id, {}, store.id)).overallScore, 50);
  });
});

// ─── The routes, through the real Express app ────────────────────────

describe('GET /api/reports over HTTP', () => {
  const realFetch = globalThis.fetch;

  it('is behind sign-in and answers only the caller’s own analyses', async () => {
    const { store, shop } = await owner();
    const older = await audit(store.id, shop, 1, 40);
    const newer = await audit(store.id, shop, 2, 60);
    const theirs = await owner();
    const theirAudit = await audit(theirs.store.id, theirs.shop, 1, 10);

    const now = Math.floor(Date.now() / 1000);
    const idToken = jwt.sign(
      { iss: `https://${shop}/admin`, dest: `https://${shop}`, aud: env.shopifyApiKey, sub: '1', exp: now + 60, nbf: now - 5, iat: now - 5, jti: 'reports' },
      env.shopifyApiSecret!,
      { algorithm: 'HS256' },
    );
    const headers = { Authorization: `Bearer ${idToken}` };

    const { app } = await import('../app.js');
    const server = app.listen(0, '127.0.0.1');
    await new Promise<void>((resolve) => server.once('listening', resolve));
    const base = `http://127.0.0.1:${(server.address() as { port: number }).port}/api/reports`;
    try {
      assert.equal((await realFetch(`${base}/audits`)).status, 401);
      assert.equal((await realFetch(`${base}/audits/${newer.id}`)).status, 401);

      const list = await (await realFetch(`${base}/audits?exclude=cro`, { headers })).json() as { data: { items: Array<{ id: number }> } };
      assert.deepEqual(list.data.items.map((item) => item.id), [newer.id, older.id]);

      const one = await realFetch(`${base}/audits/${older.id}`, { headers });
      assert.equal(one.status, 200);
      assert.equal((await realFetch(`${base}/audits/${theirAudit.id}`, { headers })).status, 404);
      assert.equal((await realFetch(`${base}/audits/abc`, { headers })).status, 400);

      const compared = await (await realFetch(`${base}/comparison?currentId=${newer.id}&previousId=${older.id}`, { headers })).json() as { data: { overall: { delta: number } } };
      assert.equal(compared.data.overall.delta, 20);

      const file = await realFetch(`${base}/export?auditId=${newer.id}&previousId=${older.id}&exclude=cro`, { headers });
      assert.equal(file.status, 200);
      assert.match(file.headers.get('Content-Type') ?? '', /text\/csv/);
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });
});
