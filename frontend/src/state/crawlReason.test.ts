import { describe, expect, it } from 'vitest';
import { crawlReasonText } from './backendSync';

// The Dashboard's "Pages scanned" tile says why no page was read. For a storefront that said "try again
// later" it names what the storefront actually answered, when the audit recorded it.
describe('why the storefront crawl read no page', () => {
  it('names the status the storefront answered when it said "try again later"', () => {
    expect(crawlReasonText('temporarily_refused', 429)).toBe('The storefront answered “try again later” (HTTP 429), so no page could be read.');
    expect(crawlReasonText('temporarily_refused', 503)).toContain('(HTTP 503)');
  });

  it('does not invent a status for an audit that did not record one', () => {
    expect(crawlReasonText('temporarily_refused')).toBe('The storefront answered “try again later”, so no page could be read.');
    expect(crawlReasonText('temporarily_refused', null)).not.toContain('HTTP');
  });

  it('keeps the other reasons as they were, whatever status is passed', () => {
    expect(crawlReasonText('password_gated', 429)).toBe('The storefront is password-protected, so no page could be read.');
    expect(crawlReasonText('unreachable')).toBe('The storefront could not be reached.');
    expect(crawlReasonText(null)).toBe('No storefront page could be read.');
  });
});
