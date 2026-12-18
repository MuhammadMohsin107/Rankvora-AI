// ─── The account's email is Shopify's, and PUT /api/users/me does not change it (npm test) ─────────────
// An account is opened only for a shop whose Shopify ID token checks out, with the address Shopify reports for the shop's
// owner, and accounts are never linked by email (a shop whose owner's address another account holds is refused). An address
// a merchant could type into their profile was therefore a way to lock somebody out of signing up (IC-006 / TI-004).
//   - any address but the account's own is refused with 403 EMAIL_MANAGED_BY_SHOPIFY, and nothing sent with it is written;
//   - the account's own address, in any letter case, is accepted and changes nothing, so a form that sends the whole
//     profile keeps working;
//   - the refusal is the same for an address another account holds and for a free one, so it cannot be used to ask the
//     server which addresses have an account.

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { call, makeTenant, startApp, stopApp, type Tenant } from './helpers/qa-inventory-core.js';

let me: Tenant;
let someoneElse: Tenant;
let myEmail: string;
let theirEmail: string;

const profile = async (tenant: Tenant) => (await call('/api/users/me', { token: tenant.token() })).json.data as { email: string; fullName: string; jobTitle: string | null; density: string };
const put = (tenant: Tenant, body: unknown) => call('/api/users/me', { method: 'PUT', token: tenant.token(), body });

before(async () => {
  await startApp();
  me = await makeTenant('mail-me');
  someoneElse = await makeTenant('mail-other');
  myEmail = (await profile(me)).email;
  theirEmail = (await profile(someoneElse)).email;
});
after(stopApp);

describe('PUT /api/users/me · the email', () => {
  it('refuses an address that is not the account’s own, with the reason', async () => {
    const reply = await put(me, { email: 'somebody-new@qa.example' });
    assert.equal(reply.status, 403);
    assert.equal(reply.json.code, 'EMAIL_MANAGED_BY_SHOPIFY');
    assert.match(reply.json.error, /comes from your Shopify store/);
    assert.equal((await profile(me)).email, myEmail);
  });

  it('writes nothing at all when the address is refused, whatever else came with it', async () => {
    const before = await profile(me);
    const reply = await put(me, { fullName: 'Changed In The Same Request', jobTitle: 'CEO', density: 'Compact', email: 'somebody-new@qa.example' });
    assert.equal(reply.status, 403);
    assert.deepEqual(await profile(me), before);
  });

  it('answers the same for an address another account holds as for a free one, in any letter case', async () => {
    const asked = [theirEmail, theirEmail.toUpperCase(), `free-${process.pid}@qa.example`];
    const replies = await Promise.all(asked.map((email) => put(me, { email })));
    for (const reply of replies) assert.equal(reply.status, 403);
    assert.equal(new Set(replies.map((reply) => reply.text)).size, 1, 'the refusals differ, so they tell the two cases apart');
    assert.equal((await profile(someoneElse)).email, theirEmail, 'the other account is untouched');
  });

  it('accepts the account’s own address, in any letter case, and saves what else was sent', async () => {
    const reply = await put(me, { email: myEmail.toUpperCase(), fullName: 'Ada Lovelace', jobTitle: 'Founder' });
    assert.equal(reply.status, 200);
    assert.equal(reply.json.data.email, myEmail, 'the stored address keeps the way Shopify wrote it');
    assert.equal(reply.json.data.fullName, 'Ada Lovelace');
    assert.equal(reply.json.data.jobTitle, 'Founder');
    const saved = await profile(me);
    assert.equal(saved.email, myEmail);
    assert.equal(saved.fullName, 'Ada Lovelace');
  });

  it('accepts the account’s own address on its own, and returns the account', async () => {
    const reply = await put(me, { email: myEmail });
    assert.equal(reply.status, 200);
    assert.equal(reply.json.data.email, myEmail);
    assert.equal(reply.json.data.fullName, 'Ada Lovelace', 'nothing was changed');
  });

  it('still validates the address it is sent: a malformed one is a 400, not a 403', async () => {
    assert.equal((await put(me, { email: 'not-an-email' })).status, 400);
  });
});
