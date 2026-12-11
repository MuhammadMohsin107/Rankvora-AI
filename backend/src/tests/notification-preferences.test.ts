// ─── Every alert switch is real, and the list filters (npm test) ─────
// For each switch on /notifications: with it off, the event that would write its notice writes
// nothing; with it on, it does. Then what the list returns when filtered. Runs on the in-memory
// database built from the D1 migration. Every row is the test's own.

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { eq } from 'drizzle-orm';
import './helpers/database.js';
import { db } from '../db/client.js';
import { insertReturning } from '../db/returning.js';
import { auditScores, audits, findings, notifications, shopifyConnections, stores, users } from '../db/schema.js';
import {
  createNotification,
  listNotifications,
  notifyAnalysisFailed,
  notifyAuditOutcome,
  notifyScoreMovement,
} from '../services/notification.service.js';
import { runWeeklySummaries } from '../services/weekly-summary.service.js';

type Preferences = Partial<typeof users.$inferInsert>;

const ALL_OFF = {
  notifyAnalysisComplete: false,
  notifyCriticalIssues: false,
  notifyScoreChanges: false,
  notifyWeeklySummary: false,
  notifyIntegrationAlerts: false,
  notifyProductUpdates: false,
};

const ALL_ON = {
  notifyAnalysisComplete: true,
  notifyCriticalIssues: true,
  notifyScoreChanges: true,
  notifyWeeklySummary: true,
  notifyIntegrationAlerts: true,
  notifyProductUpdates: true,
};

let counter = 0;
async function owner(preferences: Preferences = ALL_ON) {
  counter += 1;
  const user = await insertReturning(users, { fullName: 'Test', email: `alerts${counter}@example.com`, ...preferences });
  const store = await insertReturning(stores, {
    ownerId: user.id, workspaceName: 'W', name: `Alerts ${counter}`, url: 'https://a.example', platform: 'Shopify',
    industry: 'x', country: 'PK', timezone: 'UTC', currency: 'PKR',
  });
  return { user, store };
}

/** Two analyses a week apart whose second moved SEO and found a critical issue. */
async function history(storeId: number) {
  const first = await insertReturning(audits, { storeId, overallScore: 40, runAt: new Date('2026-11-25T09:00:00Z') });
  const second = await insertReturning(audits, { storeId, overallScore: 70, runAt: new Date('2026-12-05T09:00:00Z') });
  await db.insert(auditScores).values([
    { auditId: first.id, pillar: 'seo', subPillar: null, score: 40 },
    { auditId: second.id, pillar: 'seo', subPillar: null, score: 70 },
  ]);
  await db.insert(findings).values({
    auditId: second.id, pillar: 'seo', subPillar: 'title-tags', title: 'Pages with no title', severity: 'critical',
    affectedCount: 1, affectedLabel: 'page', why: 'w', recommendation: 'r',
  });
  return second.id;
}

/** Everything an analysis and a connection problem can tell the bell. */
async function everyEvent(storeId: number) {
  const auditId = await history(storeId);
  await notifyAuditOutcome(storeId, { auditId, pillarCount: 1, findingCount: 1, critical: [{ pillar: 'seo', subPillar: 'title-tags', title: 'Pages with no title' }] });
  await notifyScoreMovement(storeId, auditId);
  await createNotification({ storeId, type: 'integration_alert', title: 'Shopify sync failed', message: 'm' });
}

async function typesFor(storeId: number): Promise<string[]> {
  const rows = await db.select({ type: notifications.type }).from(notifications).where(eq(notifications.storeId, storeId));
  return rows.map((row) => row.type).sort();
}

describe('each alert switch stops its own notices and no others', () => {
  const everything = ['analysis_complete', 'critical_issue', 'integration_alert', 'score_change'];

  it('writes all of them with every switch on, and none with every switch off', async () => {
    const on = await owner(ALL_ON);
    await everyEvent(on.store.id);
    assert.deepEqual(await typesFor(on.store.id), everything);

    const off = await owner(ALL_OFF);
    await everyEvent(off.store.id);
    await notifyAnalysisFailed(off.store.id, 'other');
    await createNotification({ storeId: off.store.id, type: 'product_update', title: 't', message: 'm' });
    assert.deepEqual(await typesFor(off.store.id), []);
  });

  for (const [column, type] of [
    ['notifyAnalysisComplete', 'analysis_complete'],
    ['notifyCriticalIssues', 'critical_issue'],
    ['notifyScoreChanges', 'score_change'],
    ['notifyIntegrationAlerts', 'integration_alert'],
  ] as const) {
    it(`${column} off silences ${type} only`, async () => {
      const { store } = await owner({ ...ALL_ON, [column]: false });
      await everyEvent(store.id);
      assert.deepEqual(await typesFor(store.id), everything.filter((entry) => entry !== type));
    });
  }

  it('does not add a critical or finished notice on a later run while switched off', async () => {
    const { store } = await owner({ ...ALL_ON, notifyAnalysisComplete: false, notifyCriticalIssues: false });
    const auditId = await history(store.id);
    const outcome = { auditId, pillarCount: 1, findingCount: 1, critical: [{ pillar: 'seo', subPillar: 'title-tags', title: 'Pages with no title' }] };
    await notifyAuditOutcome(store.id, outcome);
    await notifyAuditOutcome(store.id, outcome);
    assert.deepEqual(await typesFor(store.id), []);
  });

  it('notifyWeeklySummary decides who gets Monday’s summary', async () => {
    const wants = await owner({ ...ALL_OFF, notifyWeeklySummary: true });
    const doesNot = await owner({ ...ALL_ON, notifyWeeklySummary: false });
    for (const { store } of [wants, doesNot]) {
      await db.insert(shopifyConnections).values({ storeId: store.id, shopDomain: `weekly-${store.id}.myshopify.com`, accessTokenEncrypted: 'x', scope: 'x' });
      await history(store.id);
    }
    // A Monday.
    await runWeeklySummaries(new Date('2026-12-07T09:00:00Z'));
    assert.deepEqual(await typesFor(wants.store.id), ['weekly_summary']);
    assert.deepEqual(await typesFor(doesNot.store.id), []);
  });
});

describe('the notification list', () => {
  async function seeded() {
    const { user, store } = await owner();
    const rows: Array<[string, string, string | null, boolean]> = [
      ['analysis_complete', 'Store analysis finished', '/reports?audit=1', false],
      ['analysis_failed', 'Store analysis could not finish', '/reports', true],
      ['score_change', 'SEO improved by 8 points', '/seo', true],
      ['score_change', 'CRO dropped by 9 points', '/cro', false],
      ['integration_alert', 'Shopify store connected', '/integrations', true],
      ['weekly_summary', 'Weekly summary: score steady at 5', null, false],
    ];
    for (const [type, title, link, isRead] of rows) {
      await insertReturning(notifications, { storeId: store.id, type, title, message: 'm', link, isRead });
    }
    return { user, store };
  }

  it('filters by kind and by unread, keeping the store-wide counts', async () => {
    const { user, store } = await seeded();

    const all = await listNotifications(user.id, { limit: 50 }, store.id);
    assert.deepEqual([all.items.length, all.total, all.matching, all.unreadCount], [6, 6, 6, 3]);

    const analyses = await listNotifications(user.id, { limit: 50, category: 'analysis' }, store.id);
    assert.deepEqual(analyses.items.map((item) => item.type).sort(), ['analysis_complete', 'analysis_failed']);
    assert.deepEqual([analyses.total, analyses.matching, analyses.unreadCount], [6, 2, 3]);

    const unread = await listNotifications(user.id, { limit: 1, unread: 'true' }, store.id);
    assert.deepEqual([unread.items.length, unread.matching], [1, 3]);
    assert.equal(unread.items[0].isRead, false);

    const unreadScores = await listNotifications(user.id, { limit: 50, unread: 'true', category: 'score' }, store.id);
    assert.deepEqual(unreadScores.items.map((item) => item.link), ['/cro']);
  });

  it('leaves out score changes of a hidden pillar, from the list and the badge', async () => {
    const { user, store } = await seeded();
    const list = await listNotifications(user.id, { limit: 50, exclude: 'cro' }, store.id);
    assert.deepEqual([list.items.length, list.total, list.unreadCount], [5, 5, 2]);
    assert.ok(list.items.every((item) => item.link !== '/cro'));
  });

  it('never returns another merchant’s notices', async () => {
    const { store } = await seeded();
    const other = await owner();
    assert.equal((await listNotifications(other.user.id, { limit: 50 }, other.store.id)).total, 0);
    await assert.rejects(listNotifications(other.user.id, { limit: 50 }, store.id), /Store not found/);
  });
});
