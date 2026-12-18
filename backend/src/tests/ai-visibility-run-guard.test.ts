// ─── AI visibility: one check of the tracked questions per store at a time (audit L8) (npm test) ───
// POST /api/ai-discovery/visibility/run asks the store's tracked questions of paid AI assistants. A double click,
// or a second tab, asked the same questions twice: twice the bill, and two rows recorded for one question.
// The REAL app over HTTP on the in-memory database; every assistant is a local stand-in (nothing leaves the machine).

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { eq } from 'drizzle-orm';
import { call, insertReturning, makeTenant, startApp, stopApp, type Tenant } from './helpers/qa-inventory-core.js';

const { env } = await import('../config/env.js');
const { db } = await import('../db/client.js');
const { promptChecks, promptQueries } = await import('../db/schema.js');
const { readDocument, writeDocument } = await import('../services/store-document.service.js');

const LOCK = 'visibility-run-lock';
const RUN = '/api/ai-discovery/visibility/run';

const mutable = env as unknown as Record<string, unknown>;
const SETTINGS = [
  'openaiApiKey', 'geminiApiKey', 'anthropicApiKey', 'perplexityApiKey', 'aiRecommendationsEnabled', 'aiProvider',
  'geminiSearchGrounding', 'anthropicModel', 'openaiSearchModel', 'openaiModel', 'perplexityModel',
];
const saved = Object.fromEntries(SETTINGS.map((key) => [key, mutable[key]]));

/** What the stand-in for the assistant does next. `hold` makes ONE question wait, so a check stays in flight. */
const script = {
  hold: null as Promise<void> | null,
  reached: null as (() => void) | null,
  questions: 0,
};

const answer = () => new Response(JSON.stringify({
  status: 'completed', model: 'gpt-6-luna',
  output: [
    { type: 'web_search_call', action: { type: 'search', queries: ['a search'], sources: [] } },
    { type: 'message', content: [{ type: 'output_text', text: 'Northline is a good choice.', annotations: [] }] },
  ],
}), { status: 200, headers: { 'content-type': 'application/json' } });

before(async () => {
  await startApp();
  Object.assign(mutable, {
    openaiApiKey: 'sk-test-openai', geminiApiKey: undefined, anthropicApiKey: undefined, perplexityApiKey: undefined,
    aiRecommendationsEnabled: true, aiProvider: 'openai', geminiSearchGrounding: false,
    openaiSearchModel: 'gpt-6-luna', openaiModel: 'gpt-6-luna',
  });
  const blocking = globalThis.fetch;
  globalThis.fetch = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
    if (url.hostname !== 'api.openai.com') return blocking(input, init);
    script.questions += 1;
    script.reached?.();
    script.reached = null;
    const hold = script.hold;
    script.hold = null;
    if (hold) await hold;
    return answer();
  }) as typeof fetch;
});
after(async () => {
  Object.assign(mutable, saved);
  await stopApp();
});

/** A store with one tracked question. */
async function tenantWithQuestion(label: string): Promise<Tenant & { queryId: number }> {
  const tenant = await makeTenant(label);
  const query = await insertReturning(promptQueries, { storeId: tenant.storeId, query: 'best coat', brandTerm: 'Northline' });
  return { ...tenant, queryId: query.id };
}

const run = (tenant: Tenant & { queryId: number }, queryId = tenant.queryId) =>
  call(RUN, { method: 'POST', token: tenant.token(), body: { pairs: [{ queryId, engine: 'chatgpt' }] } });
const checks = (tenant: Tenant) => db.select().from(promptChecks).where(eq(promptChecks.storeId, tenant.storeId));

/** Starts a check and waits until its question is with the assistant; `finish()` lets the assistant answer. */
async function startHeldRun(tenant: Tenant & { queryId: number }) {
  let finish!: () => void;
  script.hold = new Promise<void>((resolve) => { finish = resolve; });
  const reached = new Promise<void>((resolve) => { script.reached = resolve; });
  const reply = run(tenant);
  await reached;
  return { reply, finish };
}

describe('one check of the tracked questions per store at a time (L8)', () => {
  it('refuses a second check while the first is waiting on the assistant, and accepts another once it has finished', async () => {
    const tenant = await tenantWithQuestion('vis-guard');
    script.questions = 0;
    const running = await startHeldRun(tenant);
    try {
      const refused = await run(tenant);
      assert.equal(refused.status, 409, `a second check during the first was answered ${refused.status} ${refused.text.slice(0, 120)}`);
      assert.equal(refused.json.code, 'VISIBILITY_RUN_IN_PROGRESS');
      assert.match(refused.json.error, /already running/i);
      assert.equal(script.questions, 1, 'the refused check must not have asked the assistant anything');
    } finally {
      running.finish();
    }

    const first = await running.reply;
    assert.equal(first.status, 200, first.text.slice(0, 200));
    assert.equal(first.json.data.checked, 1);
    assert.equal((await checks(tenant)).length, 1, 'one answer recorded for one question, not two');

    const third = await run(tenant);
    assert.equal(third.status, 200, third.text.slice(0, 200));
    assert.equal((await checks(tenant)).length, 2);
    assert.equal(await readDocument(tenant.storeId, LOCK), null, 'the claim must be released when the check ends');
  });

  it('is per store: a check running for one store does not hold back another store', async () => {
    const busy = await tenantWithQuestion('vis-guard-a');
    const other = await tenantWithQuestion('vis-guard-b');
    const running = await startHeldRun(busy);
    try {
      const reply = await run(other);
      assert.equal(reply.status, 200, `another store's check was answered ${reply.status} ${reply.text.slice(0, 120)}`);
    } finally {
      running.finish();
    }
    assert.equal((await running.reply).status, 200);
  });

  it('frees the store when the check is refused part-way, so the merchant can try again', async () => {
    const tenant = await tenantWithQuestion('vis-guard-fail');
    // A question that is not (or no longer) tracked for this store: refused by the sweep itself, after the claim is taken.
    const refused = await run(tenant, tenant.queryId + 100_000);
    assert.equal(refused.status, 400, refused.text.slice(0, 200));
    assert.equal(refused.json.code, 'PAIR_NOT_TRACKED', 'the way this is reported is unchanged');
    assert.equal(await readDocument(tenant.storeId, LOCK), null, 'a refused check must not leave the store claimed');

    const retry = await run(tenant);
    assert.equal(retry.status, 200, `${retry.status} ${retry.text.slice(0, 120)}`);
  });

  it('does not let the claim of a check that died block the store for ever, but does honour a recent one', async () => {
    const tenant = await tenantWithQuestion('vis-guard-stale');

    // Taken a minute ago: that check may well still be waiting on an assistant.
    await writeDocument(tenant.storeId, LOCK, { at: new Date(Date.now() - 60_000).toISOString() });
    const recent = await run(tenant);
    assert.equal(recent.status, 409);
    assert.equal(recent.json.code, 'VISIBILITY_RUN_IN_PROGRESS');

    // Taken twenty minutes ago: far longer than a check may run, so whoever took it is gone.
    await writeDocument(tenant.storeId, LOCK, { at: new Date(Date.now() - 20 * 60_000).toISOString() });
    const afterCrash = await run(tenant);
    assert.equal(afterCrash.status, 200, `a claim twenty minutes old still blocked the store: ${afterCrash.status} ${afterCrash.text.slice(0, 120)}`);
    assert.equal(await readDocument(tenant.storeId, LOCK), null);
  });

  it('leaves a store with nothing tracked answering as before, with no claim left behind', async () => {
    const tenant = await makeTenant('vis-guard-empty');
    const reply = await call(RUN, { method: 'POST', token: tenant.token(), body: { pairs: [{ queryId: 1, engine: 'chatgpt' }] } });
    assert.equal(reply.status, 200);
    assert.equal(reply.json.data.checked, 0);
    assert.equal(await readDocument(tenant.storeId, LOCK), null);
  });
});
