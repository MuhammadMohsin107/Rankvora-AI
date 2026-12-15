/**
 * REPRO DI-002 (data-integrity): the weekly summary prints the placeholder 0 of an audit that
 * measured nothing as a real overall score, and measures "score up N" against such a zero.
 *
 * runner.ts stores overall_score = 0 with metadata.overallAvailable = false when no sub-pillar could
 * be measured. The dashboard, the report trend, the report comparison and the CSV all honour that flag
 * (audit.service.ts isMeasuredAudit). weekly-summary.service.ts collectWeeklySummaryInput reads
 * audits.overallScore directly, so the notification says "Your latest overall score is 0" or
 * "score up 62 to 62" - numbers nobody measured.
 *
 * EXPECTED (after fix): no sentence states a score for an unmeasured audit, and an unmeasured audit is
 * never used as the baseline. ACTUAL: both do. Expected to FAIL until fixed.
 */
import assert from 'node:assert/strict';
import { after, describe, it } from 'node:test';
import { eq } from 'drizzle-orm';
import { closeDatabase, db } from '../db/client.js';
import { insertReturning } from '../db/returning.js';
import { audits, stores, users } from '../db/schema.js';
import { collectWeeklySummaryInput, weeklySummaryCopy } from '../services/weekly-summary.service.js';
import './helpers/database.js';

after(() => closeDatabase());

async function fixture(tag: string) {
  const user = await insertReturning(users, { fullName: tag, email: `${tag}-${process.pid}@test.local` });
  const store = await insertReturning(stores, { ownerId: user.id, workspaceName: 'W', name: 'W', url: 'https://w.myshopify.com', platform: 'Shopify', industry: 'x', country: 'x', timezone: 'UTC', currency: 'USD' });
  return { user, store };
}

const DAY = 24 * 60 * 60 * 1000;

describe('DI-002 weekly summary and unmeasured audits', () => {
  it('does not announce a score for a latest audit that measured nothing', async () => {
    const { user, store } = await fixture('di002a');
    try {
      const now = new Date('2026-06-08T09:00:00Z'); // a Monday
      await db.insert(audits).values({ storeId: store.id, overallScore: 0, source: 'engine', runAt: new Date(now.getTime() - DAY), metadata: { overallAvailable: false, shopDomain: 'w.myshopify.com' } });
      const copy = weeklySummaryCopy(await collectWeeklySummaryInput(store.id, 'UTC', now));
      const text = `${copy?.title ?? ''} ${copy?.message ?? ''}`;
      assert.ok(!/overall score (is )?0|scored 0 overall|score 0\b/i.test(text), `summary states a placeholder score: "${text}"`);
    } finally {
      await db.delete(users).where(eq(users.id, user.id));
    }
  });

  it('never measures the change against an earlier audit that measured nothing', async () => {
    const { user, store } = await fixture('di002b');
    try {
      const now = new Date('2026-06-08T09:00:00Z');
      await db.insert(audits).values({ storeId: store.id, overallScore: 0, source: 'engine', runAt: new Date(now.getTime() - 20 * DAY), metadata: { overallAvailable: false, shopDomain: 'w.myshopify.com' } });
      await db.insert(audits).values({ storeId: store.id, overallScore: 62, source: 'engine', runAt: new Date(now.getTime() - DAY), metadata: { overallAvailable: true, shopDomain: 'w.myshopify.com' } });
      const copy = weeklySummaryCopy(await collectWeeklySummaryInput(store.id, 'UTC', now));
      assert.ok(copy);
      assert.ok(!/score up 62|moved from 0 to 62/i.test(`${copy!.title} ${copy!.message}`), `change measured against a placeholder zero: "${copy!.title} ${copy!.message}"`);
    } finally {
      await db.delete(users).where(eq(users.id, user.id));
    }
  });
});
