import type { Request, Response } from 'express';
import { eq } from 'drizzle-orm';
import { db } from '../db/client.js';
import { stores } from '../db/schema.js';
import { aiConfigured, aiModelName } from '../config/env.js';
import { optionalStoreId, requireUserId } from '../lib/requestContext.js';
import { htmlToMarkup, markupToHtml } from '../lib/content/markup.js';
import { ApiError } from '../middleware/error.js';
import { getCurrentStoreId } from '../services/store.service.js';
import { readBusinessContext } from '../services/business-context.service.js';
import { draftWithAi } from '../services/content-ai.service.js';
import {
  createDraft,
  deleteDraft,
  getDraft,
  listDrafts,
  updateDraft,
  DRAFT_LIMITS,
  MAX_DRAFTS,
} from '../services/content-draft.service.js';
import {
  checkPublished,
  publishDraft,
  releaseUnconfirmed,
  reviewDraft,
  seoRules,
  writeGates,
} from '../services/content-publish.service.js';
import { contentClient, listBlogs, readResource, searchResources, type ResourceType } from '../services/content-shopify.service.js';

/**
 * The content studio's API. The store is always resolved from the signed-in user (a `storeId` in the
 * query is checked against what they own), never taken from a body.
 */
const storeOf = (req: Request) => getCurrentStoreId(requireUserId(req), optionalStoreId(req));

/** What the editor needs to know before anything is typed. */
export async function getStudioCapabilities(req: Request, res: Response) {
  const storeId = await storeOf(req);
  const [gates, rules, business, [store]] = await Promise.all([
    writeGates(storeId),
    seoRules(storeId),
    readBusinessContext(storeId),
    db.select({ name: stores.name }).from(stores).where(eq(stores.id, storeId)).limit(1),
  ]);
  const bounds = (rule: { minLength: number; maxLength: number }) => ({ minLength: rule.minLength, maxLength: rule.maxLength });
  res.json({
    data: {
      ai: { configured: aiConfigured(), model: aiConfigured() ? aiModelName() : null },
      publish: gates,
      seo: { title: bounds(rules.title), description: bounds(rules.description), suffixLength: rules.suffixLength },
      author: (business.brandName ?? store?.name ?? '').slice(0, DRAFT_LIMITS.author),
      keywords: business.targetKeywords ?? [],
      limits: { ...DRAFT_LIMITS, drafts: MAX_DRAFTS },
    },
  });
}

export async function getDrafts(req: Request, res: Response) {
  res.json({ data: await listDrafts(await storeOf(req)) });
}

export async function postDraft(req: Request, res: Response) {
  const storeId = await storeOf(req);
  const { type, ...fields } = req.body;
  res.status(201).json({ data: await createDraft(storeId, type, fields) });
}

export async function getOneDraft(req: Request, res: Response) {
  res.json({ data: await getDraft(await storeOf(req), String(req.params.id)) });
}

export async function putDraft(req: Request, res: Response) {
  const storeId = await storeOf(req);
  const { version, ...fields } = req.body;
  res.json({ data: await updateDraft(storeId, String(req.params.id), fields, version) });
}

export async function removeDraft(req: Request, res: Response) {
  await deleteDraft(await storeOf(req), String(req.params.id));
  res.status(204).send();
}

export async function postReview(req: Request, res: Response) {
  res.json({ data: await reviewDraft(await storeOf(req), String(req.params.id)) });
}

export async function postPublish(req: Request, res: Response) {
  res.json({ data: await publishDraft(await storeOf(req), String(req.params.id), req.body) });
}

export async function postCheck(req: Request, res: Response) {
  res.json({ data: await checkPublished(await storeOf(req), String(req.params.id)) });
}

export async function postRelease(req: Request, res: Response) {
  res.json({ data: await releaseUnconfirmed(await storeOf(req), String(req.params.id)) });
}

export async function postAiDraft(req: Request, res: Response) {
  res.json({ data: await draftWithAi(await storeOf(req), req.body) });
}

/** The HTML a body would be published as, so the preview is the published thing and not a likeness. */
export async function postPreview(req: Request, res: Response) {
  res.json({ data: { html: markupToHtml(req.body.body) } });
}

export async function getBlogs(req: Request, res: Response) {
  const client = await contentClient(await storeOf(req));
  res.json({ data: await listBlogs(client) });
}

export async function getResources(req: Request, res: Response) {
  const { type, search } = req.query as { type: ResourceType; search?: string };
  const client = await contentClient(await storeOf(req));
  res.json({ data: await searchResources(client, type, search) });
}

export async function getResource(req: Request, res: Response) {
  const client = await contentClient(await storeOf(req));
  const resource = await readResource(client, req.params.type as ResourceType, String(req.params.resourceId));
  if (!resource) throw new ApiError(404, 'This was not found in your store. It may have been deleted.', 'RESOURCE_NOT_FOUND');
  const { markup, lost } = htmlToMarkup(resource.descriptionHtml);
  res.json({
    data: {
      id: resource.id,
      type: resource.type,
      title: resource.title,
      handle: resource.handle,
      descriptionHtml: resource.descriptionHtml,
      markup,
      lost,
      seoTitle: resource.seoTitle,
      seoDescription: resource.seoDescription,
      qa: resource.qa,
    },
  });
}
