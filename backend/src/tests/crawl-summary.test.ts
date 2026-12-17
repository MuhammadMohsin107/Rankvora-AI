import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { crawlSummary } from '../audit-engine/runner.js';
import type { StoreSnapshot } from '../audit-engine/store-data/types.js';

// What the audit saved about the storefront crawl is what the dashboard shows as "pages read", so it
// must say plainly when nothing was read and why — never a count of the store's URLs.

const snap = (crawl: unknown) => ({ crawl }) as unknown as StoreSnapshot;

describe('crawlSummary', () => {
  it('says the crawl was off when the snapshot carries none', () => {
    assert.deepEqual(crawlSummary(snap(undefined)), { available: false, pagesLoaded: 0, pagesAttempted: 0, reason: 'disabled', refusedStatus: null });
  });

  it('reports no pages read, and the reason, for a password-protected storefront', () => {
    const out = crawlSummary(snap({ available: false, unavailableReason: 'password_gated', pages: [], failures: [] }));
    assert.deepEqual(out, { available: false, pagesLoaded: 0, pagesAttempted: 0, reason: 'password_gated', refusedStatus: null });
  });

  it('counts loaded pages and the ones that failed as attempted', () => {
    const out = crawlSummary(snap({ available: true, pages: [{}, {}, {}], failures: [{}] }));
    assert.deepEqual(out, { available: true, pagesLoaded: 3, pagesAttempted: 4, reason: null, refusedStatus: null });
  });

  it('says what the storefront answered when it kept saying "try again later"', () => {
    const out = crawlSummary(snap({
      available: false,
      unavailableReason: 'temporarily_refused',
      pages: [],
      failures: [{ reason: 'temporarily_refused', status: 429 }, { reason: 'temporarily_refused', status: 503 }],
    }));
    assert.deepEqual(out, { available: false, pagesLoaded: 0, pagesAttempted: 2, reason: 'temporarily_refused', refusedStatus: 429 });
  });

  it('gives no refused status for a crawl that read pages, or that failed for another reason', () => {
    assert.equal(crawlSummary(snap({ available: true, pages: [{}], failures: [{ reason: 'temporarily_refused', status: 429 }] })).refusedStatus, null);
    assert.equal(crawlSummary(snap({ available: false, unavailableReason: 'unreachable', pages: [], failures: [{ reason: 'dns', status: 0 }] })).refusedStatus, null);
  });

  it('falls back to "unreachable" when a failed crawl gave no reason', () => {
    assert.equal(crawlSummary(snap({ available: false, pages: [], failures: [] })).reason, 'unreachable');
  });
});
