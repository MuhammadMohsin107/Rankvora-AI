import { z } from 'zod';
import { storeIdQueryShape } from './common.schema.js';
import { DRAFT_LIMITS, DRAFT_TYPES, PAGE_KINDS } from '../services/content-draft.service.js';

/** Everything a browser may set on a draft. `status` and `published` are the server's alone. */
const fields = {
  pageKind: z.enum(PAGE_KINDS).nullable(),
  title: z.string().max(DRAFT_LIMITS.title),
  body: z.string().max(DRAFT_LIMITS.body),
  seoTitle: z.string().max(DRAFT_LIMITS.seoTitle),
  seoDescription: z.string().max(DRAFT_LIMITS.seoDescription),
  keyword: z.string().max(DRAFT_LIMITS.keyword),
  target: z.object({
    id: z.string().regex(/^\d{1,20}$/),
    title: z.string().max(255),
    handle: z.string().max(255),
  }).strict().nullable(),
  blogId: z.string().regex(/^gid:\/\/shopify\/Blog\/\d{1,20}$/).nullable(),
  author: z.string().max(DRAFT_LIMITS.author),
  aiModel: z.string().max(80).nullable(),
};

const optionalFields = z.object(fields).partial();

export const createDraftSchema = optionalFields.extend({ type: z.enum(DRAFT_TYPES) }).strict();
export const updateDraftSchema = optionalFields.extend({ version: z.string().max(40) }).strict();

export const draftParamsSchema = z.object({ id: z.string().regex(/^[a-f0-9]{16}$/) }).strict();

export const publishSchema = z.object({
  version: z.string().max(40),
  visibility: z.enum(['hidden', 'visible']).default('hidden'),
  currentHash: z.string().regex(/^[a-f0-9]{64}$/).optional(),
}).strict();

export const aiDraftSchema = z.object({
  type: z.enum(DRAFT_TYPES),
  pageKind: z.enum(PAGE_KINDS).nullable().optional(),
  title: z.string().max(DRAFT_LIMITS.title).optional(),
  keyword: z.string().max(DRAFT_LIMITS.keyword).optional(),
  instructions: z.string().max(1000).optional(),
  targetId: z.string().regex(/^\d{1,20}$/).optional(),
  productIds: z.array(z.string().regex(/^\d{1,20}$/)).max(5).optional(),
  /** For a product description: end with questions and answers drawn from its facts. */
  includeQa: z.boolean().optional(),
}).strict();

export const previewSchema = z.object({ body: z.string().max(DRAFT_LIMITS.body) }).strict();

export const resourceSearchSchema = z.object({
  type: z.enum(['product', 'collection']),
  search: z.string().max(100).optional(),
  ...storeIdQueryShape,
}).strict();

export const resourceParamsSchema = z.object({
  type: z.enum(['product', 'collection']),
  resourceId: z.string().regex(/^\d{1,20}$/),
}).strict();
