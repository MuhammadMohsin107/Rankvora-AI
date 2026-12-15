/**
 * ─── QA helper: a stand-in for the D1 rules the local SQLite does not enforce ──
 *
 * db/client.ts already refuses what D1 refuses for bound values (100) and statement length (100,000
 * bytes). It does NOT refuse a LIKE/GLOB pattern over 50 bytes, which D1 does (Cloudflare D1 limits:
 * "Maximum length of LIKE or GLOB patterns: 50 bytes"). This helper watches the statements the local
 * database really runs, so a test can say what D1 would have done with them.
 *
 * It only observes node:sqlite statements in this test process (DATABASE_PATH is ':memory:' there).
 * Import it AFTER './database.js' so the database exists; recording can be started and stopped at will.
 */

export interface RecordedStatement {
  sql: string;
  params: unknown[];
}

type StatementLike = Record<'all' | 'get' | 'run', (...params: unknown[]) => unknown>;

const { DatabaseSync } = process.getBuiltinModule('node:sqlite');

let recorded: RecordedStatement[] | null = null;
let patched = false;

function patch(): void {
  if (patched) return;
  patched = true;
  const prototype = DatabaseSync.prototype as unknown as { prepare: (text: string) => StatementLike };
  const original = prototype.prepare;
  prototype.prepare = function prepare(this: unknown, text: string) {
    const statement = original.call(this, text);
    for (const method of ['all', 'get', 'run'] as const) {
      const real = statement[method].bind(statement);
      statement[method] = (...params: unknown[]) => {
        recorded?.push({ sql: text, params });
        return real(...params);
      };
    }
    return statement;
  };
}

/** Runs `work` and returns every statement the database executed while it ran. */
export async function recordStatements(work: () => Promise<unknown>): Promise<RecordedStatement[]> {
  patch();
  const mine: RecordedStatement[] = [];
  const previous = recorded;
  recorded = mine;
  try {
    await work();
  } finally {
    recorded = previous;
  }
  return mine;
}

/** D1: "Maximum length of LIKE or GLOB patterns: 50 bytes". */
export const D1_MAX_LIKE_PATTERN_BYTES = 50;

/** The LIKE/GLOB patterns a statement binds, with their size in bytes. Literal patterns in the SQL text are included too. */
export function likePatterns(statement: RecordedStatement): Array<{ pattern: string; bytes: number }> {
  const found: Array<{ pattern: string; bytes: number }> = [];
  const bound = /\b(?:like|glob)\s+\?/gi;
  for (let match = bound.exec(statement.sql); match; match = bound.exec(statement.sql)) {
    const ordinal = (statement.sql.slice(0, match.index + match[0].length).match(/\?/g) ?? []).length - 1;
    const value = statement.params[ordinal];
    if (typeof value === 'string') found.push({ pattern: value, bytes: Buffer.byteLength(value) });
  }
  const literal = /\b(?:like|glob)\s+'((?:[^']|'')*)'/gi;
  for (let match = literal.exec(statement.sql); match; match = literal.exec(statement.sql)) {
    const value = (match[1] ?? '').replace(/''/g, "'");
    found.push({ pattern: value, bytes: Buffer.byteLength(value) });
  }
  return found;
}

/** The statements D1 would refuse for a LIKE/GLOB pattern over its limit. */
export function statementsD1WouldRefuseForLike(statements: RecordedStatement[]): Array<{ sql: string; bytes: number; pattern: string }> {
  return statements.flatMap((statement) =>
    likePatterns(statement)
      .filter((entry) => entry.bytes > D1_MAX_LIKE_PATTERN_BYTES)
      .map((entry) => ({ sql: statement.sql, bytes: entry.bytes, pattern: entry.pattern })));
}
