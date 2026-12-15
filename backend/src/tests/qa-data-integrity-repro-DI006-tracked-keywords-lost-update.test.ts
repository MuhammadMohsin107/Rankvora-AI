/**
 * REPRO DI-006 (data loss, P2): two keyword additions made at the same time lose one of them.
 *
 * keyword-research.service.ts addTrackedKeywords / removeTrackedKeyword read the whole tracked list
 * (readTracked), change it in memory, and write the WHOLE document back (writeDocument is an upsert of
 * the full value). There is no version check or claim (compare claimDocument, which exists in
 * store-document.service.ts for exactly this), so a second request that read the list before the first
 * one wrote it overwrites the first request's keyword. The merchant sees "added", the keyword is gone.
 *
 * The same read-modify-write shape is used by the competitors' added-dates document (competitor.service.ts save).
 *
 * EXPECTED (after fix): both keywords are on the list. ACTUAL: one is lost. Expected to FAIL until fixed.
 */
import assert from 'node:assert/strict';
import { after, describe, it } from 'node:test';
import { eq } from 'drizzle-orm';
import { closeDatabase, db } from '../db/client.js';
import { insertReturning } from '../db/returning.js';
import { stores, users } from '../db/schema.js';
import { addTrackedKeywords, getTrackedReport, removeTrackedKeyword } from '../services/keyword-research.service.js';
import './helpers/database.js';

after(() => closeDatabase());

describe('DI-006 concurrent keyword additions', () => {
  it('keeps both keywords when two are added at the same time', async () => {
    const user = await insertReturning(users, { fullName: 'di006', email: `di006-${process.pid}@test.local` });
    const store = await insertReturning(stores, { ownerId: user.id, workspaceName: 'W', name: 'W', url: 'https://w6.myshopify.com', platform: 'Shopify', industry: 'x', country: 'x', timezone: 'UTC', currency: 'USD' });
    try {
      await Promise.all([
        addTrackedKeywords(store.id, ['red running shoes'], 'manual'),
        addTrackedKeywords(store.id, ['blue running shoes'], 'manual'),
      ]);
      const report = await getTrackedReport(store.id, 28);
      const names = report.keywords.map((k) => k.keyword).sort();
      assert.deepEqual(names, ['blue running shoes', 'red running shoes'], `list after two concurrent adds: ${JSON.stringify(names)}`);
    } finally {
      await db.delete(users).where(eq(users.id, user.id));
    }
  });

  it('keeps every change when several additions and a removal overlap', async () => {
    const user = await insertReturning(users, { fullName: 'di006b', email: `di006b-${process.pid}@test.local` });
    const store = await insertReturning(stores, { ownerId: user.id, workspaceName: 'W', name: 'W', url: 'https://w6b.myshopify.com', platform: 'Shopify', industry: 'x', country: 'x', timezone: 'UTC', currency: 'USD' });
    try {
      await addTrackedKeywords(store.id, ['to remove'], 'manual');
      const adds = ['one', 'two', 'three', 'four', 'five'].map((word) => addTrackedKeywords(store.id, [`${word} shoes`], 'manual'));
      await Promise.all([...adds, removeTrackedKeyword(store.id, 'to remove')]);
      const names = (await getTrackedReport(store.id, 28)).keywords.map((k) => k.keyword).sort();
      assert.deepEqual(names, ['five shoes', 'four shoes', 'one shoes', 'three shoes', 'two shoes']);
    } finally {
      await db.delete(users).where(eq(users.id, user.id));
    }
  });
});
