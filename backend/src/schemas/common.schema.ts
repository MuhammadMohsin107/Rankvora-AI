import { z } from 'zod';

/**
 * An id or a count as it arrives from a URL or a JSON body. `z.coerce.number()` is `Number(value)`, so it read
 * `['1']` (a repeated query key), `'1e3'`, `'0x10'` and `' 7 '` as numbers — several spellings of one
 * resource. A string must be plain digits; anything else (an array included) fails the number check.
 */
export const strictNumber = <T extends z.ZodType<number>>(schema: T) =>
  z.preprocess((value) => (typeof value === 'string' ? (/^(0|[1-9]\d*)$/.test(value) ? Number(value) : Number.NaN) : value), schema);

/** Merge into any `.strict()` query schema to accept an optional active-store selector. */
export const storeIdQueryShape = {
  storeId: strictNumber(z.number().int().positive()).optional(),
};

/** For routes with no other query params, beyond the optional active-store selector. */
export const storeIdQuerySchema = z.object(storeIdQueryShape).strict();
