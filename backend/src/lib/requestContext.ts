import type { Request } from 'express';
import { ApiError } from '../middleware/error.js';

/** The authenticated user's id — throws if `authenticate` middleware didn't run. */
export function requireUserId(req: Request): number {
  if (!req.user) throw new ApiError(401, 'Authentication required', 'AUTHENTICATION_REQUIRED');
  return req.user.id;
}

/**
 * The store a request is about: the `?storeId=` it names (a multi-store user targeting one of their
 * own, still checked against their ownership by getCurrentStoreId), else the store the caller's
 * Shopify ID token was issued for. Undefined only for a caller with no such token (MOCK_AUTH).
 */
export function optionalStoreId(req: Request): number | undefined {
  const raw = (req.query as { storeId?: unknown }).storeId;
  return typeof raw === 'number' ? raw : req.user?.storeId;
}
