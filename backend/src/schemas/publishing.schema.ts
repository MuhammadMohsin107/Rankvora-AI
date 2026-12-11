import { z } from 'zod';
import { schemaContextSchema } from './schemaTemplate.schema.js';

/** The hand-picked limit is enforced again in the service, which also checks the host. */
const address = z.string().trim().min(1).max(2048);

export const indexNowSubmitSchema = z.discriminatedUnion('mode', [
  z.object({ mode: z.literal('all') }).strict(),
  z.object({ mode: z.literal('changed') }).strict(),
  z.object({ mode: z.literal('selected'), urls: z.array(address).min(1).max(500) }).strict(),
]);

export const indexNowSettingsSchema = z.object({ autoSubmit: z.boolean() }).strict();

export const schemaPublishSchema = z.object({ remove: z.boolean().optional() }).strict();

export const schemaCheckSchema = z.object({
  path: z.string().trim().max(2048).optional(),
  context: schemaContextSchema.optional(),
}).strict();
