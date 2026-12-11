import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { optionalStoreId, requireUserId } from '../lib/requestContext.js';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { authenticate } from '../middleware/authenticate.js';
import { rateLimit } from '../middleware/rateLimit.js';
import { validateRequest } from '../middleware/validateRequest.js';
import { storeIdQuerySchema, storeIdQueryShape } from '../schemas/common.schema.js';
import { getThemeHelp, listOversizedImages, resizedImageFile } from '../services/speed-help.service.js';
import { getCurrentStoreId } from '../services/store.service.js';

/** What to do about slow images, apps and theme files. Every route only reads the store. */
export const speedHelpRouter = Router();

speedHelpRouter.use(authenticate);

const perUser = (req: Request) => `user:${req.user?.id ?? req.ip ?? 'unknown'}`;
const currentStore = (req: Request) => getCurrentStoreId(requireUserId(req), optionalStoreId(req));

speedHelpRouter.get(
  '/images',
  rateLimit({ name: 'speed-help:images', windowMs: 5 * 60 * 1000, max: 120, keyFor: perUser, message: 'Too many image searches. Please wait a few minutes and try again.' }),
  validateRequest({ query: z.object({ ...storeIdQueryShape, cursor: z.string().min(1).max(500).optional() }).strict() }),
  asyncHandler(async (req: Request, res: Response) => {
    res.json({ data: await listOversizedImages(await currentStore(req), req.query.cursor as string | undefined) });
  }),
);

speedHelpRouter.get(
  '/images/:mediaId/file',
  rateLimit({ name: 'speed-help:download', windowMs: 15 * 60 * 1000, max: 120, keyFor: perUser, message: 'Too many downloads. Please wait a few minutes and try again.' }),
  validateRequest({ params: z.object({ mediaId: z.string().regex(/^\d{1,20}$/, 'That is not an image id.') }).strict(), query: storeIdQuerySchema }),
  asyncHandler(async (req: Request, res: Response) => {
    const file = await resizedImageFile(await currentStore(req), String(req.params.mediaId));
    res
      .type(file.contentType)
      .setHeader('Content-Disposition', `attachment; filename="${file.filename}"`)
      .setHeader('Access-Control-Expose-Headers', 'Content-Disposition')
      .send(file.bytes);
  }),
);

speedHelpRouter.get(
  '/theme',
  rateLimit({ name: 'speed-help:theme', windowMs: 5 * 60 * 1000, max: 20, keyFor: perUser, message: 'The theme has been read many times. Please wait a few minutes and try again.' }),
  validateRequest({ query: storeIdQuerySchema }),
  asyncHandler(async (req: Request, res: Response) => {
    res.json({ data: await getThemeHelp(await currentStore(req)) });
  }),
);
