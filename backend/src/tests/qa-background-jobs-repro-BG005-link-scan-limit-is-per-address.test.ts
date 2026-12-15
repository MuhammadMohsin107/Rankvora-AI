// ─── REPRO BG-005: "limited per merchant" is limited per CALLER ADDRESS (npm test) ───────────────────
// Expected to FAIL until fixed.
// routes/link-scans.ts:18-23 says starting a scan "is limited per merchant", but rateLimit() is given no `keyFor`, so
// middleware/rateLimit.ts:71 keys it on req.ip. Merchants who share an address (an agency office, a VPN, a corporate NAT,
// or — on Workers — whatever address CF-Connecting-IP reports) share ONE budget of 6 starts a minute: one merchant using it
// up answers 429 to every other merchant behind that address. `authenticate` runs first, so the user/store id is available.
// Fix direction: keyFor: (req) => `user:${requireUserId(req)}` for this limiter (and the same question for any other
// authenticated limiter that keys on the address).
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { call, makeTenant, startApp, stopApp, type Tenant } from './helpers/qa-inventory-core.js';

let busy: Tenant;
let bystander: Tenant;
before(async () => {
  await startApp();
  busy = await makeTenant('bg005-busy');
  bystander = await makeTenant('bg005-bystander');
});
after(stopApp);

describe('BG-005 the link-scan start limit', () => {
  it('one merchant exhausting it does not turn a different merchant’s first start into a 429', async () => {
    const burst = [];
    for (let i = 0; i < 7; i += 1) burst.push((await call('/api/link-scans', { method: 'POST', token: busy.token() })).status);
    assert.ok(burst.includes(429), `the busy merchant should have been limited: ${burst.join(',')}`);
    const other = await call('/api/link-scans', { method: 'POST', token: bystander.token() });
    assert.notEqual(other.status, 429, 'a different merchant, on the same address, was refused with the busy merchant’s limit');
  });
});
