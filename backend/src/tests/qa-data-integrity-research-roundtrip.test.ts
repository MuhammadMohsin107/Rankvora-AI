/**
 * QA data-integrity: the research / AI-visibility / competitor surfaces save what the merchant typed,
 * give it back unchanged to that store only, and never show a figure that did not come from a recorded
 * answer or from Google (nothing configured = no numbers).
 *
 * No Google, AI or Shopify call is made (the test environment strips every such setting).
 */
import assert from 'node:assert/strict';
import { after, describe, it } from 'node:test';
import { eq } from 'drizzle-orm';
import { closeDatabase, db } from '../db/client.js';
import { insertReturning } from '../db/returning.js';
import { promptChecks, stores, users } from '../db/schema.js';
import { addCompetitor, competitorStanding, listCompetitors, removeCompetitor } from '../services/competitor.service.js';
import { addPromptQuery, listPromptQueries, loadAiDiscoveryInputs } from '../services/ai-discovery.service.js';
import { getVisibility } from '../services/ai-visibility.service.js';
import { getPromptHistory } from '../services/prompt-history.service.js';
import { addTrackedKeywords, getQueryReport, getTrackedReport, removeTrackedKeyword, keywordIdeas } from '../services/keyword-research.service.js';
import './helpers/database.js';

after(() => closeDatabase());

let n = 0;
async function merchant() {
  n += 1;
  const user = await insertReturning(users, { fullName: `r${n}`, email: `res-${process.pid}-${n}@test.local` });
  const store = await insertReturning(stores, { ownerId: user.id, workspaceName: `Brand ${n}`, name: `Brand ${n}`, url: `https://brand${n}.myshopify.com`, platform: 'Shopify', industry: 'x', country: 'x', timezone: 'UTC', currency: 'USD' });
  return { user, store };
}

describe('keywords', () => {
  it('stores what was typed (normalised), returns it to that store only, and invents no search numbers', async () => {
    const a = await merchant();
    const b = await merchant();
    try {
      await addTrackedKeywords(a.store.id, ['  Red   Running SHOES ', 'red running shoes', 'trail socks'], 'manual');
      const report = await getTrackedReport(a.store.id, 28);
      assert.deepEqual(report.keywords.map((k) => k.keyword), ['red running shoes', 'trail socks'], 'case/whitespace duplicates collapse to one keyword');
      assert.equal(report.console.state, 'not_configured', 'no Google OAuth configured here');
      for (const k of report.keywords) {
        assert.equal(k.current, null, 'no clicks/impressions/position without Search Console');
        assert.equal(k.previousPosition, null);
        assert.deepEqual(k.history, []);
        assert.equal(k.source, 'manual');
      }
      assert.deepEqual((await getTrackedReport(b.store.id, 28)).keywords, [], 'another merchant has none');

      const queries = await getQueryReport(a.store.id, 28);
      assert.deepEqual(queries.rows, [], 'no query table without Google');
      assert.equal(queries.console.state, 'not_configured');

      await removeTrackedKeyword(a.store.id, 'TRAIL SOCKS');
      assert.deepEqual((await getTrackedReport(a.store.id, 28)).keywords.map((k) => k.keyword), ['red running shoes']);
      await assert.rejects(() => keywordIdeas(a.store.id, 'socks'), (e: { code?: string }) => e.code === 'AI_NOT_CONFIGURED', 'ideas refuse rather than invent when no model is set up');
    } finally {
      await db.delete(users).where(eq(users.id, a.user.id));
      await db.delete(users).where(eq(users.id, b.user.id));
    }
  });
});

describe('prompt tracking and competitors', () => {
  it('a store with no recorded answers has null rates (never 0%), and sees no one else\'s answers', async () => {
    const a = await merchant();
    const b = await merchant();
    try {
      const q = await addPromptQuery(a.store.id, 'best running shoes for flat feet');
      assert.equal(q.brandTerm, a.store.name, 'brand term defaults to the store name, as stored');
      assert.deepEqual(q.observations, []);
      assert.deepEqual((await listPromptQueries(b.store.id)), []);

      const empty = await getPromptHistory(a.store.id, 28);
      assert.equal(empty.totalSamples, 0);
      assert.equal(empty.overallRate, null);
      assert.deepEqual(empty.series, []);
      assert.equal(empty.queries[0]!.rate, null);
      assert.equal(empty.queries[0]!.lastCheckedAt, null);
      assert.equal(empty.ranking.configured, false);
      assert.equal(empty.ranking.averageRank, null);

      const visibility = await getVisibility(a.store.id, 28);
      assert.equal(visibility.overall.rate, null);
      assert.equal(visibility.overall.samples, 0);
      assert.ok(visibility.engines.every((engine) => engine.rate === null && engine.lastCheckedAt === null), 'no engine has a rate before it has been asked');
      assert.deepEqual(visibility.competitors, []);

      // One real recorded answer (inserted the way runPromptCheck writes it), for store A only.
      await db.insert(promptChecks).values({ queryId: q.id, storeId: a.store.id, model: 'gpt-4o-mini', mentioned: true, mentionContext: '…Brand is good…', mentionPosition: '0.2000', brandRank: null, brandsNamed: null, competitorsNamed: null, checkedAt: new Date() });
      const after = await getPromptHistory(a.store.id, 28);
      assert.equal(after.totalSamples, 1);
      assert.equal(after.overallRate, 1);
      assert.equal(after.series[0]!.provisional, true, 'one answer is provisional, not a trend');
      assert.equal((await getPromptHistory(b.store.id, 28)).totalSamples, 0, 'B cannot see A\'s answer');
      assert.equal((await getVisibility(b.store.id, 28)).overall.samples, 0);
      const inputs = await loadAiDiscoveryInputs(a.store.id);
      assert.equal(inputs.promptQueries[0]!.observations.length, 1);
      assert.equal((await loadAiDiscoveryInputs(b.store.id)).promptQueries.length, 0);
    } finally {
      await db.delete(users).where(eq(users.id, a.user.id));
      await db.delete(users).where(eq(users.id, b.user.id));
    }
  });

  it('competitor list round-trips per store; an answer recorded before a competitor was added does not count against it', async () => {
    const a = await merchant();
    const b = await merchant();
    try {
      const list = await addCompetitor({ id: a.store.id, url: a.store.url }, 'https://www.Rival-Shoes.com/shop');
      assert.deepEqual(list.map((c) => c.domain), ['rival-shoes.com']);
      assert.deepEqual(await listCompetitors(b.store.id), []);
      const addedAt = Date.parse(list[0]!.addedAt!);
      const row = (offsetMs: number, named: boolean) => ({
        queryId: 1, model: 'gpt-4o-mini', mentioned: false, mentionContext: null, mentionPosition: null, brandRank: null, brandsNamed: named ? 1 : 0,
        competitorsNamed: named ? [{ term: list[0]!.term, position: 0.1 }] : [], checkedAt: new Date(addedAt + offsetMs),
      });
      const standing = competitorStanding([row(-60_000, true), row(60_000, true), row(120_000, false)], list)[0]!;
      assert.equal(standing.answers, 2, 'the answer from before the competitor was listed is not counted');
      assert.equal(standing.named, 1);
      assert.equal(standing.namedWithoutYou, 1);
      await removeCompetitor(a.store.id, 'rival-shoes.com');
      assert.deepEqual(await listCompetitors(a.store.id), []);
    } finally {
      await db.delete(users).where(eq(users.id, a.user.id));
      await db.delete(users).where(eq(users.id, b.user.id));
    }
  });
});
