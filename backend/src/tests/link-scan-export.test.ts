// ─── The link scan's spreadsheet is bounded, and says so when it is cut (npm test) ───
// The export used to read EVERY address with a problem into memory, and then every page of the scan, a hundred a query,
// to find the first three pages that link to each: a large scan made as many queries as it had pages (a Cloudflare
// Worker on the Free plan may make 50 in all) and as many rows as it had addresses. It is bounded now, and when a limit
// leaves something out the file says so in its first rows and in its name — it is never quietly shorter than the truth.
//
// A real (in-memory SQLite) database, with the scan written the way the engine writes it: one row per address, and on
// each page its links as JSON [[address, anchor], …]. Statements are counted as SQLite prepares them, which counts
// every statement of a batch separately, so the figures here can only be higher than D1's.

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { DatabaseSync } from 'node:sqlite';

await import('./helpers/database.js');
const { db, queryRows } = await import('../db/client.js');
const { insertReturning } = await import('../db/returning.js');
const { groupForD1 } = await import('../db/limits.js');
const { linkScans, linkScanUrls, stores, users } = await import('../db/schema.js');
const service = await import('../services/link-scan.service.js');
const { exportLinkScanCsv } = service;

// What the export promises, written out here so that changing a limit is a decision somebody makes in this file.
const MAX_ROWS = 20_000;
const PAGES_PER_READ = 100;
const MAX_PAGE_READS = 20;
/** What the Free plan allows one Worker invocation, with a good part of it left for everything else a request does. */
const QUERY_BUDGET = 30;

let statements = 0;
const originalPrepare = DatabaseSync.prototype.prepare;
DatabaseSync.prototype.prepare = function patched(this: DatabaseSync, ...args: Parameters<DatabaseSync['prepare']>) {
  statements += 1;
  return originalPrepare.apply(this, args);
};

const ORIGIN = 'https://shop.export.example';
let counter = 0;

async function fixture() {
  counter += 1;
  const user = await insertReturning(users, { fullName: 'Test', email: `export-${process.pid}-${counter}@example.com` });
  const store = await insertReturning(stores, {
    ownerId: user.id, workspaceName: 'W', name: 'Export', url: ORIGIN, platform: 'Shopify', industry: 'x', country: 'PK', timezone: 'UTC', currency: 'PKR',
  });
  const scan = await insertReturning(linkScans, { storeId: store.id, status: 'completed', finishedAt: new Date('2026-05-01T00:00:00Z'), origin: ORIGIN });
  return { userId: user.id, storeId: store.id, scanId: scan.id };
}

type Row = typeof linkScanUrls.$inferInsert;

/** Every column given, so each row binds the same number of values and the groups are the size D1 allows. */
function address(scanId: number, over: Partial<Row> & { url: string }): Row {
  return {
    scanId, role: 'target', internal: false, inSitemap: false, state: 'done', outcome: null, status: null, finalUrl: null, hops: 0,
    reason: null, detail: null, sourceCount: null, outlinks: null, checkedAt: null, ...over,
  };
}

const pageRow = (scanId: number, path: string, links: Array<[string, string]>) =>
  address(scanId, { url: `${ORIGIN}${path}`, role: 'page', internal: true, outcome: 'ok', status: 200, outlinks: JSON.stringify(links) });

async function seed(rows: Row[]) {
  const width = db.insert(linkScanUrls).values(rows[0]!).toSQL().params.length;
  const inserts = groupForD1(rows, () => width).map((group) => db.insert(linkScanUrls).values(group));
  // In batches, as the engine writes them: one transaction for each, which is also the quicker way to write thousands of rows.
  for (let start = 0; start < inserts.length; start += 80) await db.batch(inserts.slice(start, start + 80) as [(typeof inserts)[number], ...typeof inserts]);
}

/** `count` addresses that were asked about and not requested, written in one statement: what a store with that many has, without waiting on thousands of inserts. */
function seedSkipped(scanId: number, count: number) {
  queryRows(
    `WITH RECURSIVE n(i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM n WHERE i + 1 < ${count})
     INSERT INTO link_scan_urls (scan_id, url, role, internal, in_sitemap, state, outcome)
     SELECT ${scanId}, 'https://skipped.example/' || i, 'target', 0, 0, 'done', 'skipped' FROM n`,
  );
}

async function exported(userId: number, scanId: number, storeId: number) {
  statements = 0;
  const result = await exportLinkScanCsv(userId, scanId, storeId);
  return { ...result, queries: statements };
}

/** RFC 4180: the rows of a CSV text, each as its list of cells. */
function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index]!;
    if (quoted) {
      if (char !== '"') cell += char;
      else if (text[index + 1] === '"') { cell += '"'; index += 1; } else quoted = false;
    } else if (char === '"') quoted = true;
    else if (char === ',') { row.push(cell); cell = ''; }
    else if (char === '\r' && text[index + 1] === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; index += 1; }
    else cell += char;
  }
  row.push(cell);
  rows.push(row);
  return rows;
}

const HEADER = 'Result,Points to,Link,HTTP status,What happened,Ends at,Pages linking to it,Listed in sitemap,Found on (first three pages)';

describe('the link scan export, at a normal size', () => {
  it('is written exactly as it always was: dead ends first, most-linked first, the first three pages for each', async () => {
    const { userId, storeId, scanId } = await fixture();
    const dead = `${ORIGIN}/dead`;
    const old = `${ORIGIN}/old`;
    await seed([
      pageRow(scanId, '/pages/a', [[dead, 'Gone page'], ['https://other.example/gone', 'Partner "best" site'], [old, 'Old']]),
      pageRow(scanId, '/pages/b', [[dead, 'Gone page again'], [old, '']]),
      pageRow(scanId, '/pages/c', [[dead, '=cmd']]),
      pageRow(scanId, '/pages/d', [[dead, 'Fourth']]),
      address(scanId, { url: old, internal: true, outcome: 'redirect', status: 200, finalUrl: `${ORIGIN}/new`, hops: 1, detail: 'It redirects to /new.', sourceCount: 2 }),
      address(scanId, { url: 'https://skipped.example/y', outcome: 'skipped', sourceCount: 1 }),
      address(scanId, { url: 'https://other.example/gone', outcome: 'broken', status: 410, detail: 'Gone, "really".', sourceCount: 1 }),
      address(scanId, { url: dead, role: 'page', internal: true, inSitemap: true, outcome: 'broken', status: 404, detail: 'The page was not found (404).', sourceCount: 4 }),
      address(scanId, { url: 'https://shaky.example/z', outcome: 'unverified', sourceCount: 3 }),
      address(scanId, { url: 'https://blocked.example/x', outcome: 'blocked', status: 403, detail: 'The website refused the request.' }),
      // Not problems: an address that works, and one the scan never got to.
      address(scanId, { url: 'https://fine.example/', outcome: 'ok', status: 200, sourceCount: 9 }),
      address(scanId, { url: 'https://later.example/', state: 'pending' }),
    ]);

    const { csv, filename } = await exported(userId, scanId, storeId);

    assert.equal(filename, 'rankvora-ai-link-scan-2026-05-01.csv');
    assert.equal(csv, [
      HEADER,
      `Broken,Your store,${dead},404,The page was not found (404).,,4,Yes,"${ORIGIN}/pages/a (""Gone page"") | ${ORIGIN}/pages/b (""Gone page again"") | ${ORIGIN}/pages/c (""=cmd"")"`,
      `Broken,Another website,https://other.example/gone,410,"Gone, ""really"".",,1,No,"${ORIGIN}/pages/a (""Partner ""best"" site"")"`,
      `Redirects,Your store,${old},200,It redirects to /new.,${ORIGIN}/new,2,No,"${ORIGIN}/pages/a (""Old"") | ${ORIGIN}/pages/b"`,
      'Blocked — could not test,Another website,https://blocked.example/x,403,The website refused the request.,,0,No,',
      'Could not verify,Another website,https://shaky.example/z,,,,3,No,',
      'Not requested,Another website,https://skipped.example/y,,,,1,No,',
    ].join('\r\n'));
  });

  it('is an empty list under its header when nothing has a problem', async () => {
    const { userId, storeId, scanId } = await fixture();
    await seed([pageRow(scanId, '/pages/a', [['https://fine.example/', 'Fine']]), address(scanId, { url: 'https://fine.example/', outcome: 'ok', status: 200 })]);
    const { csv, filename } = await exported(userId, scanId, storeId);
    assert.equal(csv, HEADER);
    assert.equal(filename, 'rankvora-ai-link-scan-2026-05-01.csv');
  });
});

describe('the link scan export, when a limit leaves something out', () => {
  it('states its limits in the code, for the next person to change on purpose', () => {
    assert.equal((service as Record<string, unknown>).EXPORT_MAX_ROWS, MAX_ROWS);
    assert.equal((service as Record<string, unknown>).EXPORT_MAX_PAGE_READS, MAX_PAGE_READS);
    assert.ok(MAX_PAGE_READS + 10 <= QUERY_BUDGET, 'the page reads leave room for everything else a request does inside the Free plan’s 50');
  });

  it('lists the most important addresses when there are more than the limit, and says how many it left out', async () => {
    const { userId, storeId, scanId } = await fixture();
    const rows: Row[] = [];
    // The dead ends are written LAST, so being among the first ids is not what keeps them in the file.
    seedSkipped(scanId, MAX_ROWS);
    for (let index = 0; index < 25; index += 1) rows.push(address(scanId, { url: `https://gone.example/${index}`, outcome: 'broken', status: 404, detail: 'Not found.', sourceCount: 1 }));
    await seed(rows);

    const { csv, filename, queries } = await exported(userId, scanId, storeId);
    const lines = parseCsv(csv);

    assert.equal(filename, 'rankvora-ai-link-scan-2026-05-01-partial.csv', 'the name says the file is not everything');
    assert.deepEqual(lines[0], HEADER.split(','));
    const note = lines[1]!;
    assert.match(note[0]!, /^Note: /);
    assert.match(note[0]!, /20,000 of 20,025 addresses/);
    assert.match(note[0]!, /Internal Links page/);
    assert.equal(lines.length, 1 + 1 + MAX_ROWS, 'the header, the note, and the addresses the file lists');
    assert.ok(lines.every((cells) => cells.length === 9), 'every row has the columns the header names, so the file is still a valid spreadsheet');
    const broken = lines.slice(2).filter((cells) => cells[0] === 'Broken');
    assert.equal(broken.length, 25, 'every dead end is listed: what is left out is the least important');
    assert.equal(lines[2]![0], 'Broken');
    assert.ok(queries <= QUERY_BUDGET, `${queries} queries`);
  });

  it('is complete, and says nothing, at exactly the limit', async () => {
    const { userId, storeId, scanId } = await fixture();
    seedSkipped(scanId, MAX_ROWS);
    const { csv, filename } = await exported(userId, scanId, storeId);
    assert.equal(filename, 'rankvora-ai-link-scan-2026-05-01.csv');
    assert.equal(parseCsv(csv).length, 1 + MAX_ROWS);
    assert.doesNotMatch(csv, /Note: /);
  });

  it('reads at most a fixed number of pages’ links, and says when an address’s pages were not all found', async () => {
    const { userId, storeId, scanId } = await fixture();
    const PAGES = MAX_PAGE_READS * PAGES_PER_READ * 3;
    const early = `${ORIGIN}/early`;
    const late = `${ORIGIN}/late`;
    const rows: Row[] = [];
    for (let index = 0; index < PAGES; index += 1) {
      const links: Array<[string, string]> = [];
      if (index < 3) links.push([early, `early ${index}`]);
      if (index === 5) links.push([late, 'late once']);
      // The only page past the part of the scan the export reads that links to /late.
      if (index === PAGES - 2) links.push([late, 'late twice']);
      rows.push(pageRow(scanId, `/pages/${index}`, links));
    }
    rows.push(address(scanId, { url: early, internal: true, outcome: 'broken', status: 404, detail: 'Not found.', sourceCount: 3 }));
    rows.push(address(scanId, { url: late, internal: true, outcome: 'broken', status: 404, detail: 'Not found.', sourceCount: 2 }));
    await seed(rows);

    const { csv, filename, queries } = await exported(userId, scanId, storeId);
    const lines = parseCsv(csv);

    assert.ok(queries <= QUERY_BUDGET, `${queries} queries for ${PAGES} pages: it must not make one per hundred pages`);
    assert.equal(filename, 'rankvora-ai-link-scan-2026-05-01-partial.csv');
    assert.match(lines[1]![0]!, /^Note: /);
    assert.match(lines[1]![0]!, new RegExp(`first ${(MAX_PAGE_READS * PAGES_PER_READ).toLocaleString('en-US')} pages`));
    assert.match(lines[1]![0]!, /1 address lists fewer pages than link to it/);
    assert.ok(lines.every((cells) => cells.length === 9));
    const [earlyRow, lateRow] = [lines.find((cells) => cells[2] === early)!, lines.find((cells) => cells[2] === late)!];
    assert.equal(earlyRow[8]!.split(' | ').length, 3, 'an address whose three pages were found is whole');
    assert.equal(lateRow[6], '2', 'how many pages link to it is the scan’s own count, whatever was read');
    assert.equal(lateRow[8], `${ORIGIN}/pages/5 ("late once")`, 'and the pages that were found are listed');
  });

  it('does not say anything was left out when the pages it did not read had nothing more to give', async () => {
    const { userId, storeId, scanId } = await fixture();
    const PAGES = MAX_PAGE_READS * PAGES_PER_READ + 1_000;
    const dead = `${ORIGIN}/dead`;
    const rows: Row[] = [];
    for (let index = 0; index < PAGES; index += 1) rows.push(pageRow(scanId, `/pages/${index}`, index < 2 ? [[dead, `link ${index}`]] : []));
    rows.push(address(scanId, { url: dead, internal: true, outcome: 'broken', status: 404, detail: 'Not found.', sourceCount: 2 }));
    await seed(rows);

    const { csv, filename, queries } = await exported(userId, scanId, storeId);

    assert.ok(queries <= QUERY_BUDGET, `${queries} queries`);
    assert.equal(filename, 'rankvora-ai-link-scan-2026-05-01.csv');
    assert.doesNotMatch(csv, /Note: /);
    assert.equal(parseCsv(csv)[1]![8], `${ORIGIN}/pages/0 ("link 0") | ${ORIGIN}/pages/1 ("link 1")`);
  });

  it('stops reading pages as soon as every address has its three, so a small scan costs one read', async () => {
    const { userId, storeId, scanId } = await fixture();
    const quiet = await fixture();
    await seed([pageRow(quiet.scanId, '/pages/a', [])]);
    const baseline = (await exported(quiet.userId, quiet.scanId, quiet.storeId)).queries;

    const first = `${ORIGIN}/first`;
    const second = `${ORIGIN}/second`;
    const rows: Row[] = [];
    for (let index = 0; index < 450; index += 1) rows.push(pageRow(scanId, `/pages/${index}`, index < 3 ? [[first, 'a'], [second, 'b']] : []));
    rows.push(address(scanId, { url: first, internal: true, outcome: 'broken', status: 404, sourceCount: 3 }));
    rows.push(address(scanId, { url: second, internal: true, outcome: 'redirect', status: 200, finalUrl: `${ORIGIN}/third`, sourceCount: 3 }));
    await seed(rows);

    const { csv, queries } = await exported(userId, scanId, storeId);
    assert.equal(parseCsv(csv)[1]![8]!.split(' | ').length, 3);
    assert.ok(queries <= baseline + 1, `${queries} queries, where a scan with no addresses to look up makes ${baseline}: one read of the pages was enough`);
  });
});
