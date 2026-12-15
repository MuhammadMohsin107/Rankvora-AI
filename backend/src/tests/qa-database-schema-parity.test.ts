// ─── QA database: schema.ts and the SQL migrations describe the same database ──
// drizzle-d1/*.sql is what Cloudflare D1 (and every test database) is built from; src/db/schema.ts is
// what Drizzle queries are typed and built against. If they drift, a query compiles and passes review
// and then fails on D1 for a column or index that is not there. This builds the database from the real
// migrations in memory, reads it back through SQLite's own catalogue and compares it, table by table,
// with what schema.ts declares: columns, types, NOT NULL, primary keys, defaults, foreign keys with
// their ON DELETE action, indexes (unique, columns, partial WHERE) and CHECK constraints.
// (Also verified out of band with drizzle-kit generate against an empty snapshot: the full-schema DDL
// and the migration-built database have identical sqlite_master entries.)

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

await import('./helpers/database.js');
const { getTableConfig } = await import('drizzle-orm/sqlite-core');
const { is, sql } = await import('drizzle-orm');
const { SQLiteTable } = await import('drizzle-orm/sqlite-core');
const { queryRows } = await import('../db/client.js');
const schema = await import('../db/schema.js');

const tables = Object.values(schema).filter((value) => is(value, SQLiteTable)) as unknown as Array<InstanceType<typeof SQLiteTable>>;

describe('schema.ts ↔ drizzle-d1 migrations', () => {
  it('declares exactly the tables the migrations leave behind', () => {
    const inDatabase = queryRows("select name from sqlite_master where type = 'table' and name not like 'sqlite_%'").map((row) => String(row.name)).sort();
    const inSchema = tables.map((table) => getTableConfig(table).name).sort();
    assert.deepEqual(inSchema, inDatabase);
    assert.ok(!inDatabase.includes('user_sessions'), 'migration 0002 drops user_sessions');
  });

  for (const table of tables) {
    const config = getTableConfig(table);

    it(`${config.name}: columns, types, nullability, primary key and defaults match`, () => {
      const real = queryRows(`pragma table_info('${config.name}')`);
      assert.deepEqual(
        config.columns.map((column) => column.name),
        real.map((row) => String(row.name)),
        'column names and order',
      );
      for (const column of config.columns) {
        const actual = real.find((row) => row.name === column.name)!;
        assert.equal(Boolean(actual.notnull), column.notNull, `${config.name}.${column.name} NOT NULL`);
        assert.equal(Boolean(actual.pk), column.primary, `${config.name}.${column.name} primary key`);
        const declared = column.getSQLType().toLowerCase().replace(/\(\d+\)/, '');
        assert.equal(String(actual.type).toLowerCase().replace(/\(\d+\)/, ''), declared, `${config.name}.${column.name} type`);
        // A default declared in schema.ts must exist in the database, and vice versa.
        if (!column.primary) assert.equal(actual.dflt_value !== null, column.hasDefault, `${config.name}.${column.name} has a default`);
      }
    });

    it(`${config.name}: foreign keys and their ON DELETE actions match`, () => {
      const real = queryRows(`pragma foreign_key_list('${config.name}')`)
        .map((row) => `${row.from}->${row.table}.${row.to}:${String(row.on_delete).toLowerCase()}`)
        .sort();
      const declared = config.foreignKeys
        .map((key) => {
          const reference = key.reference();
          return `${reference.columns[0]!.name}->${getTableConfig(reference.foreignTable).name}.${reference.foreignColumns[0]!.name}:${(key.onDelete ?? 'no action').toLowerCase()}`;
        })
        .sort();
      assert.deepEqual(declared, real);
    });

    it(`${config.name}: indexes (unique, columns, partial WHERE) match`, () => {
      const real = queryRows(`select name, sql from sqlite_master where type = 'index' and tbl_name = '${config.name}' and sql is not null`);
      const declaredNames = new Set<string>();
      for (const index of config.indexes) {
        const name = index.config.name;
        declaredNames.add(name);
        const actual = real.find((row) => row.name === name);
        assert.ok(actual, `index ${name} is in the migrations`);
        const text = String(actual.sql);
        assert.equal(/create unique index/i.test(text), Boolean(index.config.unique), `${name} uniqueness`);
        const columns = index.config.columns.map((column) => ('name' in column ? column.name : '?'));
        const onList = /\(([^)]*)\)/.exec(text)![1]!.split(',').map((part) => part.replace(/[`"\s]/g, ''));
        assert.deepEqual(onList, columns, `${name} columns`);
        assert.equal(/\swhere\s/i.test(text), Boolean(index.config.where), `${name} is partial`);
      }
      // Single-column .unique() shorthands become unique indexes named <table>_<column>_unique.
      for (const row of real) {
        if (declaredNames.has(String(row.name))) continue;
        const uniqueColumns = config.columns.filter((column) => column.isUnique && `${config.name}_${column.name}_unique` === row.name);
        assert.equal(uniqueColumns.length, 1, `index ${String(row.name)} exists in the migrations but is not declared in schema.ts`);
      }
    });

    it(`${config.name}: CHECK constraints match`, () => {
      const ddl = String(queryRows(`select sql from sqlite_master where type = 'table' and name = '${config.name}'`)[0]!.sql);
      const real = [...ddl.matchAll(/CONSTRAINT\s+"([^"]+)"\s+CHECK\s*\(/g)].map((match) => match[1]!).sort();
      assert.deepEqual(config.checks.map((check) => check.name).sort(), real);
      // The allowed-value lists are what matter: compare every quoted literal in each CHECK.
      const literals = (text: string) => [...text.matchAll(/'([^']*)'/g)].map((match) => match[1]!).sort().join('|');
      for (const check of config.checks) {
        const start = ddl.indexOf(`CONSTRAINT "${check.name}" CHECK`);
        const end = ddl.indexOf('CONSTRAINT', start + 10);
        const body = ddl.slice(start, end === -1 ? undefined : end);
        const chunks = (check.value as unknown as { queryChunks: unknown[] }).queryChunks;
        const declared = chunks.map((chunk) => (chunk && typeof chunk === 'object' && 'value' in chunk ? (chunk as { value: string[] }).value.join('') : '')).join('');
        assert.equal(literals(body), literals(declared), `${check.name} allowed values`);
      }
    });
  }

  it('every migration file is listed in the journal and has a snapshot', async () => {
    const { readdirSync, readFileSync } = await import('node:fs');
    const { resolve } = await import('node:path');
    const folder = resolve(import.meta.dirname, '../../drizzle-d1');
    const files = readdirSync(folder).filter((name) => name.endsWith('.sql')).sort();
    const journal = JSON.parse(readFileSync(resolve(folder, 'meta/_journal.json'), 'utf8')) as { entries: Array<{ tag: string; idx: number }> };
    assert.deepEqual(journal.entries.map((entry) => `${entry.tag}.sql`), files);
    for (const entry of journal.entries) {
      const snapshot = readdirSync(resolve(folder, 'meta')).find((name) => name.startsWith(String(entry.idx).padStart(4, '0')) && name.endsWith('snapshot.json'));
      assert.ok(snapshot, `snapshot for ${entry.tag}`);
    }
  });

  it('timestamps default to whole epoch milliseconds, booleans to 0/1', async () => {
    const { db } = await import('../db/client.js');
    const { insertReturning } = await import('../db/returning.js');
    const user = await insertReturning(schema.users, { fullName: 'T', email: 'parity@example.com' });
    const raw = queryRows(`select created_at, notify_analysis_complete, notify_product_updates, reduce_motion, typeof(created_at) as t from users where id = ${user.id}`)[0]!;
    assert.equal(raw.t, 'integer');
    assert.ok(Number(raw.created_at) > 1_700_000_000_000, 'milliseconds, not seconds');
    assert.equal(Number(raw.created_at) % 1000, 0, 'MySQL DATETIME parity: whole seconds');
    assert.deepEqual([raw.notify_analysis_complete, raw.notify_product_updates, raw.reduce_motion], [1, 0, 0]);
    assert.ok(user.createdAt instanceof Date);
    assert.equal(user.notifyAnalysisComplete, true);
    void db; void sql;
  });
});
