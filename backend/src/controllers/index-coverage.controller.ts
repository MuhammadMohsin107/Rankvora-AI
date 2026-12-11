import type { Request, Response } from 'express';
import { requireStoreOrigin } from './aiDiscovery.controller.js';
import { optionalStoreId, requireUserId } from '../lib/requestContext.js';
import {
  exportIndexCoverageCsv,
  getIndexCoverage,
  recheckPages,
  runIndexBatch,
  startIndexCheck,
  type CoverageQuery,
} from '../services/index-coverage.service.js';
import { getCurrentStoreId } from '../services/store.service.js';

/** UTF-8 byte-order mark, so Excel reads the CSV as UTF-8 (see report.controller.ts). */
const UTF8_BOM = String.fromCharCode(0xfeff);

const currentStore = (req: Request) => getCurrentStoreId(requireUserId(req), optionalStoreId(req));

/** What Google has said so far. Asks Google nothing. */
export async function getCoverage(req: Request, res: Response) {
  res.json({ data: await getIndexCoverage(await currentStore(req), req.query as CoverageQuery) });
}

/** Reads the sitemap and queues every page. The addresses come from the store record, never the body. */
export async function postStart(req: Request, res: Response) {
  const { storeId, origin } = await requireStoreOrigin(req);
  res.status(201).json({ data: await startIndexCheck(storeId, origin) });
}

export async function postBatch(req: Request, res: Response) {
  res.json({ data: await runIndexBatch(await currentStore(req)) });
}

export async function postRecheck(req: Request, res: Response) {
  res.json({ data: await recheckPages(await currentStore(req), req.body.scope, req.body.urls) });
}

export async function getExport(req: Request, res: Response) {
  const { csv, filename } = await exportIndexCoverageCsv(await currentStore(req), req.query as CoverageQuery);
  res
    .type('text/csv; charset=utf-8')
    .setHeader('Content-Disposition', `attachment; filename="${filename}"`)
    .setHeader('Access-Control-Expose-Headers', 'Content-Disposition')
    .send(`${UTF8_BOM}${csv}`);
}
