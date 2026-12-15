/**
 * ─── QA helper: load src/worker.ts (the Cloudflare entry point) under Node ───────────────────────────
 *
 * worker.ts imports `cloudflare:node`, `cloudflare:workers` and `drizzle-orm/d1`, none of which exist here. A module
 * resolve hook (node:module register) swaps each for a stand-in BEFORE worker.ts is imported:
 *
 *   cloudflare:node       httpServerHandler -> a handler that answers 200 (the Express app is not what is tested)
 *   cloudflare:workers    WorkflowEntrypoint / DurableObject base classes that keep `ctx` and `env`
 *   drizzle-orm/d1        drizzle() returns the in-memory SQLite database helpers/database.ts built from the D1
 *                         migration, so the Worker's own `runWithDatabase(openDatabase(env), …)` works unchanged
 *
 * Nothing here talks to Cloudflare. Import AFTER './database.js'.
 */
import { register } from 'node:module';

const stub = (code: string) => 'data:text/javascript,' + encodeURIComponent(code);

const STUBS: Record<string, string> = {
  'cloudflare:node': stub('export function httpServerHandler(){ return { fetch: async () => new Response("stub") } }'),
  'cloudflare:workers': stub(
    'export class WorkflowEntrypoint { constructor(ctx, env){ this.ctx = ctx; this.env = env; } }'
    + ' export class DurableObject { constructor(ctx, env){ this.ctx = ctx; this.env = env; } }',
  ),
  'drizzle-orm/d1': stub('export const drizzle = () => globalThis.__qaDatabase;'),
};

let registered = false;

export async function loadWorker() {
  if (!registered) {
    registered = true;
    register(
      'data:text/javascript,' + encodeURIComponent(
        `const STUBS = ${JSON.stringify(STUBS)};
         export async function resolve(specifier, context, next) {
           if (STUBS[specifier]) return { url: STUBS[specifier], shortCircuit: true };
           return next(specifier, context);
         }`,
      ),
    );
  }
  // `db` forwards to "the request's database, else the Node one". The Worker binds ITS database for everything it runs, and
  // binding the forwarder to itself would recurse — so the Node database's methods are captured here, outside any binding.
  const { db } = await import('../../db/client.js');
  const direct: Record<string, unknown> = {};
  for (const name of ['select', 'selectDistinct', 'insert', 'update', 'delete', 'run', 'all', 'get', 'values', 'batch', 'transaction', 'with', '$with', '$count', 'query', 'execute']) {
    direct[name] = (db as unknown as Record<string, unknown>)[name];
  }
  (globalThis as { __qaDatabase?: unknown }).__qaDatabase = direct;
  return import('../../worker.js');
}

/** A Workflow step that runs its callback once and records how it was configured. */
export function fakeStep() {
  const calls: Array<{ name: string; options: Record<string, unknown> }> = [];
  return {
    calls,
    step: {
      do: async (name: string, options: Record<string, unknown> | (() => Promise<unknown>), callback?: () => Promise<unknown>) => {
        const run = typeof options === 'function' ? options : callback!;
        calls.push({ name, options: typeof options === 'function' ? {} : options });
        return run();
      },
    },
  };
}

/** A fake Durable Object storage backed by a Map, with alarm bookkeeping. */
export function fakeStorage() {
  const data = new Map<string, unknown>();
  const alarms: number[] = [];
  return {
    data,
    alarms,
    storage: {
      get: async (key: string) => data.get(key),
      put: async (key: string, value: unknown) => { data.set(key, value); },
      setAlarm: async (at: number) => { alarms.push(at); },
      deleteAll: async () => { data.clear(); },
    },
  };
}
