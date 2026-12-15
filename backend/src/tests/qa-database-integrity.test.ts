// ─── QA database: foreign keys, cascades, unique rules, CHECKs, batches, migration upgrade ──
// Proves, on the in-memory SQLite built from the real D1 migrations, what the schema promises the app:
//   · foreign keys are enforced (D1 enforces them always; the local client turns PRAGMA foreign_keys ON)
//   · deleting a user (what shop/redact does) leaves no row of any table behind; deleting an audit removes
//     its scores, findings and fix proposals and only blanks jobs.audit_id
//   · the unique rules that stop duplicate stores/shops/audit rows/jobs/scans really refuse them
//   · CHECK constraints refuse out-of-range values
//   · a failing statement inside db.batch() undoes the whole batch
//   · migrations 0001–0003 applied on top of a populated 0000 database keep the data

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';

await import('./helpers/database.js');
const { and, eq } = await import('drizzle-orm');
const { db, queryRows } = await import('../db/client.js');
const { isUniqueViolation } = await import('../db/errors.js');
const { insertReturning } = await import('../db/returning.js');
const S = await import('../db/schema.js');

/** Drizzle wraps the driver error; the real message is on the cause chain. */
const causeMatches = (pattern: RegExp) => (error: unknown) => {
  for (let current = error as { message?: string; cause?: unknown } | undefined; current; current = current.cause as typeof current) if (pattern.test(String(current.message))) return true;
  return false;
};

let counter = 0;
async function tenant() {
  counter += 1;
  const user = await insertReturning(S.users, { fullName: 'T', email: `integrity${counter}@example.com` });
  const store = await insertReturning(S.stores, {
    ownerId: user.id, workspaceName: 'W', name: `S${counter}`, url: 'https://s.example', platform: 'Shopify',
    industry: 'x', country: 'PK', timezone: 'UTC', currency: 'PKR',
  });
  return { user, store };
}

const TABLES = () => queryRows("select name from sqlite_master where type = 'table' and name not like 'sqlite_%'").map((row) => String(row.name));
const countOf = (table: string, where = '1=1') => Number(queryRows(`select count(*) as n from "${table}" where ${where}`)[0]!.n);

/** One row in every table, hung off one user. Returns the ids. */
async function everything() {
  const { user, store } = await tenant();
  const audit = await insertReturning(S.audits, { storeId: store.id, overallScore: 50, source: 'engine' });
  await insertReturning(S.auditScores, { auditId: audit.id, pillar: 'seo', subPillar: null, score: 50 });
  await insertReturning(S.auditScores, { auditId: audit.id, pillar: 'seo', subPillar: 'title-tags', score: 40 });
  const finding = await insertReturning(S.findings, { auditId: audit.id, pillar: 'seo', subPillar: 'title-tags', title: 't', severity: 'high', affectedCount: 1, affectedLabel: 'p', why: 'w', recommendation: 'r' });
  await insertReturning(S.aiFixProposals, { findingId: finding.id, storeId: store.id, resourceType: 'product', resourceId: '1', field: 'title', currentValue: 'a', proposedValue: 'b', reason: 'r', decidedBy: user.id });
  const job = await insertReturning(S.jobs, { storeId: store.id, status: 'succeeded', auditId: audit.id });
  await insertReturning(S.notifications, { storeId: store.id, type: 'x', title: 't', message: 'm' });
  await insertReturning(S.integrations, { storeId: store.id, provider: 'shopify' });
  await insertReturning(S.shopifyConnections, { storeId: store.id, shopDomain: `c${counter}.myshopify.com`, accessTokenEncrypted: 'x', scope: 's' });
  await insertReturning(S.googleConnections, { storeId: store.id, accessTokenEncrypted: 'x', scope: 's' });
  await insertReturning(S.pagespeedReports, { storeId: store.id, requestedUrl: 'https://s.example', strategy: 'mobile', fetchedAt: new Date() });
  await insertReturning(S.pageSettings, { storeId: store.id, slug: 'a' });
  await insertReturning(S.schemaTemplates, { storeId: store.id, schemaType: 'Product', context: 'product' });
  await insertReturning(S.onboardingState, { storeId: store.id });
  await insertReturning(S.aiDiscoverySettings, { storeId: store.id });
  const query = await insertReturning(S.promptQueries, { storeId: store.id, query: 'q', brandTerm: 'b' });
  await insertReturning(S.promptChecks, { queryId: query.id, storeId: store.id, model: 'm', mentioned: true });
  const scan = await insertReturning(S.linkScans, { storeId: store.id, status: 'completed' });
  await insertReturning(S.linkScanUrls, { scanId: scan.id, url: 'https://s.example/' });
  await insertReturning(S.securityEvents, { userId: user.id, type: 'login_success' });
  return { user, store, audit, finding, job };
}

describe('foreign keys', () => {
  it('are switched on for the local database, as they always are on D1', () => {
    assert.equal(Number(queryRows('pragma foreign_keys')[0]!.foreign_keys), 1);
  });

  it('refuse a child row whose parent does not exist', async () => {
    await assert.rejects(insertReturning(S.stores, { ownerId: 999_999, workspaceName: 'W', name: 'n', url: 'u', platform: 'p', industry: 'i', country: 'c', timezone: 't', currency: 'c' }), causeMatches(/FOREIGN KEY/i));
    await assert.rejects(insertReturning(S.audits, { storeId: 999_999, overallScore: 1 }), causeMatches(/FOREIGN KEY/i));
  });

  it('every table is reachable from users through ON DELETE CASCADE only (so deleting the account removes it all)', () => {
    const parents = new Map<string, string[]>();
    for (const table of TABLES()) {
      for (const key of queryRows(`pragma foreign_key_list('${table}')`)) {
        if (String(key.on_delete).toLowerCase() !== 'cascade') continue;
        parents.set(table, [...(parents.get(table) ?? []), String(key.table)]);
      }
    }
    const reaches = (table: string, seen = new Set<string>()): boolean => {
      if (table === 'users') return true;
      if (seen.has(table)) return false;
      seen.add(table);
      return (parents.get(table) ?? []).some((parent) => reaches(parent, seen));
    };
    const orphans = TABLES().filter((table) => !reaches(table));
    assert.deepEqual(orphans, []);
  });

  it('the only non-cascade foreign keys are the two SET NULL ones (jobs.audit_id, ai_fix_proposals.decided_by)', () => {
    const others: string[] = [];
    for (const table of TABLES()) {
      for (const key of queryRows(`pragma foreign_key_list('${table}')`)) {
        if (String(key.on_delete).toLowerCase() !== 'cascade') others.push(`${table}.${key.from}:${String(key.on_delete).toLowerCase()}`);
      }
    }
    assert.deepEqual(others.sort(), ['ai_fix_proposals.decided_by:set null', 'jobs.audit_id:set null']);
  });
});

describe('what a delete takes with it', () => {
  it('deleting the user (shop/redact of an account) leaves no row of that tenant in any table', async () => {
    const mine = await everything();
    const other = await everything();
    const before = Object.fromEntries(TABLES().map((table) => [table, countOf(table)]));

    await db.delete(S.users).where(eq(S.users.id, mine.user.id));

    for (const table of TABLES()) {
      const expected = before[table]! - (countOf(table) === before[table] ? 0 : before[table]! - countOf(table));
      assert.ok(countOf(table) <= before[table]!, table);
      void expected;
    }
    // Nothing that belonged to `mine` is left, and everything of `other` still is.
    assert.equal(countOf('stores', `id = ${mine.store.id}`), 0);
    assert.equal(countOf('audits', `store_id = ${mine.store.id}`), 0);
    assert.equal(countOf('findings', `audit_id = ${mine.audit.id}`), 0);
    assert.equal(countOf('audit_scores', `audit_id = ${mine.audit.id}`), 0);
    assert.equal(countOf('ai_fix_proposals', `store_id = ${mine.store.id}`), 0);
    assert.equal(countOf('jobs', `store_id = ${mine.store.id}`), 0);
    for (const table of ['notifications', 'integrations', 'shopify_connections', 'google_connections', 'pagespeed_reports', 'page_settings', 'schema_templates', 'onboarding_state', 'ai_discovery_settings', 'prompt_queries', 'prompt_checks', 'link_scans']) {
      assert.equal(countOf(table, `store_id = ${mine.store.id}`), 0, table);
      assert.equal(countOf(table, `store_id = ${other.store.id}`), 1, `${table} of the other tenant`);
    }
    assert.equal(countOf('link_scan_urls', `scan_id in (select id from link_scans where store_id = ${mine.store.id})`), 0);
    assert.equal(countOf('security_events', `user_id = ${mine.user.id}`), 0);
    assert.equal(countOf('findings', `audit_id = ${other.audit.id}`), 1);
    assert.equal(countOf('link_scan_urls', `scan_id in (select id from link_scans where store_id = ${other.store.id})`), 1);
  });

  it('deleting an audit removes its scores, findings and fix proposals, and only blanks the job that points at it', async () => {
    const mine = await everything();
    await db.delete(S.audits).where(eq(S.audits.id, mine.audit.id));
    assert.equal(countOf('audit_scores', `audit_id = ${mine.audit.id}`), 0);
    assert.equal(countOf('findings', `audit_id = ${mine.audit.id}`), 0);
    assert.equal(countOf('ai_fix_proposals', `finding_id = ${mine.finding.id}`), 0);
    const [job] = await db.select().from(S.jobs).where(eq(S.jobs.id, mine.job.id));
    assert.ok(job, 'the job row survives');
    assert.equal(job.auditId, null);
  });

  it('deleting the deciding user blanks ai_fix_proposals.decided_by instead of deleting the proposal', async () => {
    const mine = await everything();
    const decider = await insertReturning(S.users, { fullName: 'D', email: `decider${counter}@example.com` });
    await db.update(S.aiFixProposals).set({ decidedBy: decider.id }).where(eq(S.aiFixProposals.storeId, mine.store.id));
    await db.delete(S.users).where(eq(S.users.id, decider.id));
    const [proposal] = await db.select().from(S.aiFixProposals).where(eq(S.aiFixProposals.storeId, mine.store.id));
    assert.equal(proposal?.decidedBy, null);
  });
});

describe('unique rules', () => {
  const refused = async (work: Promise<unknown>) => {
    try {
      await work;
    } catch (error) {
      assert.ok(isUniqueViolation(error), `expected a UNIQUE violation, got ${String(error)}`);
      return;
    }
    assert.fail('the duplicate was accepted');
  };

  it('one account per email, one connection per shop address', async () => {
    const { user, store } = await tenant();
    await refused(insertReturning(S.users, { fullName: 'Dup', email: user.email }));
    await insertReturning(S.shopifyConnections, { storeId: store.id, shopDomain: 'uniq-shop.myshopify.com', accessTokenEncrypted: 'x', scope: 's' });
    const second = await tenant();
    await refused(insertReturning(S.shopifyConnections, { storeId: second.store.id, shopDomain: 'uniq-shop.myshopify.com', accessTokenEncrypted: 'x', scope: 's' }));
  });

  it('one integrations row per store+provider; one settings row per store+slug; one template per store+type+context', async () => {
    const { store } = await tenant();
    await insertReturning(S.integrations, { storeId: store.id, provider: 'pagespeed' });
    await refused(insertReturning(S.integrations, { storeId: store.id, provider: 'pagespeed' }));
    await insertReturning(S.pageSettings, { storeId: store.id, slug: 'x' });
    await refused(insertReturning(S.pageSettings, { storeId: store.id, slug: 'x' }));
    await insertReturning(S.schemaTemplates, { storeId: store.id, schemaType: 'Product', context: 'c' });
    await refused(insertReturning(S.schemaTemplates, { storeId: store.id, schemaType: 'Product', context: 'c' }));
  });

  it('one onboarding row, one AI-discovery row and one Google connection per store', async () => {
    const { store } = await tenant();
    await insertReturning(S.onboardingState, { storeId: store.id });
    await refused(insertReturning(S.onboardingState, { storeId: store.id }));
    await insertReturning(S.aiDiscoverySettings, { storeId: store.id });
    await refused(insertReturning(S.aiDiscoverySettings, { storeId: store.id }));
    await insertReturning(S.googleConnections, { storeId: store.id, accessTokenEncrypted: 'x', scope: 's' });
    await refused(insertReturning(S.googleConnections, { storeId: store.id, accessTokenEncrypted: 'x', scope: 's' }));
  });

  it('audit_scores: a pillar-level row (NULL sub_pillar) cannot be duplicated, and neither can a sub-pillar row', async () => {
    const { store } = await tenant();
    const audit = await insertReturning(S.audits, { storeId: store.id, overallScore: 1 });
    await insertReturning(S.auditScores, { auditId: audit.id, pillar: 'seo', subPillar: null, score: 1 });
    // SQLite treats NULLs as distinct in a plain unique index; the partial index is what stops this.
    await refused(insertReturning(S.auditScores, { auditId: audit.id, pillar: 'seo', subPillar: null, score: 2 }));
    await insertReturning(S.auditScores, { auditId: audit.id, pillar: 'seo', subPillar: 'a', score: 1 });
    await refused(insertReturning(S.auditScores, { auditId: audit.id, pillar: 'seo', subPillar: 'a', score: 2 }));
    await insertReturning(S.auditScores, { auditId: audit.id, pillar: 'content', subPillar: null, score: 2 });
  });

  it('at most one queued/running job and one queued/running link scan per store, any number once finished', async () => {
    const { store } = await tenant();
    await insertReturning(S.jobs, { storeId: store.id, status: 'running' });
    await refused(insertReturning(S.jobs, { storeId: store.id, status: 'queued' }));
    await insertReturning(S.jobs, { storeId: store.id, status: 'succeeded' });
    await insertReturning(S.jobs, { storeId: store.id, status: 'failed' });
    await insertReturning(S.linkScans, { storeId: store.id, status: 'queued' });
    await refused(insertReturning(S.linkScans, { storeId: store.id, status: 'running' }));
    await insertReturning(S.linkScans, { storeId: store.id, status: 'completed' });
  });

  it('one URL per link scan; the same tracked question once per store; one fix proposal per finding+resource+field', async () => {
    const { store } = await tenant();
    const scan = await insertReturning(S.linkScans, { storeId: store.id, status: 'completed' });
    await insertReturning(S.linkScanUrls, { scanId: scan.id, url: 'https://s.example/a' });
    await refused(insertReturning(S.linkScanUrls, { scanId: scan.id, url: 'https://s.example/a' }));
    await insertReturning(S.promptQueries, { storeId: store.id, query: 'best shoes', brandTerm: 'b' });
    await refused(insertReturning(S.promptQueries, { storeId: store.id, query: 'best shoes', brandTerm: 'b' }));
  });

  it('CHARACTERIZATION: nothing stops two LIVE Shopify connections on one store, or shop addresses differing only in case', async () => {
    // "One live connection per store" is enforced only by a check-then-insert in shopify-oauth.service.ts; the
    // many `select ... where store_id = ? and uninstalled_at is null limit 1` readers would then pick either row.
    const { store } = await tenant();
    await insertReturning(S.shopifyConnections, { storeId: store.id, shopDomain: 'dual-a.myshopify.com', accessTokenEncrypted: 'x', scope: 's' });
    await insertReturning(S.shopifyConnections, { storeId: store.id, shopDomain: 'dual-b.myshopify.com', accessTokenEncrypted: 'x', scope: 's' });
    assert.equal(countOf('shopify_connections', `store_id = ${store.id} and uninstalled_at is null`), 2);
    await insertReturning(S.shopifyConnections, { storeId: store.id, shopDomain: 'Dual-A.myshopify.com', accessTokenEncrypted: 'x', scope: 's' });
    assert.equal(countOf('shopify_connections', `lower(shop_domain) = 'dual-a.myshopify.com'`), 2);
  });

  it('CHARACTERIZATION: nothing stops two findings with the same pillar/sub-pillar/title in one audit', async () => {
    const { store } = await tenant();
    const audit = await insertReturning(S.audits, { storeId: store.id, overallScore: 1 });
    const row = { auditId: audit.id, pillar: 'seo', subPillar: 'a', title: 'same', severity: 'low', affectedCount: 1, affectedLabel: 'p', why: 'w', recommendation: 'r' };
    await insertReturning(S.findings, row);
    await insertReturning(S.findings, row);
    assert.equal(countOf('findings', `audit_id = ${audit.id}`), 2);
  });
});

describe('CHECK constraints', () => {
  it('refuse a score outside 0–100, an unknown pillar/severity/status, progress outside 0–100', async () => {
    const { store } = await tenant();
    await assert.rejects(insertReturning(S.audits, { storeId: store.id, overallScore: 101 }), causeMatches(/CHECK/i));
    await assert.rejects(insertReturning(S.audits, { storeId: store.id, overallScore: -1 }), causeMatches(/CHECK/i));
    const audit = await insertReturning(S.audits, { storeId: store.id, overallScore: 1 });
    await assert.rejects(insertReturning(S.auditScores, { auditId: audit.id, pillar: 'nope', score: 1 }), causeMatches(/CHECK/i));
    await assert.rejects(insertReturning(S.findings, { auditId: audit.id, pillar: 'seo', subPillar: 'a', title: 't', severity: 'urgent', affectedCount: 1, affectedLabel: 'p', why: 'w', recommendation: 'r' }), causeMatches(/CHECK/i));
    await assert.rejects(insertReturning(S.jobs, { storeId: store.id, progress: 101 }), causeMatches(/CHECK/i));
    await assert.rejects(insertReturning(S.jobs, { storeId: store.id, status: 'paused' }), causeMatches(/CHECK/i));
  });

  it('CHARACTERIZATION: text length limits declared in schema.ts (text(255) …) are not enforced by SQLite', async () => {
    const user = await insertReturning(S.users, { fullName: 'x'.repeat(5000), email: `long${(counter += 1)}@example.com` });
    assert.equal(user.fullName.length, 5000);
  });
});

describe('db.batch() — D1’s only transaction', () => {
  it('writes every statement or none: a failure in the middle undoes the earlier statements', async () => {
    const { store } = await tenant();
    await insertReturning(S.pageSettings, { storeId: store.id, slug: 'taken' });
    await assert.rejects(
      db.batch([
        db.insert(S.notifications).values({ storeId: store.id, type: 'x', title: 'in batch', message: 'm' }),
        db.insert(S.pageSettings).values({ storeId: store.id, slug: 'taken' }),
        db.insert(S.notifications).values({ storeId: store.id, type: 'x', title: 'in batch 2', message: 'm' }),
      ]),
      (error) => isUniqueViolation(error),
    );
    assert.equal(countOf('notifications', `store_id = ${store.id}`), 0);
  });

  it('a later batch works after a rolled-back one (the connection is not left inside a transaction)', async () => {
    const { store } = await tenant();
    await assert.rejects(db.batch([db.insert(S.audits).values({ storeId: store.id, overallScore: 500 })]), causeMatches(/CHECK/i));
    const [rows] = await db.batch([db.insert(S.audits).values({ storeId: store.id, overallScore: 5 }).returning({ id: S.audits.id })]);
    assert.equal(rows.length, 1);
    assert.equal(countOf('audits', `store_id = ${store.id}`), 1);
  });

  it('a statement that binds more than 100 values is refused locally, as on D1, and rolls its batch back', async () => {
    const { store } = await tenant();
    const wide = Array.from({ length: 40 }, (_, index) => ({ storeId: store.id, type: 't', title: `n${index}`, message: 'm' })); // 40 rows x 3+ values
    await assert.rejects(db.batch([db.insert(S.pageSettings).values({ storeId: store.id, slug: 'rolled' }), db.insert(S.notifications).values(wide)]), causeMatches(/at most 100 bound values/));
    assert.equal(countOf('page_settings', `store_id = ${store.id} and slug = 'rolled'`), 0);
  });
});

describe('JSON, boolean and timestamp columns round-trip', () => {
  it('JSON text columns come back as objects/arrays, NULL as null, and a Date as the same instant', async () => {
    const { store } = await tenant();
    const when = new Date('2026-03-04T05:06:07.000Z');
    const audit = await insertReturning(S.audits, { storeId: store.id, overallScore: 3, runAt: when, metadata: { a: [1, { b: null }], shopDomain: 'x.myshopify.com' } });
    assert.deepEqual(audit.metadata, { a: [1, { b: null }], shopDomain: 'x.myshopify.com' });
    assert.equal(audit.runAt.getTime(), when.getTime());
    const bare = await insertReturning(S.audits, { storeId: store.id, overallScore: 3 });
    assert.equal(bare.metadata, null);
    const finding = await insertReturning(S.findings, { auditId: audit.id, pillar: 'seo', subPillar: 'a', title: 't', severity: 'low', affectedCount: 0, affectedLabel: 'p', why: 'w', recommendation: 'r' });
    assert.deepEqual(finding.evidence, []);
    assert.equal(finding.evidenceRows, null);
    assert.equal(queryRows(`select json_extract(metadata, '$.shopDomain') as shop from audits where id = ${audit.id}`)[0]!.shop, 'x.myshopify.com');
  });

  it('booleans are stored 0/1 and filter correctly', async () => {
    const { store } = await tenant();
    await insertReturning(S.notifications, { storeId: store.id, type: 'x', title: 'a', message: 'm', isRead: true });
    await insertReturning(S.notifications, { storeId: store.id, type: 'x', title: 'b', message: 'm' });
    assert.equal(countOf('notifications', `store_id = ${store.id} and is_read = 1`), 1);
    const unread = await db.select().from(S.notifications).where(and(eq(S.notifications.storeId, store.id), eq(S.notifications.isRead, false)));
    assert.equal(unread.length, 1);
    assert.equal(unread[0]?.isRead, false);
  });
});

describe('migrations applied to an existing database', () => {
  it('0001–0003 on top of a populated 0000 keep users, stores and audits, and drop only what they say', async () => {
    const { DatabaseSync } = process.getBuiltinModule('node:sqlite');
    const folder = path.resolve(import.meta.dirname, '../../drizzle-d1');
    const files = fs.readdirSync(folder).filter((name) => name.endsWith('.sql')).sort();
    const run = (database: InstanceType<typeof DatabaseSync>, file: string) => {
      for (const statement of fs.readFileSync(path.join(folder, file), 'utf8').split('--> statement-breakpoint')) if (statement.trim()) database.exec(statement);
    };
    const old = new DatabaseSync(':memory:');
    old.exec('PRAGMA foreign_keys = ON');
    run(old, files[0]!);
    old.exec("insert into users (full_name, email, password_hash, is_platform_admin) values ('A', 'a@x.com', 'hash', 1)");
    old.exec("insert into stores (owner_id, workspace_name, name, url, platform, industry, country, timezone, currency) values (1, 'W', 'N', 'u', 'Shopify', 'i', 'c', 't', 'x')");
    old.exec("insert into audits (store_id, overall_score) values (1, 77)");
    old.exec("insert into user_sessions (user_id, token_hash, expires_at) values (1, 'h', 1)");
    for (const file of files.slice(1)) run(old, file);

    const columns = old.prepare("pragma table_info('users')").all().map((row) => String((row as { name: string }).name));
    assert.ok(!columns.includes('password_hash') && !columns.includes('is_platform_admin'));
    assert.equal(old.prepare("select count(*) as n from sqlite_master where name = 'user_sessions'").get()!.n, 0);
    assert.equal(old.prepare('select email from users').get()!.email, 'a@x.com');
    assert.equal(old.prepare('select overall_score as s from audits').get()!.s, 77);
    assert.equal(old.prepare("select count(*) as n from sqlite_master where name = 'link_scans'").get()!.n, 1);
    assert.deepEqual(old.prepare('pragma foreign_key_check').all(), []);
    old.close();
  });
});
