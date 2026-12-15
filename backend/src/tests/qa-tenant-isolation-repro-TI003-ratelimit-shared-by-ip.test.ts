// ─── REPRO TI-003: per-merchant limits on authenticated routes are counted per IP address, so tenants share them (npm test: FAILS today) ─
// routes/link-scans.ts says starting a scan "is limited per merchant", and routes/ai-fixes.ts limits the two routes that write to a
// live storefront (apply 20 / 15 min, undo 60 / 15 min) — but those rateLimit() calls pass no `keyFor`, so middleware/rateLimit.ts
// falls back to `req.ip`. Every merchant behind the same address (an agency office, a co-working space, a mobile carrier's NAT, the
// one proxy address if trust-proxy is misconfigured) draws on ONE budget: B's activity locks A out of Apply / Undo / starting a scan.
// (The newer limits in ai-visibility.ts and research.ts do key by account, which is the pattern to follow.)
//
// Both synthetic merchants here call from the same address (this machine). Expected (asserted): A is not throttled by what B did.

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { call, makeTenant, startApp, stopApp } from './helpers/qa-tenant-isolation.js';

let a: Awaited<ReturnType<typeof makeTenant>>;
let b: Awaited<ReturnType<typeof makeTenant>>;

before(async () => {
  await startApp();
  a = await makeTenant('limita');
  b = await makeTenant('limitb');
});
after(stopApp);

describe('TI-003: one merchant using up an IP-keyed limit', () => {
  it('link-scans:start (6 / minute): B starting scans does not stop A from starting one', async () => {
    for (let i = 0; i < 6; i += 1) await call('/api/link-scans', { method: 'POST', token: b.token() });
    const bBlocked = await call('/api/link-scans', { method: 'POST', token: b.token() });
    assert.equal(bBlocked.status, 429, 'control: B has used its own allowance');
    const reply = await call('/api/link-scans', { method: 'POST', token: a.token() });
    assert.notEqual(reply.status, 429, 'A was throttled by B\'s requests');
  });

  it('ai-fixes:apply (20 / 15 minutes): B\'s apply attempts do not stop A from applying', async () => {
    for (let i = 0; i < 20; i += 1) await call('/api/ai-fixes/apply', { method: 'POST', token: b.token(), body: { fixes: [{ proposalId: 1 }] } });
    const bBlocked = await call('/api/ai-fixes/apply', { method: 'POST', token: b.token(), body: { fixes: [{ proposalId: 1 }] } });
    assert.equal(bBlocked.status, 429, 'control: B has used its own allowance');
    const reply = await call('/api/ai-fixes/apply', { method: 'POST', token: a.token(), body: { fixes: [{ proposalId: 1 }] } });
    assert.notEqual(reply.status, 429, 'A was throttled by B\'s requests');
  });
});
