// ─── What the dashboard draws over time (npm test) ───────────────────
// Per-pillar scores behind the trend, the fixes waiting and already saved, and the export that
// leaves out pillars this customer is not shown.

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import './helpers/database.js';
import { db } from '../db/client.js';
import { insertReturning } from '../db/returning.js';
import { aiFixProposals, auditScores, audits, findings, stores, users } from '../db/schema.js';
import { getDashboardSignals } from '../services/dashboard-signals.service.js';
import { getReportCsv, getReportTrend } from '../services/report.service.js';

let counter = 0;
async function owner() {
  counter += 1;
  const user = await insertReturning(users, { fullName: 'Test', email: `history${counter}@example.com` });
  const store = await insertReturning(stores, {
    ownerId: user.id, workspaceName: 'W', name: `History ${counter}`, url: 'https://h.example', platform: 'Shopify',
    industry: 'x', country: 'PK', timezone: 'UTC', currency: 'PKR',
  });
  return { user, store };
}

const day = (n: number) => new Date(Date.UTC(2026, 9, n));

describe('the score trend', () => {
  it('carries each pillar’s score and the areas that run measured, oldest first', async () => {
    const { user, store } = await owner();
    const first = await insertReturning(audits, { storeId: store.id, overallScore: 50, runAt: day(1) });
    const second = await insertReturning(audits, { storeId: store.id, overallScore: 60, runAt: day(2) });
    await db.insert(auditScores).values([
      { auditId: first.id, pillar: 'seo', subPillar: null, score: 40 },
      { auditId: first.id, pillar: 'seo', subPillar: 'title-tags', score: 40 },
      { auditId: second.id, pillar: 'seo', subPillar: null, score: 70 },
      { auditId: second.id, pillar: 'seo', subPillar: 'title-tags', score: 70, details: { status: 'ok' } },
      { auditId: second.id, pillar: 'seo', subPillar: 'schema', score: 0, details: { status: 'unavailable' } },
      // A pillar that measured nothing stores a placeholder 0, which is not a score.
      { auditId: second.id, pillar: 'speed', subPillar: null, score: 0, details: { status: 'unavailable' } },
    ]);

    const points = await getReportTrend(user.id, { limit: 10 }, store.id);
    assert.deepEqual(points.map((point) => [point.id, point.pillars]), [
      [first.id, { seo: { score: 40, areasMeasured: 1 } }],
      [second.id, { seo: { score: 70, areasMeasured: 1 }, speed: { score: null, areasMeasured: 0 } }],
    ]);
  });

  it('reads the scores of more audits than one statement can name', async () => {
    const { user, store } = await owner();
    for (let index = 0; index < 100; index += 1) {
      const audit = await insertReturning(audits, { storeId: store.id, overallScore: 50, runAt: new Date(day(1).getTime() + index * 60_000) });
      await db.insert(auditScores).values({ auditId: audit.id, pillar: 'seo', subPillar: null, score: 50 });
    }
    const points = await getReportTrend(user.id, { limit: 100 }, store.id);
    assert.equal(points.length, 100);
    assert.ok(points.every((point) => point.pillars.seo.score === 50));
  });
});

describe('fix activity', () => {
  async function finding(auditId: number, title: string) {
    return insertReturning(findings, {
      auditId, pillar: 'seo', subPillar: 'image-alt-text', title, severity: 'high',
      affectedCount: 1, affectedLabel: 'p', why: 'w', recommendation: 'r',
    });
  }
  let sequence = 0;
  async function proposals(storeId: number, findingId: number, status: string, count: number, at: Date) {
    for (let index = 0; index < count; index += 1) {
      sequence += 1;
      await db.insert(aiFixProposals).values({
        findingId, storeId, resourceType: 'product', resourceId: `r${sequence}`, field: 'seo.title',
        currentValue: 'old', proposedValue: 'new', reason: 'r', status, createdAt: at,
        decidedAt: status === 'applied' ? at : null,
      });
    }
  }

  it('lists drafts waiting on the newest audit, and saved fixes from any audit, newest first', async () => {
    const { user, store } = await owner();
    const older = await insertReturning(audits, { storeId: store.id, overallScore: 40, runAt: day(1) });
    const saved = await finding(older.id, 'Saved last week');
    await proposals(store.id, saved.id, 'applied', 3, day(2));
    await proposals(store.id, (await finding(older.id, 'Superseded draft')).id, 'proposed', 1, day(2));

    const newest = await insertReturning(audits, { storeId: store.id, overallScore: 60, runAt: day(3) });
    await proposals(store.id, (await finding(newest.id, 'Older draft')).id, 'proposed', 2, day(4));
    await proposals(store.id, (await finding(newest.id, 'Newer draft')).id, 'proposed', 1, day(5));

    const { fixActivity } = await getDashboardSignals(user.id, store.id);
    assert.equal(fixActivity.status, 'ready');
    if (fixActivity.status !== 'ready') return;
    assert.deepEqual(fixActivity.data.waiting.map((row) => [row.title, row.count, row.at]), [
      ['Newer draft', 1, day(5).toISOString()],
      ['Older draft', 2, day(4).toISOString()],
    ]);
    assert.deepEqual(fixActivity.data.applied.map((row) => [row.title, row.count, row.at]), [['Saved last week', 3, day(2).toISOString()]]);
  });

  it('never lists another store’s fixes', async () => {
    const { user, store } = await owner();
    const { store: other } = await owner();
    const audit = await insertReturning(audits, { storeId: other.id, overallScore: 50 });
    await proposals(other.id, (await finding(audit.id, 'Theirs')).id, 'proposed', 1, day(1));

    const { fixActivity } = await getDashboardSignals(user.id, store.id);
    assert.deepEqual(fixActivity, { status: 'ready', data: { waiting: [], applied: [] } });
  });
});

describe('the CSV export', () => {
  it('leaves out the pillars named in `exclude`, scores and issues alike', async () => {
    const { user, store } = await owner();
    const audit = await insertReturning(audits, { storeId: store.id, overallScore: 50 });
    await db.insert(auditScores).values([
      { auditId: audit.id, pillar: 'seo', subPillar: null, score: 50 },
      { auditId: audit.id, pillar: 'cro', subPillar: null, score: 50 },
      { auditId: audit.id, pillar: 'cro', subPillar: 'trust', score: 50 },
    ]);
    await db.insert(findings).values([
      { auditId: audit.id, pillar: 'seo', subPillar: 'title-tags', title: 'Kept issue', severity: 'high', affectedCount: 1, affectedLabel: 'p', why: 'w', recommendation: 'r' },
      { auditId: audit.id, pillar: 'cro', subPillar: 'trust', title: 'Hidden issue', severity: 'high', affectedCount: 1, affectedLabel: 'p', why: 'w', recommendation: 'r' },
    ]);

    const everything = await getReportCsv(user.id, { storeId: store.id });
    assert.match(everything.csv, /Hidden issue/);

    const { csv } = await getReportCsv(user.id, { storeId: store.id, exclude: 'cro' });
    assert.match(csv, /Kept issue/);
    assert.doesNotMatch(csv, /Hidden issue/);
    assert.doesNotMatch(csv, /\bCRO\b/);
    assert.match(csv, /Issues found,1/);
  });
});
