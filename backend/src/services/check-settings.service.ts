import { and, eq, inArray } from 'drizzle-orm';
import { db } from '../db/client.js';
import { pageSettings } from '../db/schema.js';
import { CHECK_SETTING_SLUGS, parseCheckSettings, type CheckSettings } from '../audit-engine/check-settings.js';

/** The settings a store's analysis runs with: what its Settings panels saved, over the defaults. */
export async function loadCheckSettings(storeId: number): Promise<CheckSettings> {
  const rows = await db
    .select({ slug: pageSettings.slug, values: pageSettings.values })
    .from(pageSettings)
    .where(and(eq(pageSettings.storeId, storeId), inArray(pageSettings.slug, [...CHECK_SETTING_SLUGS])));

  return parseCheckSettings(Object.fromEntries(rows.map((row) => [row.slug, row.values])));
}
