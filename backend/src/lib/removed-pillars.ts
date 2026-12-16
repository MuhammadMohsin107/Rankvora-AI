/**
 * The conversion module was removed from the product. Audits saved before that still hold its rows
 * (deleting them is a data change, not a code change), so every read leaves them out.
 */
export const REMOVED_PILLARS: string[] = ['cro'];
