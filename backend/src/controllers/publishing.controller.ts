import type { Request, Response } from 'express';
import { StoreDataError } from '../audit-engine/store-data/types.js';
import { optionalStoreId, requireUserId } from '../lib/requestContext.js';
import { ApiError } from '../middleware/error.js';
import { getAgentFileStatus, getAgentTemplates } from '../services/agent-files.service.js';
import {
  checkStoreKeyFile,
  getIndexNowOverview,
  previewSitemap,
  setIndexNowAutoSubmit,
  submitToIndexNow,
} from '../services/indexnow.service.js';
import { checkStorefrontSchema, getSchemaPublishState, publishSchema } from '../services/schema-publish.service.js';
import { getCurrentStoreId } from '../services/store.service.js';

const storeOf = (req: Request) => getCurrentStoreId(requireUserId(req), optionalStoreId(req));

/** A Shopify failure in words the page can show. The message never carries a token. */
async function fromShopify<T>(task: () => Promise<T>): Promise<T> {
  try {
    return await task();
  } catch (error) {
    if (!(error instanceof StoreDataError)) throw error;
    switch (error.code) {
      case 'NOT_CONNECTED':
        throw new ApiError(409, 'Connect your Shopify store first.', 'SHOPIFY_NOT_CONNECTED');
      case 'TOKEN_REVOKED':
        throw new ApiError(409, 'Shopify no longer accepts Rankvora AI’s access to this store. Reconnect it on the Integrations page.', 'SHOPIFY_RECONNECT_REQUIRED');
      case 'MISSING_SCOPES':
        throw new ApiError(403, 'Shopify refused: Rankvora AI is missing a permission for this. Reconnect your store to grant it.', 'SHOPIFY_PERMISSION_MISSING');
      case 'RATE_LIMITED':
        throw new ApiError(429, 'Shopify is rate-limiting requests from this store. Wait a moment and try again.', 'SHOPIFY_RATE_LIMITED');
      default:
        throw new ApiError(502, 'Shopify could not be reached. Try again shortly.', 'SHOPIFY_UNAVAILABLE');
    }
  }
}

// ── IndexNow ──

export async function getIndexNow(req: Request, res: Response) {
  res.json({ data: await getIndexNowOverview(await storeOf(req)) });
}

export async function postIndexNowVerify(req: Request, res: Response) {
  res.json({ data: await checkStoreKeyFile(await storeOf(req)) });
}

export async function getIndexNowSitemap(req: Request, res: Response) {
  res.json({ data: await previewSitemap(await storeOf(req)) });
}

export async function postIndexNowSubmit(req: Request, res: Response) {
  res.json({ data: await submitToIndexNow(await storeOf(req), req.body, 'manual') });
}

export async function putIndexNowSettings(req: Request, res: Response) {
  res.json({ data: await setIndexNowAutoSubmit(await storeOf(req), req.body.autoSubmit) });
}

// ── llms.txt / agents.md ──

export async function getAgentFilesStatus(req: Request, res: Response) {
  res.json({ data: await getAgentFileStatus(await storeOf(req)) });
}

export async function getAgentFilesTemplates(req: Request, res: Response) {
  const storeId = await storeOf(req);
  res.json({ data: await fromShopify(() => getAgentTemplates(storeId)) });
}

// ── Schema ──

export async function getSchemaState(req: Request, res: Response) {
  res.json({ data: await getSchemaPublishState(requireUserId(req), await storeOf(req)) });
}

export async function postSchemaPublish(req: Request, res: Response) {
  const storeId = await storeOf(req);
  res.json({ data: await fromShopify(() => publishSchema(requireUserId(req), storeId, { remove: req.body?.remove === true })) });
}

export async function postSchemaCheck(req: Request, res: Response) {
  res.json({ data: await checkStorefrontSchema(await storeOf(req), req.body) });
}
