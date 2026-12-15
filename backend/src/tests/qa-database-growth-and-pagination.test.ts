// ─── QA database: what grows without bound, and which reads have no LIMIT ──
// Characterization tests. They pass today and document, with evidence, two scale facts so a change
// (a retention job, a LIMIT) shows up here as a deliberate edit:
//   1. Only link_scans (SCANS_KEPT = 3) and read notifications (on request) are ever pruned. Every other
//      tenant table only grows until the account is erased, so D1 storage and rows-read grow with age.
//   2. listPromptQueries() reads EVERY prompt_checks row of the store and trims to the newest few per
//      question in memory.
// Also pins pagination order stability for the list endpoints (ties are broken by id).

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';

await import('./helpers/database.js');
const { recordStatements } = await import('./helpers/qa-database-d1.js');
const { db } = await import('../db/client.js');
const { insertReturning } = await import('../db/returning.js');
const S = await import('../db/schema.js');
const { listPromptQueries } = await import('../services/ai-discovery.service.js');
const { listFindings } = await import('../services/finding.service.js');
const { findingListQuerySchema } = await import('../schemas/finding.schema.js');
const { listNotifications } = await import('../services/notification.service.js');

let counter = 0;
async function tenant() {
  counter += 1;
  const user = await insertReturning(S.users, { fullName: 'G', email: `growth${counter}@example.com` });
  const store = await insertReturning(S.stores, { ownerId: user.id, workspaceName: 'W', name: 'S', url: 'https://s.example', platform: 'Shopify', industry: 'x', country: 'PK', timezone: 'UTC', currency: 'PKR' });
  return { user, store };
}

function sourceFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === 'tests' ? [] : sourceFiles(full);
    return entry.name.endsWith('.ts') ? [full] : [];
  });
}

describe('retention', () => {
  it('the only tables application code ever DELETEs rows from', () => {
    const deleted = new Set<string>();
    for (const file of sourceFiles(path.resolve(import.meta.dirname, '..'))) {
      for (const match of fs.readFileSync(file, 'utf8').matchAll(/\.delete\((\w+)\)/g)) if (match[1]! in S) deleted.add(match[1]!);
    }
    // Everything else (audits' findings/scores, jobs, pagespeed_reports, prompt_checks, security_events,
    // link_scan_urls of kept scans …) is only ever removed by a foreign-key cascade from an account/store/audit
    // deletion, i.e. by shop/redact. There is no age-based cleanup anywhere.
    assert.deepEqual([...deleted].sort(), ['audits', 'jobs', 'linkScans', 'notifications', 'pageSettings', 'pagespeedReports', 'promptQueries', 'shopifyConnections', 'stores', 'users']);
  });
});

describe('listPromptQueries reads every observation', () => {
  it('400 stored checks → one statement returning 400 rows, no LIMIT, trimmed to the newest few in memory', async () => {
    const { store } = await tenant();
    const query = await insertReturning(S.promptQueries, { storeId: store.id, query: 'best shoes', brandTerm: 'b' });
    const rows = Array.from({ length: 400 }, (_, index) => ({ queryId: query.id, storeId: store.id, model: 'm', mentioned: index % 2 === 0, checkedAt: new Date(1_800_000_000_000 + index * 1000) }));
    for (let start = 0; start < rows.length; start += 9) await db.insert(S.promptChecks).values(rows.slice(start, start + 9));

    let result!: Awaited<ReturnType<typeof listPromptQueries>>;
    const statements = await recordStatements(async () => { result = await listPromptQueries(store.id); });
    const checks = statements.find((statement) => /from "prompt_checks"/i.test(statement.sql))!;
    assert.ok(checks);
    assert.ok(!/\blimit\s/i.test(checks.sql), 'no LIMIT on the prompt_checks read');
    assert.ok(result[0]!.observations.length < 400, 'trimmed in memory');
  });
});

describe('pagination order is stable', () => {
  it('findings that tie on severity and affected count come back in descending id order, page after page', async () => {
    const { user, store } = await tenant();
    const audit = await insertReturning(S.audits, { storeId: store.id, overallScore: 1, source: 'engine' });
    const ids: number[] = [];
    for (let index = 0; index < 7; index += 1) {
      ids.push((await insertReturning(S.findings, { auditId: audit.id, pillar: 'seo', subPillar: `s${index}`, title: 't', severity: 'high', affectedCount: 3, affectedLabel: 'p', why: 'w', recommendation: 'r' })).id);
    }
    const pages = [];
    for (const page of [1, 2, 3]) pages.push(...(await listFindings(user.id, findingListQuerySchema.parse({ limit: 3, page }), store.id)).items.map((item) => item.id));
    assert.deepEqual(pages, [...ids].reverse());
  });

  it('notifications written in the same second keep a fixed order (id breaks the tie)', async () => {
    const { user, store } = await tenant();
    for (let index = 0; index < 5; index += 1) await insertReturning(S.notifications, { storeId: store.id, type: 'x', title: `n${index}`, message: 'm' });
    const first = (await listNotifications(user.id, { limit: 5 }, store.id)).items.map((item) => item.id);
    const second = (await listNotifications(user.id, { limit: 5 }, store.id)).items.map((item) => item.id);
    assert.deepEqual(first, second);
    assert.deepEqual(first, [...first].sort((a, b) => b - a));
  });
});
