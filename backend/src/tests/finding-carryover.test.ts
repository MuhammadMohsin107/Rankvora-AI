// ─── Ignored and reviewed issues across analyses (npm test) ──────────
// Runs the real audit worker against a real (in-memory SQLite) database; only the store data and the
// checks are the test's own.

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

await import('./helpers/database.js');
const { and, desc, eq } = await import('drizzle-orm');
const { db } = await import('../db/client.js');
const { insertReturning } = await import('../db/returning.js');
const { findings, jobs, stores, users } = await import('../db/schema.js');
const { runAuditJob } = await import('../audit-engine/runner.js');
const { unavailableResult } = await import('../audit-engine/types.js');

type Snapshot = import('../audit-engine/store-data/types.js').StoreSnapshot;
type Check = import('../audit-engine/types.js').AuditCheck;

function snapshot(storeId: number, domain: string): Snapshot {
  return {
    storeId, capturedAt: new Date(),
    shop: { domain, primaryUrl: `https://${domain}`, name: 'Shop', email: null, currency: 'USD', country: 'US', timezone: 'UTC', planName: null },
    products: [], collections: [], pages: [], articles: [], policies: [], policyAccess: { available: true },
    theme: null, storefront: null, redirects: { available: false, reason: 'error', detail: 'not fetched in tests' }, crawl: null,
    coverage: { shop: true, products: true, collections: true, pages: true, articles: true, policies: true, metafields: false, theme: false, storefront: false, crawl: false },
    scope: { productLimit: 100, productsAvailable: null, collectionsAvailable: null, productsTruncated: false, collectionsTruncated: false, pagesTruncated: false, articlesTruncated: false },
    warnings: [],
  };
}

/** A check that finds the issues with these titles, or cannot be measured when given null. */
function check(titles: string[] | null): Check {
  return {
    id: 'seo.title-tags', pillar: 'seo', subPillar: 'title-tags',
    execute: () => titles === null
      ? unavailableResult('title-tags', 'Shopify did not answer')
      : {
        subPillar: 'title-tags', status: 'ok', score: 50, analyzedCount: 10, healthyCount: 5,
        details: { status: 'ok', summary: 's', healthChip: 'h', contextLabel: 'c', contextValue: '1', evidenceRows: [] },
        findings: titles.map((title) => ({
          title, severity: 'medium' as const, affectedCount: 1, affectedLabel: 'pages', scoreLift: 1,
          problem: 'p', why: 'w', recommendation: 'r', evidence: [], details: { issueType: title },
        })),
      },
  };
}

let counter = 0;
async function newStore() {
  counter += 1;
  const user = await insertReturning(users, { fullName: 'Test', email: `carry${counter}@example.com` });
  return insertReturning(stores, {
    ownerId: user.id, workspaceName: 'W', name: `Store ${counter}`, url: 'https://s.example', platform: 'Shopify',
    industry: 'x', country: 'PK', timezone: 'UTC', currency: 'PKR',
  });
}

async function analyse(storeId: number, titles: string[] | null, domain = 'carry.myshopify.com') {
  const job = await insertReturning(jobs, { storeId, type: 'audit_run' });
  await runAuditJob(job.id, {
    resolveProvider: async () => ({ kind: 'test', buildSnapshot: async () => snapshot(storeId, domain) }),
    checks: [check(titles)],
  });
  const [done] = await db.select().from(jobs).where(eq(jobs.id, job.id));
  assert.equal(done!.status, 'succeeded', done!.error ?? '');
  return done!.auditId!;
}

const issues = async (auditId: number) => new Map((await db.select().from(findings).where(eq(findings.auditId, auditId))).map((row) => [row.title, row]));

async function decide(auditId: number, title: string, status: 'open' | 'ignored' | 'reviewed' | 'resolved', at = new Date('2026-01-02T00:00:00Z')) {
  await db.update(findings).set({ status, statusChangedAt: at }).where(and(eq(findings.auditId, auditId), eq(findings.title, title)));
}

describe('what the merchant decided about an issue', () => {
  it('carries ignored and reviewed to the next analysis, and reopens what was marked resolved', async () => {
    const store = await newStore();
    const first = await analyse(store.id, ['Ignored', 'Reviewed', 'Resolved', 'Untouched']);
    await decide(first, 'Ignored', 'ignored');
    await decide(first, 'Reviewed', 'reviewed');
    await decide(first, 'Resolved', 'resolved');

    const second = await issues(await analyse(store.id, ['Ignored', 'Reviewed', 'Resolved', 'Untouched', 'Brand new']));
    assert.deepEqual(
      [...second.values()].map((row) => [row.title, row.status]),
      [['Ignored', 'ignored'], ['Reviewed', 'reviewed'], ['Resolved', 'open'], ['Untouched', 'open'], ['Brand new', 'open']],
    );
    assert.equal(second.get('Ignored')!.statusChangedAt!.toISOString(), '2026-01-02T00:00:00.000Z', 'the date is when the merchant decided');
  });

  it('keeps the decision through an analysis that could not measure the area', async () => {
    const store = await newStore();
    const first = await analyse(store.id, ['Ignored']);
    await decide(first, 'Ignored', 'ignored');
    await analyse(store.id, null);
    await analyse(store.id, null);

    assert.equal((await issues(await analyse(store.id, ['Ignored']))).get('Ignored')!.status, 'ignored');
  });

  it('treats an issue that was fixed and came back as new, and honours a reopen', async () => {
    const store = await newStore();
    const first = await analyse(store.id, ['Fixed', 'Reopened']);
    await decide(first, 'Fixed', 'ignored');
    await decide(first, 'Reopened', 'ignored');
    const second = await analyse(store.id, ['Reopened']);
    assert.equal((await issues(second)).get('Reopened')!.status, 'ignored');
    await decide(second, 'Reopened', 'open');

    const third = await issues(await analyse(store.id, ['Fixed', 'Reopened']));
    assert.equal(third.get('Fixed')!.status, 'open');
    assert.equal(third.get('Reopened')!.status, 'open');
  });

  it('does not carry anything over from a different shop, or from another store', async () => {
    const store = await newStore();
    const first = await analyse(store.id, ['Ignored']);
    await decide(first, 'Ignored', 'ignored');

    const other = await newStore();
    assert.equal((await issues(await analyse(other.id, ['Ignored']))).get('Ignored')!.status, 'open');
    assert.equal((await issues(await analyse(store.id, ['Ignored'], 'new-shop.myshopify.com'))).get('Ignored')!.status, 'open');

    const [latest] = await db.select().from(findings).where(eq(findings.title, 'Ignored')).orderBy(desc(findings.id)).limit(1);
    assert.equal(latest!.statusChangedAt, null);
  });
});
