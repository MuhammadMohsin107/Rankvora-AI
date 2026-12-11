import type { Request, Response } from 'express';
import { optionalStoreId, requireUserId } from '../lib/requestContext.js';
import { ApiError } from '../middleware/error.js';
import { saveSelectedEngines } from '../services/ai-engines.service.js';
import { getVisibility } from '../services/ai-visibility.service.js';
import { getSentiment, runSentiment } from '../services/brand-sentiment.service.js';
import {
  addCompetitor,
  competitorStanding,
  listCompetitors,
  MAX_COMPETITORS,
  recordedAnswers,
  removeCompetitor,
  updateCompetitor,
  type Competitor,
} from '../services/competitor.service.js';
import { getFanouts, runFanout } from '../services/query-fanout.service.js';
import { runPromptSweep } from '../services/prompt-tracking.service.js';
import { readSiteFacts } from '../services/site-facts.service.js';
import { findCurrentStore, getCurrentStoreId } from '../services/store.service.js';
import { brandIdentity } from '../services/brand-identity.service.js';

/** The AI visibility API: what each assistant says, and the competitors it is compared with. */

const storeOf = (req: Request) => findCurrentStore(requireUserId(req), optionalStoreId(req));
const storeIdOf = (req: Request) => getCurrentStoreId(requireUserId(req), optionalStoreId(req));
const daysOf = (req: Request) => Number(req.query.days) || 90;

export async function getAiVisibility(req: Request, res: Response) {
  res.json({ data: await getVisibility(await storeIdOf(req), daysOf(req)) });
}

export async function putEngines(req: Request, res: Response) {
  res.json({ data: { engines: await saveSelectedEngines(await storeIdOf(req), req.body.engines) } });
}

/** Asks exactly the pairs sent: the page works through a full round a few calls at a time. */
export async function postRun(req: Request, res: Response) {
  const result = await runPromptSweep(await storeIdOf(req), { pairs: req.body.pairs, maxCalls: req.body.pairs.length });
  res.json({ data: result });
}

export async function getBrandSentiment(req: Request, res: Response) {
  res.json({ data: await getSentiment(await storeOf(req)) });
}

export async function postBrandSentiment(req: Request, res: Response) {
  res.status(201).json({ data: await runSentiment(await storeOf(req)) });
}

export async function getFanoutHistory(req: Request, res: Response) {
  res.json({ data: await getFanouts(await storeOf(req)) });
}

export async function postFanout(req: Request, res: Response) {
  res.status(201).json({ data: await runFanout(await storeOf(req), req.body.question, req.body.engine) });
}

async function competitorPage(req: Request, competitors?: Competitor[]) {
  const store = await storeOf(req);
  const [list, rows, identity] = await Promise.all([
    competitors ?? listCompetitors(store.id),
    recordedAnswers(store.id, daysOf(req)),
    brandIdentity(store),
  ]);
  return {
    days: daysOf(req),
    storeDomain: identity.domains[0] ?? null,
    max: MAX_COMPETITORS,
    recordedAnswers: rows.length,
    competitors: competitorStanding(rows, list),
  };
}

export async function getCompetitors(req: Request, res: Response) {
  res.json({ data: await competitorPage(req) });
}

export async function postCompetitor(req: Request, res: Response) {
  const added = await addCompetitor(await storeOf(req), req.body.domain);
  res.status(201).json({ data: await competitorPage(req, added) });
}

export async function patchCompetitor(req: Request, res: Response) {
  const updated = await updateCompetitor(await storeOf(req), req.body.current, req.body.domain);
  res.json({ data: await competitorPage(req, updated) });
}

export async function deleteCompetitor(req: Request, res: Response) {
  const remaining = await removeCompetitor(await storeIdOf(req), String(req.query.domain));
  res.json({ data: await competitorPage(req, remaining) });
}

/**
 * The public facts of the store's site and one competitor's, side by side. Only a domain already on
 * the store's list is requested, so this cannot be pointed at an arbitrary address.
 */
export async function postCompetitorComparison(req: Request, res: Response) {
  const store = await storeOf(req);
  const competitor = (await listCompetitors(store.id)).find((entry) => entry.domain === req.body.domain);
  if (!competitor) throw new ApiError(404, 'That competitor is no longer on your list.', 'COMPETITOR_NOT_FOUND');
  const own = (await brandIdentity(store)).domains[0];
  if (!own) throw new ApiError(409, 'This store has no storefront address saved, so there is nothing to compare with.', 'STORE_URL_MISSING');

  const [yours, theirs] = await Promise.all([readSiteFacts(own), readSiteFacts(competitor.domain)]);
  res.json({ data: { checkedAt: new Date().toISOString(), store: yours, competitor: theirs } });
}
