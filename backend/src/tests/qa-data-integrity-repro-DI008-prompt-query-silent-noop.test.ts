/**
 * REPRO DI-008 (P3): pausing/resuming a tracked question that is not this store's (or does not exist)
 * reports success. ai-discovery.service.ts setPromptQueryActive tests `if (!result)` on the driver's
 * update result, which is always an object, so the 404 PROMPT_QUERY_NOT_FOUND branch is unreachable.
 * Nothing is changed for the other store (the WHERE is store-scoped) but the caller is told it worked.
 * Expected to FAIL until fixed.
 */
import assert from 'node:assert/strict';
import { after, describe, it } from 'node:test';
import { eq } from 'drizzle-orm';
import { closeDatabase, db } from '../db/client.js';
import { insertReturning } from '../db/returning.js';
import { stores, users } from '../db/schema.js';
import { addPromptQuery, listPromptQueries, setPromptQueryActive } from '../services/ai-discovery.service.js';
import './helpers/database.js';

after(() => closeDatabase());

describe('DI-008 setPromptQueryActive on a question that is not the store\'s', () => {
  it('answers 404 PROMPT_QUERY_NOT_FOUND and leaves the other store\'s question untouched', async () => {
    const mk = async (tag: string) => {
      const user = await insertReturning(users, { fullName: tag, email: `${tag}-${process.pid}@test.local` });
      const store = await insertReturning(stores, { ownerId: user.id, workspaceName: tag, name: tag, url: `https://${tag}.myshopify.com`, platform: 'Shopify', industry: 'x', country: 'x', timezone: 'UTC', currency: 'USD' });
      return { user, store };
    };
    const a = await mk('di008a');
    const b = await mk('di008b');
    try {
      const q = await addPromptQuery(a.store.id, 'best trail running shoes');
      await assert.rejects(() => setPromptQueryActive(b.store.id, q.id, false), (e: { code?: string }) => e.code === 'PROMPT_QUERY_NOT_FOUND', 'B pausing A\'s question must be refused, not reported as success');
      await assert.rejects(() => setPromptQueryActive(a.store.id, 999_999, false), (e: { code?: string }) => e.code === 'PROMPT_QUERY_NOT_FOUND', 'a missing id must be a 404');
      assert.equal((await listPromptQueries(a.store.id))[0]!.active, true, 'control: A\'s question is untouched');
    } finally {
      await db.delete(users).where(eq(users.id, a.user.id));
      await db.delete(users).where(eq(users.id, b.user.id));
    }
  });
});
