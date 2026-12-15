import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { crawlSummary } from '../audit-engine/runner.js';
import type { StoreSnapshot } from '../audit-engine/store-data/types.js';

// What the audit saved about the storefront crawl is what the dashboard shows as "pages read", so it
// must say plainly when nothing was read and why — never a count of the store's URLs.

const snap = (crawl: unknown) => ({ crawl }) as unknown as StoreSnapshot;

describe('crawlSummary', () => {
  it('says the crawl was off when the snapshot carries none', () => {
    assert.deepEqual(crawlSummary(snap(undefined)), { available: false, pagesLoaded: 0, pagesAttempted: 0, reason: 'disabled' });
  });

  it('reports no pages read, and the reason, for a password-protected storefront', () => {
    const out = crawlSummary(snap({ available: false, unavailableReason: 'password_gated', pages: [], failures: [] }));
    assert.deepEqual(out, { available: false, pagesLoaded: 0, pagesAttempted: 0, reason: 'password_gated' });
  });

  it('counts loaded pages and the ones that failed as attempted', () => {
    const out = crawlSummary(snap({ available: true, pages: [{}, {}, {}], failures: [{}] }));
    assert.deepEqual(out, { available: true, pagesLoaded: 3, pagesAttempted: 4, reason: null });
  });

  it('falls back to "unreachable" when a failed crawl gave no reason', () => {
    assert.equal(crawlSummary(snap({ available: false, pages: [], failures: [] })).reason, 'unreachable');
  });
});
