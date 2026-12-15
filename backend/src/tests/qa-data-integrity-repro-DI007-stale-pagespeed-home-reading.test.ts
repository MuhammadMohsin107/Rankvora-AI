/**
 * REPRO DI-007 (data-integrity): a PageSpeed home-page reading of a PREVIOUS storefront is scored and
 * shown as the current store's.
 *
 * pagespeed.service.ts latestPageSpeedReports() returns the newest non-product, non-collection reading of
 * the STORE (workspace) with no check that its URL belongs to the storefront the store points at now.
 * latestPageReports() (product/collection readings) does check - its comment says "so a page of a shop
 * that was connected earlier is never shown as one of this shop's" - but the home-page path does not.
 * pageSpeedInputs() feeds the Core Web Vitals check (cwv.ts) and getPageSpeedStatus() feeds the dashboard
 * mobile-LCP card (dashboard-signals.service.ts mobileSpeedFor), so after a different shop (or a changed
 * primary domain) is connected, the old site's LCP/CLS/performance is graded as the new site's until
 * somebody re-measures.
 *
 * EXPECTED (after fix): readings whose requestedUrl is not on the store's current storefront are ignored.
 * ACTUAL: the old reading is returned. Expected to FAIL until fixed.
 */
import assert from 'node:assert/strict';
import { after, describe, it } from 'node:test';
import { eq } from 'drizzle-orm';
import { closeDatabase, db } from '../db/client.js';
import { insertReturning } from '../db/returning.js';
import { pagespeedReports, stores, users } from '../db/schema.js';
import { pageSpeedInputs } from '../services/pagespeed.service.js';
import { getDashboardSignals } from '../services/dashboard-signals.service.js';
import './helpers/database.js';

after(() => closeDatabase());

describe('DI-007 stale PageSpeed home reading after the storefront changed', () => {
  it('does not hand an old storefront\'s measurement to the audit or the dashboard', async () => {
    const user = await insertReturning(users, { fullName: 'di007', email: `di007-${process.pid}@test.local` });
    const store = await insertReturning(stores, { ownerId: user.id, workspaceName: 'W', name: 'W', url: 'https://new-shop.example', platform: 'Shopify', industry: 'x', country: 'x', timezone: 'UTC', currency: 'USD' });
    try {
      for (const strategy of ['mobile', 'desktop']) {
        await db.insert(pagespeedReports).values({
          storeId: store.id, requestedUrl: 'https://old-shop.example', finalUrl: 'https://old-shop.example/', strategy, performanceScore: 97,
          lab: { lcpMs: 900, cls: 0, tbtMs: 0, fcpMs: 500, speedIndexMs: 800, ttiMs: 900, serverResponseMs: 80 }, field: null, opportunities: [], lighthouseVersion: '12', analyzedAt: new Date(), fetchedAt: new Date(),
        });
      }
      const inputs = await pageSpeedInputs(store.id);
      assert.deepEqual(inputs.reports.map((r) => r.requestedUrl), [], `audit would score ${inputs.reports.map((r) => r.requestedUrl).join(', ')} as the store's home page`);

      const signals = await getDashboardSignals(user.id);
      assert.equal(signals.mobileSpeed.status, 'unavailable', 'dashboard shows the old site\'s LCP as this store\'s');
    } finally {
      await db.delete(users).where(eq(users.id, user.id));
    }
  });
});
