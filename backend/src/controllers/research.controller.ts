import type { Request, Response } from 'express';
import { aiConfigured } from '../config/env.js';
import { optionalStoreId, requireUserId } from '../lib/requestContext.js';
import { getCurrentStoreId } from '../services/store.service.js';
import {
  addTrackedKeywords,
  getQueryReport,
  getTrackedReport,
  keywordIdeas,
  removeTrackedKeyword,
} from '../services/keyword-research.service.js';

/** Keyword research. The store is resolved from the signed-in user, as everywhere else. */
const storeOf = (req: Request) => getCurrentStoreId(requireUserId(req), optionalStoreId(req));

export async function getKeywordQueries(req: Request, res: Response) {
  res.json({ data: await getQueryReport(await storeOf(req), Number(req.query.days)) });
}

export async function getTrackedKeywords(req: Request, res: Response) {
  const report = await getTrackedReport(await storeOf(req), Number(req.query.days));
  res.json({ data: { ...report, aiConfigured: aiConfigured() } });
}

export async function postTrackedKeywords(req: Request, res: Response) {
  res.json({ data: await addTrackedKeywords(await storeOf(req), req.body.keywords, req.body.source) });
}

export async function deleteTrackedKeyword(req: Request, res: Response) {
  res.json({ data: await removeTrackedKeyword(await storeOf(req), String(req.query.keyword)) });
}

export async function postKeywordIdeas(req: Request, res: Response) {
  res.json({ data: await keywordIdeas(await storeOf(req), req.body?.topic) });
}
