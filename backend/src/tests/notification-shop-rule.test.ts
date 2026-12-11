// ─── Notices never compare two shops (npm test) ──────────────────────
// A store keeps its audit history across Disconnect, and another shop can then be connected to it.
// What is checked: the score-movement notice, the "new critical issue" notice and the weekly summary
// measure a shop only against itself. Runs on the in-memory database built from the D1 migration.

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { eq } from 'drizzle-orm';
import './helpers/database.js';
import { db } from '../db/client.js';
import { insertReturning } from '../db/returning.js';
import { auditScores, audits, findings, notifications, shopifyConnections, stores, users } from '../db/schema.js';
import { notifyAuditOutcome, notifyScoreMovement } from '../services/notification.service.js';
import { collectWeeklySummaryInput, weeklySummaryCopy } from '../services/weekly-summary.service.js';

let counter = 0;
/** A store with its own two shop domains, connected to `connected` of them. */
async function twoShopStore(connected: 'a' | 'b' = 'b') {
  counter += 1;
  const user = await insertReturning(users, { fullName: 'Test', email: `shoprule${counter}@example.com` });
  const store = await insertReturning(stores, {
    ownerId: user.id, workspaceName: 'W', name: `Shops ${counter}`, url: 'https://a.example', platform: 'Shopify',
    industry: 'x', country: 'PK', timezone: 'UTC', currency: 'PKR',
  });
  const shops = { a: `a-${counter}.myshopify.com`, b: `b-${counter}.myshopify.com` };
  await db.insert(shopifyConnections).values({ storeId: store.id, shopDomain: shops[connected], accessTokenEncrypted: 'x', scope: 'x' });
  return { storeId: store.id, shops };
}

async function audit(storeId: number, shopDomain: string, day: string, score: number, critical: string[] = []) {
  const row = await insertReturning(audits, { storeId, overallScore: score, runAt: new Date(`${day}T09:00:00Z`), metadata: { shopDomain } });
  await db.insert(auditScores).values({ auditId: row.id, pillar: 'seo', subPillar: null, score });
  for (const title of critical) {
    await db.insert(findings).values({
      auditId: row.id, pillar: 'seo', subPillar: 'title-tags', title, severity: 'critical',
      affectedCount: 1, affectedLabel: 'page', why: 'w', recommendation: 'r',
    });
  }
  return row.id;
}

async function noticesOf(storeId: number, type: string) {
  const rows = await db.select().from(notifications).where(eq(notifications.storeId, storeId));
  return rows.filter((row) => row.type === type);
}

describe('score movement', () => {
  it('says nothing for a shop’s first audit, however far it is from another shop’s', async () => {
    const { storeId, shops } = await twoShopStore();
    await audit(storeId, shops.a, '2026-11-01', 90);
    await notifyScoreMovement(storeId, await audit(storeId, shops.b, '2026-11-08', 30));
    assert.deepEqual(await noticesOf(storeId, 'score_change'), []);
  });

  it('measures against the same shop’s last audit, passing over another shop’s', async () => {
    const { storeId, shops } = await twoShopStore('a');
    await audit(storeId, shops.a, '2026-11-01', 90);
    await audit(storeId, shops.b, '2026-11-08', 30);
    await notifyScoreMovement(storeId, await audit(storeId, shops.a, '2026-11-15', 80));
    const [notice] = await noticesOf(storeId, 'score_change');
    assert.match(notice!.message, /from 90 to 80/);
  });
});

describe('critical issues', () => {
  it('announces an issue as found when only another shop had it before', async () => {
    const { storeId, shops } = await twoShopStore();
    const title = 'Pages with no title';
    await audit(storeId, shops.a, '2026-11-01', 90, [title]);
    const auditId = await audit(storeId, shops.b, '2026-11-08', 60, [title]);
    await notifyAuditOutcome(storeId, { auditId, pillarCount: 1, findingCount: 1, critical: [{ pillar: 'seo', subPillar: 'title-tags', title }] });
    const [notice] = await noticesOf(storeId, 'critical_issue');
    assert.equal(notice?.title, '1 critical issue found');
  });
});

describe('weekly summary', () => {
  const MONDAY = new Date('2026-12-07T09:00:00Z');

  it('has nothing to say while the newest audit is of a shop no longer connected', async () => {
    const { storeId, shops } = await twoShopStore('b');
    await audit(storeId, shops.a, '2026-12-05', 90);
    const input = await collectWeeklySummaryInput(storeId, 'UTC', MONDAY);
    assert.equal(input.latest, null);
    assert.equal(weeklySummaryCopy(input), null);
  });

  it('counts and compares only the connected shop’s audits', async () => {
    const { storeId, shops } = await twoShopStore('b');
    await audit(storeId, shops.a, '2026-11-20', 90);
    await audit(storeId, shops.a, '2026-12-02', 95);
    await audit(storeId, shops.b, '2026-12-05', 50);
    const input = await collectWeeklySummaryInput(storeId, 'UTC', MONDAY);
    assert.equal(input.auditsThisWeek, 1);
    assert.equal(input.baseline, null);
    assert.equal(input.pillarMove, null);
  });

  it('takes its "before" from the same shop, not from the newer audit of another', async () => {
    const { storeId, shops } = await twoShopStore('b');
    await audit(storeId, shops.b, '2026-11-10', 40);
    await audit(storeId, shops.a, '2026-11-20', 90);
    await audit(storeId, shops.b, '2026-12-05', 60);
    const input = await collectWeeklySummaryInput(storeId, 'UTC', MONDAY);
    assert.deepEqual(input.baseline, { overallScore: 40 });
    assert.deepEqual(input.pillarMove, { pillar: 'seo', from: 40, to: 60, delta: 20 });
  });
});
